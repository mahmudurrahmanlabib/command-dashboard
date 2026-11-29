import type { Metadata } from "next";
import { SharedPage, loadShared } from "@/components/dashboard/shared-page";

export const dynamic = "force-dynamic";
// Framing is allowed only from COMMAND_EMBED_ORIGINS (see src/proxy.ts), and only for links made with embedding on.
export const metadata: Metadata = { title: "Dashboard", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function EmbedPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ range?: string }> }) {
  const [{ token }, { range }] = await Promise.all([params, searchParams]);
  const shared = await loadShared(token, true, range);
  return <SharedPage shared={shared} embed />;
}
