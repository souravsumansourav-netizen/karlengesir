import { NextRequest, NextResponse } from "next/server";
import { v4 as uuidv4 } from "uuid";
import { driveDb } from "@/lib/drive/server";
import { getStorageProvider } from "@/lib/storage";
import { formatContentDisposition } from "@/lib/utils";
import {
  TASK_COLUMNS,
  displayNames,
  getVisibleTask,
  publicTask,
  requireTrackerUser,
} from "@/lib/tracker/server";
import { EMAIL_MAX_BYTES } from "@/lib/tracker/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/tracker/tasks/:id/email (multipart: file) — attach the original .eml to a task. */
export async function POST(request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;

  try {
    const task = await getVisibleTask(id, auth.userId);
    if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) return NextResponse.json({ error: "Missing email file." }, { status: 400 });
    if (file.size > EMAIL_MAX_BYTES) {
      return NextResponse.json({ error: "That email is larger than 20 MB." }, { status: 413 });
    }
    const name = (file.name || "email.eml").replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 200);
    if (!/\.eml$/i.test(name)) return NextResponse.json({ error: "Only .eml files can be attached." }, { status: 400 });

    const key = `tracker/${task.owner_id}/${task.id}/${uuidv4()}.eml`;
    const storage = getStorageProvider();
    if (!storage.uploadDirect) throw new Error("Storage provider can't store files");
    await storage.uploadDirect({ key, body: new Uint8Array(await file.arrayBuffer()), contentType: "message/rfc822" });

    const { data, error } = await driveDb()
      .from("tracker_tasks")
      .update({ email_key: key, email_name: name })
      .eq("id", id)
      .select(TASK_COLUMNS)
      .single();
    if (error) {
      await storage.deleteObject(key).catch(() => {});
      throw new Error(error.message);
    }
    if (task.email_key && task.email_key !== key) await storage.deleteObject(task.email_key).catch(() => {});

    const names = await displayNames([data.owner_id as string]);
    return NextResponse.json({ task: publicTask(data as Parameters<typeof publicTask>[0], names) });
  } catch (err) {
    console.error("POST /api/tracker/tasks/[id]/email:", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Could not attach email" }, { status: 500 });
  }
}

/** GET /api/tracker/tasks/:id/email — download the original email (opens in Outlook / Mail). */
export async function GET(_request: NextRequest, ctx: Ctx) {
  const auth = await requireTrackerUser();
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;

  try {
    const task = await getVisibleTask(id, auth.userId);
    if (!task?.email_key) return NextResponse.json({ error: "No email attached" }, { status: 404 });

    const storage = getStorageProvider();
    if (!storage.getObjectStream) throw new Error("Storage provider can't stream files");
    const { stream, contentLength } = await storage.getObjectStream({ key: task.email_key });
    if (!stream) throw new Error("Email not found in storage");
    return new Response(stream, {
      headers: {
        "Content-Type": "message/rfc822",
        "Content-Disposition": formatContentDisposition("attachment", task.email_name || "email.eml"),
        ...(contentLength ? { "Content-Length": String(contentLength) } : {}),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    console.error("GET /api/tracker/tasks/[id]/email:", err);
    return NextResponse.json({ error: "Could not open the email" }, { status: 500 });
  }
}
