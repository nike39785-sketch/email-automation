import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type ApiContext = {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>;
  userId: string;
  workspaceId: string;
  role: "owner" | "admin" | "member" | "viewer";
};

export async function getApiContext(): Promise<ApiContext | null> {
  const supabase = await createSupabaseServerClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return null;

  const cookieStore = cookies();
  const selectedWorkspace = cookieStore.get("qordic-workspace-id")?.value;
  let membershipQuery = supabase
    .from("workspace_members")
    .select("workspace_id, role")
    .eq("user_id", userData.user.id)
    .order("created_at", { ascending: true })
    .limit(1);

  if (selectedWorkspace) {
    membershipQuery = membershipQuery.eq("workspace_id", selectedWorkspace);
  }

  const { data: membership, error: membershipError } = await membershipQuery.maybeSingle();
  if (membershipError || !membership) return null;

  return {
    supabase,
    userId: userData.user.id,
    workspaceId: membership.workspace_id,
    role: membership.role,
  };
}

export function hasEditAccess(role: ApiContext["role"]): boolean {
  return role !== "viewer";
}

export function hasAdminAccess(role: ApiContext["role"]): boolean {
  return role === "owner" || role === "admin";
}
