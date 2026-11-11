// Public Supabase settings for the auth layer. Only the URL and the publishable
// key are used here; no service-role key exists anywhere in the browser or in
// this auth layer.
export function getSupabaseEnv(): { url: string; key: string } {
  // Literal property access is required so Next.js can inline NEXT_PUBLIC_ vars.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (see .env.example).",
    );
  }
  return { url, key };
}

export const authCookieOptions = {
  path: "/",
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
};
