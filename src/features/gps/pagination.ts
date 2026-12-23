import type { SupabaseClient } from "@supabase/supabase-js";

const PAGE_SIZE = 1000;
const DEFAULT_MAX_ROWS = 250_000;

/**
 * Fetches all GPS rows for an activity using `.range()` pagination so
 * Supabase PostgREST's default 1,000-row cap never silently truncates
 * workouts longer than ~16.6 minutes at 1 Hz.
 */
export async function fetchAllActivityPointRows(
  supabase: SupabaseClient,
  activityId: string,
  options: { userId?: string; maxRows?: number } = {}
): Promise<{ rows: Array<Record<string, unknown>>; error: { message: string } | null }> {
  const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
  const rows: Array<Record<string, unknown>> = [];
  let hitCap = false;

  for (let offset = 0; offset < maxRows; offset += PAGE_SIZE) {
    const end = Math.min(offset + PAGE_SIZE - 1, maxRows - 1);
    let query = supabase
      .from("activity_points")
      .select("*")
      .eq("activity_id", activityId);

    if (options.userId) {
      query = query.eq("user_id", options.userId);
    }

    const { data, error } = await query
      .order("seq", { ascending: true })
      .range(offset, end);
    if (error) {
      return { rows, error: { message: error.message } };
    }
    if (!data || data.length === 0) {
      break;
    }

    rows.push(...(data as Array<Record<string, unknown>>));
    if (data.length < PAGE_SIZE) {
      break;
    }
    if (end >= maxRows - 1) {
      hitCap = true;
    }
  }

  if (hitCap) {
    console.warn(`[gps/pagination] Reached maxRows=${maxRows} for activity ${activityId}; additional rows were not loaded.`);
  }

  return { rows, error: null };
}
