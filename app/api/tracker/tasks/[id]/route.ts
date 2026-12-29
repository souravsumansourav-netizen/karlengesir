import { NextRequest, NextResponse } from "next/server";
import { driveDb } from "@/lib/drive/server";
import { getStorageProvider } from "@/lib/storage";
import {
  TASK_COLUMNS,
  cleanDate,
  cleanMilestones,
  cleanText,
  displayNames,
  boardPeople,
  getEditableTask,
  leaveBoard,
  logEvent,
  publicTask,
  getCategory,
  categoryFits,
  requireTrackerUser,
  resolveCategory,
} from "@/lib/tracker/server";
import { sendToUser } from "@/lib/tracker/push";
import { MAX_MILESTONES, isGradient, isSpace, isStatus, isTimeline, isType } from "@/lib/tracker/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/tracker/tasks/:id — any of title, description, type, timeline, status, dueDate, milestones, categoryId, gradient, space. */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;

  try {
    const task = await getEditableTask(id, auth.userId);
    if (!task) return NextResponse.json({ error: "Task not found, or not on your board." }, { status: 404 });

    const body = await request.json().catch(() => ({}));
    const patch: Record<string, unknown> = {};

    if ("title" in body) {
      const title = cleanText(body.title, 300);
      if (!title) return NextResponse.json({ error: "Give the task a title." }, { status: 400 });
      patch.title = title;
    }
    if ("description" in body) patch.description = cleanText(body.description, 20000);
    if ("type" in body) {
      if (!isType(body.type)) return NextResponse.json({ error: "Pick a type." }, { status: 400 });
      patch.type = body.type;
    }
    if ("timeline" in body) {
      if (!isTimeline(body.timeline)) return NextResponse.json({ error: "Pick a timeline." }, { status: 400 });
      patch.timeline = body.timeline;
    }
    if ("gradient" in body) {
      if (body.gradient !== null && !isGradient(body.gradient)) return NextResponse.json({ error: "Unknown card colour." }, { status: 400 });
      patch.gradient = body.gradient;
    }
    if ("status" in body) {
      if (!isStatus(body.status)) return NextResponse.json({ error: "Invalid status." }, { status: 400 });
      patch.status = body.status;
    }
    if ("dueDate" in body) {
      const d = cleanDate(body.dueDate);
      if (d === undefined) return NextResponse.json({ error: "Invalid date." }, { status: 400 });
      patch.due_date = d;
      // A deadline pushed later counts as a move ("moved 3×").
      if (task.due_date && d && d > task.due_date) patch.due_moves = (task.due_moves ?? 0) + 1;
    }
    if ("milestones" in body) {
      const m = cleanMilestones(body.milestones);
      if (m === undefined) return NextResponse.json({ error: `Up to ${MAX_MILESTONES} milestones per task.` }, { status: 400 });
      patch.milestones = m;
    }
    if ("space" in body) {
      if (!isSpace(body.space)) return NextResponse.json({ error: "Share it or keep it private." }, { status: 400 });
      // Only the creator can share or unshare a task.
      if (body.space !== task.space && task.owner_id !== auth.userId) {
        return NextResponse.json({ error: "Only the person who created this task can share or unshare it." }, { status: 403 });
      }
      patch.space = body.space;
    }
    const space = (patch.space as "shared" | "private" | undefined) ?? task.space;
    if ("categoryId" in body) {
      const c = await resolveCategory(body.categoryId, space, auth.userId);
      if (c === undefined) return NextResponse.json({ error: "That category isn't available." }, { status: 400 });
      patch.category_id = c;
    } else if (patch.space && task.category_id) {
      // Moved to the other space: drop a category that doesn't belong there.
      const cat = await getCategory(task.category_id);
      if (!cat || !categoryFits(cat, space, auth.userId)) patch.category_id = null;
    }
    if (!Object.keys(patch).length) return NextResponse.json({ error: "Nothing to update." }, { status: 400 });

    // Who has it on their board, before any change (for notifications).
    const people = await boardPeople(task);
    const { data, error } = await driveDb().from("tracker_tasks").update(patch).eq("id", id).select(TASK_COLUMNS).single();
    if (error) throw new Error(error.message);
    const site = new URL(request.url).origin;
    const others = people.filter((p) => p !== auth.userId);
    const me = (await displayNames([auth.userId])).get(auth.userId) || "Someone";
    const short = task.title.length > 70 ? `${task.title.slice(0, 69)}…` : task.title;

    // Unshared: it leaves everyone else's board, and they're told.
    if (patch.space === "private" && task.space === "shared" && others.length) {
      await leaveBoard(id, others);
      for (const p of others) {
        await sendToUser(p, { title: "Task no longer shared", body: `${me} stopped sharing “${short}”`, url: "/tracker", tag: `unshare-${id}` }, site).catch(() => {});
      }
    }
    // Completed: done for everyone who has it, and they're told.
    if (patch.status === "done" && task.status !== "done") {
      await logEvent(auth.userId, id, "done");
      for (const p of others) {
        await sendToUser(p, { title: "✅ Shared task done", body: `${me} finished “${short}”`, url: `/tracker?task=${id}`, tag: `done-${id}` }, site).catch(() => {});
      }
    }
    if (patch.due_moves) await logEvent(auth.userId, id, "due_moved");

    const names = await displayNames([data.owner_id as string]);
    const count = data.space === "shared" ? Math.max(0, (await boardPeople(data as Parameters<typeof boardPeople>[0])).length - 1) : 0;
    return NextResponse.json({ task: publicTask(data as Parameters<typeof publicTask>[0], names, { on: true, count }) });
  } catch (err) {
    console.error("PATCH /api/tracker/tasks/[id]:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not update task" }, { status: 500 });
  }
}

/** DELETE /api/tracker/tasks/:id — the creator removes the task (for everyone) and its stored email. */
export async function DELETE(_request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;

  try {
    const task = await getEditableTask(id, auth.userId);
    if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
    // Only the creator deletes; anyone else just takes it off their own board.
    if (task.owner_id !== auth.userId) {
      return NextResponse.json({ error: "Only the person who created this task can delete it. Remove it from your board instead." }, { status: 403 });
    }

    const { error } = await driveDb().from("tracker_tasks").delete().eq("id", id);
    if (error) throw new Error(error.message);
    if (task.email_key) {
      await getStorageProvider().deleteObject(task.email_key).catch((e) => console.warn("Tracker email cleanup:", e));
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error("DELETE /api/tracker/tasks/[id]:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not delete task" }, { status: 500 });
  }
}
