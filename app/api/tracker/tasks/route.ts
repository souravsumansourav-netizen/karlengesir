import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import {
  TASK_COLUMNS,
  cleanDate,
  cleanMilestones,
  cleanText,
  displayNames,
  publicTask,
  requireTrackerUser,
  resolveCategory,
} from "@/lib/tracker/server";
import { MAX_MILESTONES, isGradient, isSpace, isStatus, isTimeline, isType } from "@/lib/tracker/types";

export const dynamic = "force-dynamic";

/** GET /api/tracker/tasks → shared tasks + the caller's private tasks, and who the caller is. */
export async function GET() {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;

  try {
    const { data, error } = await driveDb()
      .from("tracker_tasks")
      .select(TASK_COLUMNS)
      .or(`space.eq.shared,owner_id.eq.${auth.userId}`)
      .order("created_at", { ascending: false })
      .limit(2000);
    if (error) throw new Error(error.message);

    const rows = data || [];
    const names = await displayNames([auth.userId, ...rows.map((r) => r.owner_id as string)]);
    return NextResponse.json({
      me: { id: auth.userId, name: names.get(auth.userId) || auth.email?.split("@")[0] || "Me" },
      tasks: rows.map((r) => publicTask(r as Parameters<typeof publicTask>[0], names)),
    });
  } catch (err) {
    console.error("GET /api/tracker/tasks:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not load tasks" }, { status: 500 });
  }
}

/** POST /api/tracker/tasks { title, description?, type, timeline, space, status?, dueDate?, milestones?, categoryId?, gradient?, email? } */
export async function POST(request: NextRequest) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await request.json().catch(() => ({}));
    const title = cleanText(body.title, 300);
    const dueDate = cleanDate(body.dueDate ?? null);
    if (!title) return NextResponse.json({ error: "Give the task a title." }, { status: 400 });
    if (!isType(body.type)) return NextResponse.json({ error: "Pick a type." }, { status: 400 });
    if (!isTimeline(body.timeline)) return NextResponse.json({ error: "Pick a timeline." }, { status: 400 });
    if (!isSpace(body.space)) return NextResponse.json({ error: "Pick Shared or Private." }, { status: 400 });
    if (body.status !== undefined && !isStatus(body.status)) {
      return NextResponse.json({ error: "Invalid status." }, { status: 400 });
    }
    if (dueDate === undefined) return NextResponse.json({ error: "Invalid date." }, { status: 400 });
    const milestones = cleanMilestones(body.milestones ?? []);
    if (milestones === undefined) return NextResponse.json({ error: `Up to ${MAX_MILESTONES} milestones per task.` }, { status: 400 });
    const categoryId = await resolveCategory(body.categoryId, body.space, auth.userId);
    if (categoryId === undefined) return NextResponse.json({ error: "That category isn't available in this space." }, { status: 400 });

    if (body.gradient != null && !isGradient(body.gradient)) return NextResponse.json({ error: "Unknown card colour." }, { status: 400 });

    const email = body.email && typeof body.email === "object" ? body.email : null;
    const emailDate = email?.date && !Number.isNaN(Date.parse(email.date)) ? new Date(email.date).toISOString() : null;

    const { data, error } = await driveDb()
      .from("tracker_tasks")
      .insert({
        owner_id: auth.userId,
        title,
        description: cleanText(body.description, 20000),
        type: body.type,
        timeline: body.timeline,
        space: body.space,
        status: body.status || "todo",
        due_date: dueDate,
        milestones,
        category_id: categoryId,
        gradient: body.gradient ?? null,
        email_from: email ? cleanText(email.from, 300) || null : null,
        email_date: emailDate,
      })
      .select(TASK_COLUMNS)
      .single();
    if (error) throw new Error(error.message);

    const names = await displayNames([auth.userId]);
    return NextResponse.json({ task: publicTask(data as Parameters<typeof publicTask>[0], names) }, { status: 201 });
  } catch (err) {
    console.error("POST /api/tracker/tasks:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not create task" }, { status: 500 });
  }
}
