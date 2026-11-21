// Browser-test stand-in for the Server Actions: records calls; "dup_user" simulates a database refusal.
export async function linkAccountAction(_prev, formData) {
  (window.__calls ||= []).push(Object.fromEntries(formData.entries()));
  if (formData.get("username") === "dup_user") return { status: "error", message: "You already have an account on this network. Unlink it first, or wait for its review, before adding another one.", stamp: Date.now(), values: { username: "dup_user", url: "" } };
  return { status: "success", message: "Account submitted. Its status is Pending until it is verified.", stamp: Date.now(), accountId: "x" };
}
export async function unlinkAccountAction(_prev, formData) {
  (window.__calls ||= []).push(Object.fromEntries(formData.entries()));
  return { status: "success", message: "Account unlinked. The network slot is available again.", stamp: Date.now(), accountId: "x" };
}
