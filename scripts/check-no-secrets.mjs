#!/usr/bin/env node
/**
 * DishSense Secret Hygiene Scanner
 * Fails with exit code 1 if tracked (or candidate untracked, non-ignored) files
 * contain private keys, live Google/Firebase API keys, or forbidden secret filenames.
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const FORBIDDEN_FILENAMES = [
  /^\.env($|\.(?!example$|.*\.example$).+)/i,
  /^\.firebaserc$/i,
  /service-account.*\.json$/i,
  /^google-services\.json$/i,
  /^GoogleService-Info\.plist$/i,
  /\.(pem|key|p12|pfx|keystore|jks)$/i,
];

const SECRET_PATTERNS = [
  { name: "Private Key Block", regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Live Google API Key", regex: /AIzaSy[0-9A-Za-z_-]{33}/ },
  { name: "GitHub Token", regex: /\bgh[pousr]_[0-9A-Za-z]{36,}\b/ },
  { name: "Service Account Private Key Field", regex: /"private_key"\s*:\s*"-----BEGIN/ },
];

const IGNORE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff", ".woff2", ".pdf", ".sqlite", ".db"]);

function listCandidateFiles() {
  const output = execSync("git ls-files --cached --others --exclude-standard", {
    encoding: "utf8",
  });
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

const violations = [];
const files = listCandidateFiles();

for (const relPath of files) {
  const normalized = relPath.replace(/\\/g, "/");
  const base = path.posix.basename(normalized);

  if (FORBIDDEN_FILENAMES.some((re) => re.test(base))) {
    violations.push(`${normalized}: forbidden secret filename`);
    continue;
  }

  if (
    normalized.startsWith("worker/secrets/") ||
    normalized.startsWith("worker/cache/") ||
    normalized.startsWith("apps/mobile/secrets/")
  ) {
    violations.push(`${normalized}: forbidden secret/cache directory`);
    continue;
  }

  const ext = path.extname(base).toLowerCase();
  if (IGNORE_EXTENSIONS.has(ext) || !fs.existsSync(relPath)) {
    continue;
  }

  let stat;
  try {
    stat = fs.statSync(relPath);
  } catch {
    continue;
  }
  if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
    continue;
  }

  const content = fs.readFileSync(relPath, "utf8");
  for (const { name, regex } of SECRET_PATTERNS) {
    if (regex.test(content)) {
      violations.push(`${normalized}: matched ${name}`);
    }
  }
}

if (violations.length > 0) {
  console.error("Secret hygiene check FAILED:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(`Secret hygiene check passed (${files.length} files scanned).`);
