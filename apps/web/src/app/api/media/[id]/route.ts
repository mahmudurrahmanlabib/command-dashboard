/**
 * Uploaded logos. Only people who can read the owning organization get the
 * bytes; everyone else gets a 404. SVGs are served with a sandboxing CSP so
 * that even opening one directly can't run anything.
 */
import { headers } from "next/headers";
import { AuthContext, CommandError, getMedia } from "@command/core";
import { getDb } from "@command/db";
import { auth } from "@/lib/auth";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  if (!/^med_[a-z0-9]{16}$/.test(id)) return notFound();
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return notFound();
  const db = getDb();
  const ctx = await AuthContext.load(db, {
    userId: session.user.id,
    via: "ui",
    isInstanceAdmin: (session.user as { role?: string | null }).role === "admin",
  });
  try {
    const media = await getMedia(db, ctx, id);
    return new Response(new Uint8Array(media.bytes), {
      headers: {
        "Content-Type": media.contentType,
        "Content-Length": String(media.bytes.length),
        // Ids are never reused, so the bytes behind one never change.
        "Cache-Control": "private, max-age=31536000, immutable",
        ETag: `"${media.sha256}"`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        "Content-Disposition": "inline",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (e) {
    if (e instanceof CommandError && e.code === "not_found") return notFound();
    throw e;
  }
}
