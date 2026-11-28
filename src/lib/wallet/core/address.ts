// Destination address validation for withdrawals. Pure module (node:crypto for the TRON base58check checksum).
import { createHash } from "node:crypto";

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58Decode(s: string): Uint8Array | null {
  let n = 0n;
  for (const ch of s) { const i = B58.indexOf(ch); if (i < 0) return null; n = n * 58n + BigInt(i); }
  const bytes: number[] = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  for (const ch of s) { if (ch === "1") bytes.unshift(0); else break; }
  return Uint8Array.from(bytes);
}
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest();

/** TRON address: Base58Check, 25 bytes, version byte 0x41 (so it starts with "T"), checksum = first 4 bytes of sha256(sha256(payload)). */
export function isValidTronAddress(a: string): boolean {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return false;
  const raw = base58Decode(a);
  if (!raw || raw.length !== 25 || raw[0] !== 0x41) return false;
  const check = sha(sha(raw.subarray(0, 21)));
  return raw[21] === check[0] && raw[22] === check[1] && raw[23] === check[2] && raw[24] === check[3];
}
/** EVM address FORMAT only (0x + 40 hex). EIP-55 mixed-case checksums are not verified (needs keccak-256), documented limitation. */
export const isEvmAddressFormat = (a: string): boolean => /^0x[0-9a-fA-F]{40}$/.test(a);

export function validateWithdrawalAddress(raw: unknown, methodCode: string): { ok: true; address: string } | { ok: false; error: string } {
  const a = typeof raw === "string" ? raw.trim() : "";
  if (!a) return { ok: false, error: "Enter your wallet address." };
  if (methodCode === "usdt_bep20") return isEvmAddressFormat(a) ? { ok: true, address: a } : { ok: false, error: "Enter a valid BNB Smart Chain (BEP20) address: 0x followed by 40 hexadecimal characters." };
  if (methodCode === "usdt_trc20") return isValidTronAddress(a) ? { ok: true, address: a } : { ok: false, error: "Enter a valid TRON (TRC20) address that starts with T." };
  return { ok: false, error: "This withdrawal method is not available." };
}
