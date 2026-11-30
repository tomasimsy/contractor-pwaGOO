import { createBrowserClient } from "@supabase/ssr";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Missing Supabase environment variables. Check .env.local file");
}

// Stores the session in cookies (not localStorage), so middleware and
// server routes can read it. Users signed in before this change must sign in once more.
export const supabase = createBrowserClient(supabaseUrl, supabaseAnonKey);
