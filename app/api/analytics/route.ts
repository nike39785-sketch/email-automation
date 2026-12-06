import { NextRequest, NextResponse } from "next/server";
import { getApiContext } from "@/lib/api-context";

const eventTypes = ["accepted", "delivered", "opened", "clicked", "soft_bounce", "hard_bounce", "blocked", "complaint", "unsubscribed"] as const;

export async function GET(request: NextRequest) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const days = Math.min(Math.max(Number(request.nextUrl.searchParams.get("days")) || 30, 1), 365);
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const { count: campaignCount, error: campaignError } = await context.supabase.from("campaigns")
    .select("id", { count: "exact", head: true }).eq("workspace_id", context.workspaceId).is("deleted_at", null);
  if (campaignError) return NextResponse.json({ error: "Could not load analytics." }, { status: 500 });

  const eventCounts = await Promise.all(eventTypes.map(async (eventType) => {
    const result = await context.supabase.from("email_events")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", context.workspaceId)
      .eq("event_type", eventType)
      .gte("occurred_at", from);
    if (result.error) throw new Error("Could not load analytics events.");
    return [eventType, result.count ?? 0] as const;
  }));
  const counts = Object.fromEntries(eventCounts) as Record<(typeof eventTypes)[number], number>;
  const { count: failedCount, error: failedError } = await context.supabase.from("email_logs")
    .select("id", { count: "exact", head: true }).eq("workspace_id", context.workspaceId)
    .eq("status", "failed").gte("created_at", from);
  const { count: pendingCount, error: pendingError } = await context.supabase.from("email_queue")
    .select("id", { count: "exact", head: true }).eq("workspace_id", context.workspaceId)
    .in("status", ["pending", "retry", "processing"]);
  const { count: trackedCampaigns, error: trackedError } = await context.supabase.from("campaigns")
    .select("id", { count: "exact", head: true }).eq("workspace_id", context.workspaceId)
    .eq("track_opens", true).is("deleted_at", null);
  const { count: trackedClickCampaigns, error: trackedClickError } = await context.supabase.from("campaigns")
    .select("id", { count: "exact", head: true }).eq("workspace_id", context.workspaceId)
    .eq("track_clicks", true).is("deleted_at", null);
  const { count: attemptedCount, error: attemptedError } = await context.supabase.from("email_logs")
    .select("id", { count: "exact", head: true }).eq("workspace_id", context.workspaceId).gte("created_at", from);
  if (failedError || pendingError || trackedError || trackedClickError || attemptedError) return NextResponse.json({ error: "Could not load analytics totals." }, { status: 500 });

  const { data: dailyEvents, error: dailyError } = await context.supabase.from("email_events")
    .select("occurred_at,event_type").eq("workspace_id", context.workspaceId)
    .eq("event_type", "delivered").gte("occurred_at", from).order("occurred_at").limit(10000);
  if (dailyError) return NextResponse.json({ error: "Could not load delivery trends." }, { status: 500 });
  const dailyMap = new Map<string, number>();
  for (const event of dailyEvents ?? []) {
    const day = event.occurred_at.slice(0, 10);
    dailyMap.set(day, (dailyMap.get(day) || 0) + 1);
  }
  const daily = Array.from({ length: days }, (_, index) => {
    const date = new Date(Date.now() - (days - 1 - index) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    return { date, delivered: dailyMap.get(date) || 0 };
  });
  const accepted = counts.accepted || 0;
  const delivered = counts.delivered || 0;

  return NextResponse.json({
    data: {
      campaigns: campaignCount ?? 0,
      attempted: attemptedCount ?? 0,
      accepted,
      delivered,
      failed: failedCount ?? 0,
      bounced: counts.soft_bounce + counts.hard_bounce,
      opened: counts.opened,
      clicked: counts.clicked,
      complaints: counts.complaint,
      unsubscribed: counts.unsubscribed,
      pending: pendingCount ?? 0,
      deliveryRate: accepted > 0 ? delivered / accepted : null,
      openRate: trackedCampaigns && delivered > 0 ? counts.opened / delivered : null,
      clickRate: trackedClickCampaigns && delivered > 0 ? counts.clicked / delivered : null,
      openTrackingEnabled: (trackedCampaigns ?? 0) > 0,
      clickTrackingEnabled: (trackedClickCampaigns ?? 0) > 0,
      daily,
      dateRangeDays: days,
    },
  });
}
