import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
/** Valid PNG w x h (grey, 8 bit). `salt` makes the pixel data (and so the SHA-256) unique. */
export function png(w = 300, h = 300, { salt = 0, text = false, trailing = false } = {}) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = (x * 7 + y * 13) & 255;
  raw.writeUInt32BE(salt >>> 0, 1); // 32-bit salt -> unique content (and SHA-256) per value
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr)];
  if (text) parts.push(chunk("tEXt", Buffer.from("Comment\0secret-gps-here")));
  parts.push(chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0)));
  if (trailing) parts.push(Buffer.from("<?php evil ?>"));
  return new Uint8Array(Buffer.concat(parts));
}
/** Structurally valid JPEG (not decodable pixels, but all markers the validator reads). */
export function jpeg(w = 300, h = 300, { exif = false, salt = 0 } = {}) {
  const seg = (m, d) => Buffer.concat([Buffer.from([0xff, m, (d.length + 2) >> 8, (d.length + 2) & 255]), d]);
  const sof = Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
  const parts = [Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0"))];
  if (exif) parts.push(seg(0xe1, Buffer.from("Exif\0\0GPS:12.3,45.6")));
  parts.push(seg(0xc0, sof), seg(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([salt & 127, 1, 2, 3, 0xff, 0x00, 4]), Buffer.from([0xff, 0xd9]));
  return new Uint8Array(Buffer.concat(parts));
}
export function webp(w = 300, h = 300, salt = 0) {
  const vp8 = Buffer.alloc(10 + 4); // frame tag(3) + start code(3) + w(2) + h(2) + pad
  vp8.set([salt & 255, 0, 0, 0x9d, 0x01, 0x2a], 0); vp8.writeUInt16LE(w, 6); vp8.writeUInt16LE(h, 8);
  const chunkHdr = Buffer.alloc(8); chunkHdr.write("VP8 ", 0, "ascii"); chunkHdr.writeUInt32LE(vp8.length, 4);
  const body = Buffer.concat([Buffer.from("WEBP"), chunkHdr, vp8]);
  const hdr = Buffer.alloc(8); hdr.write("RIFF", 0, "ascii"); hdr.writeUInt32LE(body.length, 4);
  return new Uint8Array(Buffer.concat([hdr, body]));
}
export const sha = (b) => createHash("sha256").update(b).digest("hex");
