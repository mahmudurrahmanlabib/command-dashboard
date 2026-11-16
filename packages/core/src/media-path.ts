/** Client-safe helpers for logo paths. Uploaded images live at /api/media/<id>. */
export const MEDIA_PATH_PREFIX = "/api/media/";

/** Only our own media paths are ever rendered as logos. */
export function isMediaPath(value: string | null | undefined): value is string {
  return typeof value === "string" && /^\/api\/media\/med_[a-z0-9]{16}$/.test(value);
}
