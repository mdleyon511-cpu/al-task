// Screenshot validation and sanitising. Pure module: header parsing only, no decoding and no native dependency.
// A file is accepted only when its CONTENT is a PNG, JPEG or WebP (the declared type is never trusted), it is at most 5 MB,
// its dimensions are 200..8000 px per side, and it is structurally complete. Metadata that can leak private data
// (EXIF/GPS, text chunks) is removed from PNG and JPEG before storage. The SHA-256 of the sanitised bytes is the
// duplicate-evidence fingerprint.
import { createHash } from "node:crypto";

export const MAX_BYTES = 5 * 1024 * 1024;
export const MIN_SIDE = 200;
export const MAX_SIDE = 8000;
export type Mime = "image/png" | "image/jpeg" | "image/webp";
export type ImageError = "empty" | "too_large" | "unsupported_type" | "corrupt" | "too_small" | "too_big_dimensions" | "animated";
export type ImageInfo = { mime: Mime; ext: "png" | "jpg" | "webp"; width: number; height: number; bytes: Uint8Array; size: number; sha256: string };

export const IMAGE_ERROR_TEXT: Record<ImageError, string> = {
  empty: "The file is empty.",
  too_large: "The screenshot is larger than 5 MB.",
  unsupported_type: "Only PNG, JPEG or WebP screenshots are accepted.",
  corrupt: "The image could not be read. Please take a new screenshot.",
  too_small: `The screenshot must be at least ${MIN_SIDE} x ${MIN_SIDE} pixels.`,
  too_big_dimensions: `The screenshot must be at most ${MAX_SIDE} x ${MAX_SIDE} pixels.`,
  animated: "Animated images are not accepted.",
};

const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const le24 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
const le32 = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const ascii = (b: Uint8Array, o: number, n: number) => String.fromCharCode(...b.subarray(o, o + n));
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};

type Parsed = { mime: Mime; width: number; height: number; clean: Uint8Array } | ImageError;

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Critical chunks + transparency + colour info needed to render correctly. Everything else (tEXt, iTXt, zTXt, eXIf, tIME, ...) is dropped.
const PNG_KEEP = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "pHYs"]);

function parsePng(b: Uint8Array): Parsed {
  if (b.length < 33) return "corrupt";
  let pos = 8;
  let width = 0, height = 0, sawIdat = false, sawEnd = false;
  const kept: Uint8Array[] = [b.subarray(0, 8)];
  let first = true;
  while (pos + 12 <= b.length) {
    const len = u32(b, pos);
    const type = ascii(b, pos + 4, 4);
    const end = pos + 12 + len;
    if (len > b.length || end > b.length) return "corrupt";
    if (first) {
      if (type !== "IHDR" || len !== 13) return "corrupt";
      width = u32(b, pos + 8); height = u32(b, pos + 12);
      first = false;
    }
    if (type === "acTL") return "animated";
    if (type === "IDAT") sawIdat = true;
    if (PNG_KEEP.has(type)) kept.push(b.subarray(pos, end));
    pos = end;
    if (type === "IEND") { sawEnd = true; break; }
  }
  // Bytes after IEND (polyglot / appended payloads) are discarded because only the kept chunks are re-emitted.
  if (!sawEnd || !sawIdat) return "corrupt";
  return { mime: "image/png", width, height, clean: concat(kept) };
}

function parseJpeg(b: Uint8Array): Parsed {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return "corrupt";
  const kept: Uint8Array[] = [b.subarray(0, 2)];
  let pos = 2, width = 0, height = 0, sawSos = false, sawEoi = false;
  while (pos + 2 <= b.length) {
    if (b[pos] !== 0xff) return "corrupt";
    let marker = b[pos + 1];
    while (marker === 0xff && pos + 2 < b.length) { pos++; marker = b[pos + 1]; }
    if (marker === 0xd9) { kept.push(b.subarray(pos, pos + 2)); sawEoi = true; break; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { kept.push(b.subarray(pos, pos + 2)); pos += 2; continue; }
    if (pos + 4 > b.length) return "corrupt";
    const len = (b[pos + 2] << 8) | b[pos + 3];
    if (len < 2 || pos + 2 + len > b.length) return "corrupt";
    const seg = b.subarray(pos, pos + 2 + len);
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) { height = (b[pos + 5] << 8) | b[pos + 6]; width = (b[pos + 7] << 8) | b[pos + 8]; }
    // Drop APP1..APP15 (EXIF, XMP, ICC kept out too), COM. Keep APP0 (JFIF) and APP14 (Adobe colour transform).
    const drop = (marker >= 0xe1 && marker <= 0xed) || marker === 0xef || marker === 0xfe;
    if (!drop) kept.push(seg);
    pos += 2 + len;
    if (marker === 0xda) {
      // Entropy-coded data until the next real marker (0xFF followed by neither 0x00 nor a restart marker).
      const start = pos;
      while (pos + 1 < b.length && !(b[pos] === 0xff && b[pos + 1] !== 0x00 && !(b[pos + 1] >= 0xd0 && b[pos + 1] <= 0xd7))) pos++;
      kept.push(b.subarray(start, pos));
      sawSos = true;
    }
  }
  if (!sawSos || !sawEoi || !width || !height) return "corrupt";
  return { mime: "image/jpeg", width, height, clean: concat(kept) };
}

function parseWebp(b: Uint8Array): Parsed {
  if (b.length < 30 || ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return "corrupt";
  if (le32(b, 4) + 8 > b.length) return "corrupt";
  const kind = ascii(b, 12, 4);
  let width = 0, height = 0;
  if (kind === "VP8X") {
    if (b[20] & 0x02) return "animated";
    width = le24(b, 24) + 1; height = le24(b, 27) + 1;
  } else if (kind === "VP8 ") {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return "corrupt";
    width = (b[26] | (b[27] << 8)) & 0x3fff; height = (b[28] | (b[29] << 8)) & 0x3fff;
  } else if (kind === "VP8L") {
    if (b[20] !== 0x2f) return "corrupt";
    const bits = le32(b, 21);
    width = (bits & 0x3fff) + 1; height = ((bits >>> 14) & 0x3fff) + 1;
  } else return "corrupt";
  // Trim anything after the RIFF payload.
  return { mime: "image/webp", width, height, clean: b.subarray(0, le32(b, 4) + 8) };
}

function sniff(b: Uint8Array): "png" | "jpeg" | "webp" | null {
  if (b.length >= 8 && PNG_SIG.every((v, i) => b[i] === v)) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  return null;
}

export function validateImage(input: Uint8Array): { ok: true; image: ImageInfo } | { ok: false; error: ImageError } {
  if (input.length === 0) return { ok: false, error: "empty" };
  if (input.length > MAX_BYTES) return { ok: false, error: "too_large" };
  const kind = sniff(input);
  if (!kind) return { ok: false, error: "unsupported_type" };
  const parsed = kind === "png" ? parsePng(input) : kind === "jpeg" ? parseJpeg(input) : parseWebp(input);
  if (typeof parsed === "string") return { ok: false, error: parsed };
  if (!Number.isInteger(parsed.width) || !Number.isInteger(parsed.height) || parsed.width < 1 || parsed.height < 1) return { ok: false, error: "corrupt" };
  if (parsed.width < MIN_SIDE || parsed.height < MIN_SIDE) return { ok: false, error: "too_small" };
  if (parsed.width > MAX_SIDE || parsed.height > MAX_SIDE) return { ok: false, error: "too_big_dimensions" };
  const ext = parsed.mime === "image/png" ? "png" : parsed.mime === "image/jpeg" ? "jpg" : "webp";
  const sha256 = createHash("sha256").update(parsed.clean).digest("hex");
  return { ok: true, image: { mime: parsed.mime, ext, width: parsed.width, height: parsed.height, bytes: parsed.clean, size: parsed.clean.length, sha256 } };
}
