import { sha3_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * Post-quantum resilient capability token utilities for Doctor / Guest share links.
 * - Tokens are 256-bit CSPRNG values (32 random bytes -> 43 unpadded base64url chars).
 * - Only the NIST SHA3-256 hex digest is stored in Firestore (`shareTokens/{tokenHash}`),
 *   immune to length-extension attacks and retaining >=128-bit post-quantum preimage security.
 */

export const SHARE_TOKEN_BYTE_LENGTH = 32;
export const SHARE_TOKEN_HASH_REGEX = /^[a-f0-9]{64}$/;

const BASE64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function bytesToBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? (bytes[i + 1] ?? 0) : 0;
    const b2 = has2 ? (bytes[i + 2] ?? 0) : 0;

    out += BASE64URL_ALPHABET[b0 >> 2];
    out += BASE64URL_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (has1) {
      out += BASE64URL_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)];
    }
    if (has2) {
      out += BASE64URL_ALPHABET[b2 & 0x3f];
    }
  }
  return out;
}

export function hashShareToken(token: string): string {
  if (typeof token !== "string" || token.length < 32) {
    throw new Error("Share token must be at least 32 characters (256-bit base64url recommended).");
  }
  return bytesToHex(sha3_256(utf8ToBytes(token)));
}

export function generateShareToken(): { token: string; tokenHash: string } {
  const bytes = new Uint8Array(SHARE_TOKEN_BYTE_LENGTH);
  const webCrypto = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (!webCrypto?.getRandomValues) {
    throw new Error("CSPRNG crypto.getRandomValues is unavailable in this runtime.");
  }
  webCrypto.getRandomValues(bytes);
  const token = bytesToBase64Url(bytes);
  return { token, tokenHash: hashShareToken(token) };
}
