/**
 * Logos for organizations and products. Images are validated (type sniffed
 * from the bytes, size capped, SVGs without scripts or event handlers) and
 * stored in the `media` table. The target's `logo`/`icon` column holds the
 * path `/api/media/<id>`, which serves the bytes to people who can read the
 * organization.
 *
 * Who can change them: organization logos need `org:update` (owner, admin);
 * product logos need `resource:organize` (editor and up). AI clients can't.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { newId, schema, type Database, type Tx } from "@command/db";
import { visibleResourceCondition, type AuthContext } from "./authz";
import { recordAudit } from "./audit";
import { CommandError, notFound } from "./errors";

import { MEDIA_PATH_PREFIX } from "./media-path";

export { MEDIA_PATH_PREFIX, isMediaPath } from "./media-path";
export const LOGO_MAX_BYTES = 1_000_000;

export type LogoTarget = { kind: "organization" | "product" | "resource"; id: string };

const SVG_DANGER = /<script|<foreignObject|\son[a-z]+\s*=|javascript:|<iframe|<embed|<object/i;

/** The image type, judged from the bytes themselves (never from a file name or a client header). */
export function sniffImageType(bytes: Buffer): "image/png" | "image/jpeg" | "image/webp" | "image/svg+xml" | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  const head = bytes.subarray(0, 4096).toString("utf8").replace(/^﻿/, "").trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}

/** Check an uploaded logo. Throws a CommandError a person can act on. */
export function validateLogo(bytes: Buffer): { contentType: string } {
  if (!bytes.length) throw new CommandError("invalid", "The file is empty.");
  if (bytes.length > LOGO_MAX_BYTES) throw new CommandError("invalid", "Logos can be up to 1 MB.");
  const contentType = sniffImageType(bytes);
  if (!contentType) throw new CommandError("invalid", "Use an SVG, PNG, WebP or JPEG image.");
  if (contentType === "image/svg+xml" && SVG_DANGER.test(bytes.toString("utf8"))) {
    throw new CommandError("invalid", "This SVG contains scripts or event handlers. Export it again as a plain image.");
  }
  return { contentType };
}

async function loadTarget(db: Tx, ctx: AuthContext, target: LogoTarget) {
  if (target.kind === "organization") {
    const [org] = await db.select({ id: schema.organization.id, logo: schema.organization.logo }).from(schema.organization).where(eq(schema.organization.id, target.id));
    if (!org || !ctx.can("org:read", org.id)) throw notFound("Organization");
    ctx.assert("org:update", org.id);
    return { organizationId: org.id, current: org.logo };
  }
  if (target.kind === "resource") {
    const [res] = await db
      .select({ id: schema.resource.id, organizationId: schema.resource.organizationId, icon: schema.resource.icon })
      .from(schema.resource)
      .where(and(eq(schema.resource.id, target.id), visibleResourceCondition(ctx)));
    if (!res) throw notFound("Resource");
    if (!res.organizationId) throw new CommandError("invalid", "Place this resource in an organization before giving it an icon.");
    ctx.assert("resource:organize", res.organizationId);
    return { organizationId: res.organizationId, current: res.icon };
  }
  const [product] = await db.select({ id: schema.product.id, organizationId: schema.product.organizationId, icon: schema.product.icon }).from(schema.product).where(eq(schema.product.id, target.id));
  if (!product || !ctx.can("resource:read", product.organizationId)) throw notFound("Product");
  ctx.assert("resource:organize", product.organizationId);
  return { organizationId: product.organizationId, current: product.icon };
}

/**
 * Replace (or with `image: null`, remove) a logo. The previous uploaded image,
 * if any, is deleted: it's our own copy, not provider data.
 */
export async function setLogo(
  db: Database,
  ctx: AuthContext,
  target: LogoTarget,
  image: { bytes: Buffer; source?: string } | null,
): Promise<{ logo: string | null }> {
  const checked = image ? validateLogo(image.bytes) : null;
  return db.transaction(async (tx) => {
    const { organizationId, current } = await loadTarget(tx, ctx, target);
    let logo: string | null = null;
    if (image && checked) {
      const id = newId("media");
      await tx.insert(schema.media).values({
        id,
        organizationId,
        contentType: checked.contentType,
        bytes: image.bytes,
        sha256: createHash("sha256").update(image.bytes).digest("hex"),
        source: image.source ?? "upload",
        createdByUserId: ctx.principal.userId,
      });
      logo = `${MEDIA_PATH_PREFIX}${id}`;
    }
    if (target.kind === "organization") await tx.update(schema.organization).set({ logo }).where(eq(schema.organization.id, target.id));
    else if (target.kind === "resource") await tx.update(schema.resource).set({ icon: logo }).where(eq(schema.resource.id, target.id));
    else await tx.update(schema.product).set({ icon: logo }).where(eq(schema.product.id, target.id));

    if (current?.startsWith(MEDIA_PATH_PREFIX)) {
      const oldId = current.slice(MEDIA_PATH_PREFIX.length);
      await tx.delete(schema.media).where(and(eq(schema.media.id, oldId), eq(schema.media.organizationId, organizationId)));
    }
    await recordAudit(tx, {
      actorUserId: ctx.principal.userId,
      via: ctx.principal.via,
      organizationId,
      action: `${target.kind}.logo_${logo ? "changed" : "removed"}`,
      targetType: target.kind,
      targetId: target.id,
      result: "success",
      details: image ? { source: image.source ?? "upload", bytes: image.bytes.length, contentType: checked?.contentType } : {},
    });
    return { logo };
  });
}

/** A resource's own icon follows it when it moves to another organization, so its new readers can load it. */
export async function moveResourceIcon(tx: Tx, icon: string | null | undefined, organizationId: string) {
  if (!icon?.startsWith(MEDIA_PATH_PREFIX)) return;
  await tx.update(schema.media).set({ organizationId }).where(eq(schema.media.id, icon.slice(MEDIA_PATH_PREFIX.length)));
}

/** An uploaded image, if the viewer can read the organization it belongs to. */
export async function getMedia(db: Tx, ctx: AuthContext, id: string) {
  const [row] = await db.select().from(schema.media).where(eq(schema.media.id, id));
  if (!row || !ctx.can("org:read", row.organizationId)) throw notFound("Image");
  return { contentType: row.contentType, bytes: row.bytes, sha256: row.sha256 };
}
