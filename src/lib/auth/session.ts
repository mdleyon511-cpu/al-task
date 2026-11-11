import "server-only";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "./supabase-server";

/** Auth-server confirmed user (fresh record incl. email_confirmed_at). Used by every protected page. */
export async function requireVerifiedUser(next: string) {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect(`/login?next=${encodeURIComponent(next)}`);
  // Not on /login: the proxy sends signed-in users away from /login, which would loop.
  if (!data.user.email_confirmed_at) redirect("/resend-confirmation");
  return { supabase, user: data.user };
}

export const PROFILE_SELECT =
  "username,country,country_code,city,gender,postcode,primary_device,hobby,date_of_birth,occupation,preferred_language,avatar_url";
