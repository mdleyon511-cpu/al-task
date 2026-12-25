import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { translate } from "../../src/lib/i18n/core.ts";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const page = readFileSync(resolve(root, "src/app/page.tsx"), "utf8");

const HOME_MESSAGES = [
  "homeNavHow", "homeNavWorkers", "homeNavAdvertisers", "homeEyebrow",
  "homeHeadline", "homeIntro", "homePrimaryCta", "homeSecondaryCta", "homeSignIn",
  "homePreviewEyebrow", "homePreviewTitle", "homePreviewTaskTitle",
  "homePreviewTaskDescription", "homePreviewProofTitle", "homePreviewProofDescription",
  "homePreviewProgressTitle", "homePreviewProgressDescription", "homePreviewFootnote",
  "homeTrustNoteOne", "homeTrustNoteTwo", "homePathsEyebrow", "homePathsTitle",
  "homeWorkerTitle", "homeWorkerDescription", "homeWorkerPointOne", "homeWorkerPointTwo",
  "homeWorkerPointThree", "homeWorkerCta", "homeAdvertiserTitle", "homeAdvertiserDescription",
  "homeAdvertiserPointOne", "homeAdvertiserPointTwo", "homeAdvertiserPointThree",
  "homeAdvertiserCta", "homeHowEyebrow", "homeHowTitle", "homeStepOneTitle",
  "homeStepOneDescription", "homeStepTwoTitle", "homeStepTwoDescription",
  "homeStepThreeTitle", "homeStepThreeDescription", "homeTrustEyebrow", "homeTrustTitle",
  "homeTrustOneTitle", "homeTrustOneDescription", "homeTrustTwoTitle",
  "homeTrustTwoDescription", "homeTrustThreeTitle", "homeTrustThreeDescription",
  "homeClosingTitle", "homeClosingDescription", "homeClosingCta",
];

test("the public homepage is branded for AL Task rather than the Next.js starter", () => {
  assert.match(page, /export default function Home/);
  assert.match(page, /AL Task home/);
  assert.match(page, /<h1[\s\S]*?<LocalizedText id="homeHeadline"/);
  assert.doesNotMatch(page, /next\.svg|vercel\.svg|Templates|Deploy Now|Get started by editing/);
});

test("the homepage provides working account entry points and meaningful section navigation", () => {
  assert.match(page, /href="\/signup"/);
  assert.match(page, /href="\/login"/);
  assert.match(page, /href="#how-it-works"/);
  assert.match(page, /id="workers"/);
  assert.match(page, /id="advertisers"/);
  assert.match(page, /id="main-content"/);
});

test("every homepage message is available in English and Bangla", () => {
  for (const id of HOME_MESSAGES) {
    const english = translate("en", id);
    const bangla = translate("bn", id);
    assert.notEqual(english, id, `missing English message: ${id}`);
    assert.notEqual(bangla, id, `missing Bangla message: ${id}`);
    assert.notEqual(english, bangla, `message is not translated: ${id}`);
  }
});

test("the homepage keeps its product preview explicitly illustrative", () => {
  assert.match(page, /aria-label="Main navigation"/);
  assert.match(page, /aria-label="Illustrative task workflow"/);
  assert.match(page, /homePreviewFootnote/);
});
