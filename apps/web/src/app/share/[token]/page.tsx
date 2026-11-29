import type { Metadata } from "next";
import { SharedPage, loadShared } from "@/components/dashboard/shared-page";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Shared dashboard", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function SharePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ range?: string }> }) {
  const [{ token }, { range }] = await Promise.all([params, searchParams]);
  const shared = await loadShared(token, false, range);
  return <SharedPage shared={shared} embed={false} />;
}
