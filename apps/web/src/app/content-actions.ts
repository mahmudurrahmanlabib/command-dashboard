"use server";
/** Server actions for the content calendar. Each calls @command/core, which authorizes. */
import { revalidatePath } from "next/cache";
import {
  CommandError,
  createContent,
  getContent,
  importContent,
  listContentVersions,
  restoreContentVersion,
  updateContent,
  type ContentCreate,
  type ContentUpdate,
} from "@command/core";
import { requireContext } from "@/lib/session";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: (c: Awaited<ReturnType<typeof requireContext>>) => Promise<T>, write = true): Promise<Result<T>> {
  try {
    const data = await fn(await requireContext());
    if (write) for (const p of ["/content", "/calendar"]) revalidatePath(p, "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof CommandError) return { ok: false, error: e.message };
    const issue = (e as { issues?: { path?: PropertyKey[]; message?: string }[] })?.issues?.[0];
    if (issue?.message) return { ok: false, error: issue.path?.length ? `${issue.path.map(String).join(".")}: ${issue.message}` : issue.message };
    console.error(e);
    return { ok: false, error: "Something went wrong. Check the server logs." };
  }
}

export async function readContentAction(id: string) {
  return run(async ({ db, ctx }) => ({ item: await getContent(db, ctx, id), versions: await listContentVersions(db, ctx, id) }), false);
}

export async function createContentAction(input: ContentCreate) {
  return run(({ db, ctx }) => createContent(db, ctx, input));
}

export async function updateContentAction(input: ContentUpdate) {
  return run(({ db, ctx }) => updateContent(db, ctx, input));
}

export async function restoreContentAction(id: string, revision: number) {
  return run(({ db, ctx }) => restoreContentVersion(db, ctx, id, revision));
}

export async function importContentAction(organizationId: string, text: string) {
  return run(async ({ db, ctx }) => {
    let file: unknown;
    try {
      file = JSON.parse(text);
    } catch {
      throw new CommandError("invalid", "This isn't a content file: it has to be JSON");
    }
    return importContent(db, ctx, organizationId, file);
  });
}
