/**
 * Read a server environment variable, trying each name in order
 * (e.g. SUPABASE_SERVICE_ROLE_KEY, SUPABASE_SERVICE_KEY, …).
 * On Cloud Run these come from the service's variables and secrets.
 */
export function getEnvVar(...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = process.env[key];
    if (value) return value;
  }
  return undefined;
}
