import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/auth/server";
import { driveDb, getItem, newLinkToken, resolveAccess } from "@/lib/drive/server";
import type { DriveShare } from "@/lib/drive/types";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

async function ownerOnly(id: string) {
  const session = await requireUser();
  if (session instanceof NextResponse) return { error: session };
  const db = driveDb();
  const access = await resolveAccess(db, id, session.user.id);
  if (!access.role) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { session, db, access };
}

/** GET → owner, people with access and link settings */
export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const r = await ownerOnly(id);
  if (r.error) return r.error;
  const { db, access } = r;

  const item = await getItem(db, id);
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const { data: shares } = await db.from("drive_shares").select("user_id, role").eq("item_id", id);
  const rows = (shares as { user_id: string; role: "viewer" | "editor" }[]) || [];
  const ids = [item.owner_id, ...rows.map((s) => s.user_id)];
  const { data: profiles } = await db.from("profiles").select("id, username, email").in("id", ids);
  const pmap = new Map(((profiles as { id: string; username: string; email: string | null }[]) || []).map((p) => [p.id, p]));

  const people: DriveShare[] = rows.map((s) => ({
    user_id: s.user_id,
    role: s.role,
    username: pmap.get(s.user_id)?.username || "Unknown",
    email: pmap.get(s.user_id)?.email ?? null,
  }));
  const owner = pmap.get(item.owner_id);

  return NextResponse.json({
    role: access.role,
    owner: { user_id: item.owner_id, username: owner?.username || "Unknown", email: owner?.email ?? null },
    people,
    link: { enabled: item.link_enabled, token: item.link_enabled ? item.link_token : null },
  });
}

/**
 * POST (owner only)
 *   { user: "email or username", role }  → share with a person
 *   { link: true | false }                → turn "Anyone with the link" on/off
 */
export async function POST(request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const r = await ownerOnly(id);
  if (r.error) return r.error;
  const { db, access, session } = r;
  if (access.role !== "owner") {
    return NextResponse.json({ error: "Only the owner can change sharing." }, { status: 403 });
  }

  const body = await request.json();

  if ("link" in body) {
    const item = await getItem(db, id);
    if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const token = item.link_token || newLinkToken();
    await db.from("drive_items").update({ link_enabled: !!body.link, link_token: token }).eq("id", id);
    return NextResponse.json({ link: { enabled: !!body.link, token: body.link ? token : null } });
  }

  const who = typeof body.user === "string" ? body.user.trim().toLowerCase() : "";
  const role = body.role === "editor" ? "editor" : "viewer";
  if (!who) return NextResponse.json({ error: "Enter an email or username." }, { status: 400 });

  const column = who.includes("@") ? "email" : "username";
  const { data: profile } = await db
    .from("profiles")
    .select("id, username, email")
    .ilike(column, who.replace(/[%_\\]/g, (c: string) => `\\${c}`))
    .maybeSingle();

  if (!profile) {
    return NextResponse.json(
      { error: `No account found for "${body.user}". They need to sign up first.` },
      { status: 404 }
    );
  }
  if (profile.id === session.user.id) {
    return NextResponse.json({ error: "You already own this item." }, { status: 400 });
  }

  const { error } = await db
    .from("drive_shares")
    .upsert({ item_id: id, user_id: profile.id, role }, { onConflict: "item_id,user_id" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({
    person: { user_id: profile.id, username: profile.username, email: profile.email, role },
  });
}

/** DELETE ?userId=… → remove a person's access (owner only) */
export async function DELETE(request: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const r = await ownerOnly(id);
  if (r.error) return r.error;
  const { db, access } = r;
  if (access.role !== "owner") {
    return NextResponse.json({ error: "Only the owner can change sharing." }, { status: 403 });
  }
  const userId = request.nextUrl.searchParams.get("userId");
  if (!userId) return NextResponse.json({ error: "Missing userId" }, { status: 400 });
  await db.from("drive_shares").delete().eq("item_id", id).eq("user_id", userId);
  return NextResponse.json({ removed: true });
}
