import { createClient } from "@/lib/supabase/server";

export type CirclePresence = {
  user_id: string;
  kind: "wellbeing" | "location";
  shared_at: string;
  expires_at: string;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  name: string | null;
};

export async function getCirclePresence(circleId: string) {
  const supabase = await createClient();
  const [{ data: { user } }, { data: entries, error }, { data: members }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from("circle_presence")
      .select("user_id, kind, shared_at, expires_at, latitude, longitude, accuracy")
      .eq("circle_id", circleId).order("shared_at", { ascending: false }),
    supabase.from("circle_members").select("user_id, profile:user_id(full_name)").eq("circle_id", circleId)
  ]);
  if (!user || error || !members?.some(({ user_id }) => user_id === user.id)) return null;
  const names = new Map(members.map(({ user_id, profile }) => [
    user_id, (Array.isArray(profile) ? profile[0] : profile)?.full_name ?? null
  ]));
  const rows = (entries ?? []) as Omit<CirclePresence, "name">[];
  return { viewerId: user.id, entries: rows.map((row) => ({ ...row, name: names.get(row.user_id) ?? null })) };
}
