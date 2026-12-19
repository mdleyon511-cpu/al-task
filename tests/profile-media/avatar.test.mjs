import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateProfileAvatar, isOwnProfileAvatarPath, MAX_PROFILE_AVATAR_BYTES } from "../../src/lib/profile/avatar-core.ts";
import { png, jpeg, webp } from "../verification/helpers.mjs";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const OBJECT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const read = (path) => readFileSync(new URL("../../" + path, import.meta.url), "utf8");

test("profile avatar accepts PNG and JPEG bytes and uses sanitized content", () => {
  const p = validateProfileAvatar(png(400, 400, { text: true, trailing: true }));
  assert.equal(p.ok, true);
  if (!p.ok) return;
  assert.equal(p.image.mime, "image/png");
  assert.equal(p.image.ext, "png");
  assert.doesNotMatch(Buffer.from(p.image.bytes).toString("latin1"), /secret-gps-here|<\?php/);

  const j = validateProfileAvatar(jpeg(480, 480, { exif: true }));
  assert.equal(j.ok, true);
  if (!j.ok) return;
  assert.equal(j.image.mime, "image/jpeg");
  assert.equal(j.image.ext, "jpg");
  assert.doesNotMatch(Buffer.from(j.image.bytes).toString("latin1"), /Exif|GPS:/);
});

test("profile avatar enforces size, format, structural and dimension limits", () => {
  assert.deepEqual(validateProfileAvatar(new Uint8Array(0)), { ok: false, error: "empty" });
  assert.deepEqual(validateProfileAvatar(new Uint8Array(MAX_PROFILE_AVATAR_BYTES + 1)), { ok: false, error: "too_large" });
  assert.deepEqual(validateProfileAvatar(webp(300, 300)), { ok: false, error: "unsupported_type" });
  assert.deepEqual(validateProfileAvatar(new TextEncoder().encode("GIF89a")), { ok: false, error: "unsupported_type" });
  assert.deepEqual(validateProfileAvatar(png(100, 300)), { ok: false, error: "too_small" });
  assert.deepEqual(validateProfileAvatar(png(2049, 300)), { ok: false, error: "too_large_dimensions" });
  assert.deepEqual(validateProfileAvatar(png(300, 300).subarray(0, 48)), { ok: false, error: "corrupt" });
});

test("avatar object path must be a random PNG/JPEG object in the caller's own folder", () => {
  assert.equal(isOwnProfileAvatarPath(`${USER}/${OBJECT}.png`, USER), true);
  assert.equal(isOwnProfileAvatarPath(`${USER}/${OBJECT}.jpg`, USER), true);
  assert.equal(isOwnProfileAvatarPath(`${USER}/${OBJECT}.webp`, USER), false);
  assert.equal(isOwnProfileAvatarPath(`${OTHER}/${OBJECT}.png`, USER), false);
  assert.equal(isOwnProfileAvatarPath(`${USER}/../${OBJECT}.png`, USER), false);
  assert.equal(isOwnProfileAvatarPath(`https://example.com/${OBJECT}.png`, USER), false);
  assert.equal(isOwnProfileAvatarPath(`${USER}/${OBJECT}.png/extra`, USER), false);
  assert.equal(isOwnProfileAvatarPath(`${USER}/not-a-uuid.png`, USER), false);
});

test("avatar upload actions derive identity from session and write only validated owner paths", () => {
  const action = read("src/app/(protected)/profile/avatar-actions.ts");
  assert.match(action, /sessionDeps\(\)/);
  assert.match(action, /gate\(base, "profile-avatar-upload"/);
  assert.match(action, /randomUUID\(\)/);
  assert.match(action, /validateProfileAvatar\(/);
  assert.match(action, /storage\.upload\(/);
  assert.match(action, /\.update\(\{ avatar_url: newPath \}\)/);
  assert.match(action, /isOwnProfileAvatarPath\(oldPath, user\.id\)/);
  assert.doesNotMatch(action, /formData\.get\(["']user(Id|_id)["']\)/);
  assert.doesNotMatch(action, /NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY/);
});

test("profile avatar bucket remains private with strict size and type restrictions and owner path constraint", () => {
  const sql = read("supabase/migrations/20261219101000_phase11_profile_avatars.sql");
  assert.match(sql, /'profile-avatars', 'profile-avatars', false, 2097152, array\['image\/png', 'image\/jpeg'\]/);
  assert.match(sql, /profiles_avatar_url_object_path/);
  assert.match(sql, /split_part\(avatar_url/);
  assert.match(sql, /id::text/);
  assert.doesNotMatch(sql, /create policy[^;]*profile-avatars/i);
  assert.match(sql, /public\.profiles[\s\S]*?avatar_url is null/);
});

test("private avatar URLs are signed briefly and only for the authenticated owner's object path", () => {
  const server = read("src/lib/profile/avatar-server.ts");
  assert.match(server, /isOwnProfileAvatarPath\(objectPath, userId\)/);
  assert.match(server, /createSignedUrl\(objectPath, PROFILE_AVATAR_SIGNED_URL_SECONDS\)/);
  assert.match(server, /PROFILE_AVATAR_SIGNED_URL_SECONDS = 300/);
  assert.match(read("src/components/auth/ProfileAvatarForm.tsx"), /accept="image\/png,image\/jpeg/);
  assert.match(read("src/components/auth/Avatar.tsx"), /src=\{avatarUrl\}/);
  assert.match(read("src/components/auth/Avatar.tsx"), /loading="lazy"/);
});
