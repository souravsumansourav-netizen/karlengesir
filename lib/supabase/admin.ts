import { createClient } from "@supabase/supabase-js";
import type { Database } from "../database.types";
import { getEnvVar } from "../env";

let _admin: ReturnType<typeof createClient<Database>> | null = null;

// Server-only Supabase client with service-role permissions
// Bypasses RLS to insert validated file records and manage admin tasks.
// Created once per Worker isolate and reused — building a client costs CPU.
export function createAdminClient() {
  if (_admin) return _admin;
  const supabaseUrl = getEnvVar(
    "NEXT_PUBLIC_SUPABASE_URL",
    "SUPABASE_URL"
  );
  const serviceRoleKey = getEnvVar(
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_SERVICE_KEY",
    "SUPABASE_SECRET_KEY",
    "SUPABASE_ADMIN_KEY",
    "SERVICE_ROLE_KEY"
  );

  if (!supabaseUrl) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL environment variable");
  }

  if (!serviceRoleKey) {
    throw new Error(
      "Missing SUPABASE_SERVICE_ROLE_KEY environment variable. This key is required for server-side API operations."
    );
  }

  _admin = createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return _admin;
}

// Lazy getter function for request-time access
export const getSupabaseAdmin = createAdminClient;
