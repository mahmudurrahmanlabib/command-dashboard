import { DashboardScreen } from "@/components/dashboard/dashboard-screen";

export default async function DashboardPage({ params, searchParams }: { params: Promise<{ dashboardId: string }>; searchParams: Promise<{ range?: string }> }) {
  const [{ dashboardId }, { range }] = await Promise.all([params, searchParams]);
  return <DashboardScreen dashboardId={dashboardId} range={range} path={`/d/${dashboardId}`} asDashboard />;
}
