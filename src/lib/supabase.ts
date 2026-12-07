import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

/**
 * Esquema de la base que usa la app. Por defecto "public" (producción).
 * En local se puede usar "testing" con VITE_SUPABASE_SCHEMA=testing en .env.local.
 */
export const DB_SCHEMA: string = import.meta.env.VITE_SUPABASE_SCHEMA || "public";

export const supabase = createClient(supabaseUrl, supabasePublishableKey, {
  db: { schema: DB_SCHEMA },
});
