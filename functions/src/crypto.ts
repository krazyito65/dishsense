import { createHash, randomBytes } from "node:crypto";

export const SHARE_TOKEN_BYTES = 32; // 256-bit CSPRNG entropy

export function hashIdentifier(value: string): string {
  return createHash("sha3-256").update(value, "utf8").digest("hex");
}

export function hashShareToken(token: string): string {
  if (typeof token !== "string" || token.length < 32) {
    throw new Error("Invalid share token format");
  }
  return hashIdentifier(token);
}

export function generateShareToken(): { token: string; tokenHash: string } {
  const token = randomBytes(SHARE_TOKEN_BYTES).toString("base64url");
  return { token, tokenHash: hashShareToken(token) };
}
