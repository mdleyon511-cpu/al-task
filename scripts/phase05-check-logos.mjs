#!/usr/bin/env node
// Lists which of the 20 official network logo files are present in public/logos/networks/.
// Usage (from the project root):  node scripts/phase05-check-logos.mjs      exit code 0 = all present, 1 = some missing.
// Phase 05 does NOT ship brand logos (they are the networks' trademarks and must be the official, unmodified files).
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
const root = resolve(process.argv[2] ?? process.cwd());
const NETWORKS = [["instagram", "Instagram"], ["youtube", "YouTube"], ["threads", "Threads"], ["x-twitter", "X (Twitter)"], ["linkedin", "LinkedIn"], ["github", "GitHub"], ["tiktok", "TikTok"], ["telegram", "Telegram"], ["reddit", "Reddit"], ["soundcloud", "SoundCloud"], ["discord", "Discord"], ["quora", "Quora"], ["spotify", "Spotify"], ["facebook", "Facebook"], ["snapchat", "Snapchat"], ["pinterest", "Pinterest"], ["likee", "Likee"], ["vk", "VK"], ["bluesky", "Bluesky"], ["max", "MAX"]];
let missing = 0;
for (const [slug, name] of NETWORKS) {
  const ok = existsSync(join(root, "public", "logos", "networks", `${slug}.svg`));
  if (!ok) missing++;
  console.log(`${ok ? "present" : "MISSING"}  public/logos/networks/${slug}.svg   (${name})`);
}
console.log(`\n${20 - missing} of 20 present.${missing ? " Missing logos show a neutral placeholder in the app; they are never replaced by a recreated brand mark." : ""}`);
process.exit(missing ? 1 : 0);
