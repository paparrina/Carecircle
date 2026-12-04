"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const coordinates = z.object({
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  accuracy: z.number().finite().min(0).max(40075000)
});

export type CircleCoordinates = z.infer<typeof coordinates>;

export async function updateCirclePresence(
  circleId: string,
  intent: "wellbeing" | "location" | "stop",
  position?: CircleCoordinates
) {
  if (!z.string().uuid().safeParse(circleId).success) return false;
  const supabase = await createClient();
  let result;
  switch (intent) {
    case "wellbeing":
      result = await supabase.rpc("share_circle_presence", { p_circle_id: circleId, p_kind: intent });
      break;
    case "location": {
      const parsed = coordinates.safeParse(position);
      if (!parsed.success) return false;
      const { latitude, longitude, accuracy } = parsed.data;
      result = await supabase.rpc("share_circle_presence", {
        p_circle_id: circleId, p_kind: intent,
        p_latitude: latitude, p_longitude: longitude, p_accuracy: accuracy
      });
      break;
    }
    case "stop":
      result = await supabase.rpc("stop_sharing_circle_location", { p_circle_id: circleId });
      break;
    default:
      return false;
  }
  if (result.error) return false;
  revalidatePath(`/app/${circleId}/home`);
  return true;
}
