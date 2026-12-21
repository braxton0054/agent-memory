import {
  createClient,
  type SupabaseClient,
} from "jsr:@supabase/supabase-js@2";
import { HttpError } from "./http.ts";

let cached: SupabaseClient | null = null;

export function getServiceClient(): SupabaseClient {
  if (cached) return cached;

  const url = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRoleKey) {
    throw new HttpError(
      500,
      "Server misconfigured: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing",
    );
  }

  cached = createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return cached;
}
