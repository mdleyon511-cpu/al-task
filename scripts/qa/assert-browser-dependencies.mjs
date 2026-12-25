import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const require = createRequire(resolve(root, "package.json"));

for (const name of ["esbuild", "playwright", "react-dom/client"]) {
  try {
    require.resolve(name);
  } catch {
    throw new Error("Required browser-test package is missing: " + name);
  }
}

const { chromium } = require("playwright");
const executable = chromium.executablePath();
await access(executable, constants.X_OK);

console.log("Browser test prerequisites verified.");
console.log("Playwright Chromium executable:", executable);
