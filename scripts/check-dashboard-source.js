"use strict";

// 校验独立面板仓与合并仓的面板源码是否保持一致。
// 用法：node scripts/check-dashboard-source.js         校验
//       node scripts/check-dashboard-source.js --write 更新根目录 SOURCE_MANIFEST.json

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const root = path.resolve(__dirname, "..");
const candidates = [
  path.join(root, "rewards-dashboard", "rewards-dashboard"),
  path.join(root, "rewards-dashboard"),
];
const sourceDir = candidates.find((dir) => fs.existsSync(path.join(dir, "server.js")));
if (!sourceDir) {
  console.error("[source-hash] 找不到面板源码目录。");
  process.exit(1);
}

const BINARY_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".ico", ".woff", ".woff2", ".ttf", ".zip", ".sqlite"]);
const SKIP_DIRS = new Set([".git", "data", "node_modules", "dist", "diagnostics", "coverage"]);
const SKIP_FILES = new Set([".env", ".env.local", "README.md", "package-lock.json"]);

function listFiles(dir, prefix = "") {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      out.push(...listFiles(path.join(dir, entry.name), rel));
    } else if (entry.isFile()) {
      if (SKIP_FILES.has(entry.name)) continue;
      if (entry.name.startsWith(".env.") && entry.name !== ".env.example") continue;
      if (/\.(log|db|db-wal|db-shm)$/i.test(entry.name)) continue;
      out.push(rel);
    }
  }
  return out;
}

function normalizedBytes(file, rel) {
  const raw = fs.readFileSync(file);
  const ext = path.extname(rel).toLowerCase();
  if (BINARY_EXT.has(ext)) return raw;
  return Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
}

function computeHash() {
  const files = listFiles(sourceDir).sort();
  const hash = crypto.createHash("sha256");
  for (const rel of files) {
    const bytes = normalizedBytes(path.join(sourceDir, rel), rel);
    hash.update(rel, "utf8");
    hash.update("\0");
    hash.update(String(bytes.length), "utf8");
    hash.update("\0");
    hash.update(bytes);
    hash.update("\0");
  }
  return { hash: `sha256:${hash.digest("hex")}`, files: files.length };
}

const manifestPath = path.join(root, "SOURCE_MANIFEST.json");
const actual = computeHash();
if (process.argv.includes("--write")) {
  const manifest = {
    panelSourceHash: actual.hash,
    files: actual.files,
    scope: "面板源码（server.js、lib、public、test、Dockerfile、package.json、env.example 等，不含 README）",
  };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`[source-hash] 已更新 SOURCE_MANIFEST.json：${actual.hash}（${actual.files} 个文件）`);
  process.exit(0);
}

let expected;
try {
  expected = JSON.parse(fs.readFileSync(manifestPath, "utf8")).panelSourceHash;
} catch (error) {
  console.error(`[source-hash] 无法读取 ${manifestPath}：${error.message}`);
  process.exit(1);
}
if (expected !== actual.hash) {
  console.error("[source-hash] 面板源码与 SOURCE_MANIFEST.json 不一致。");
  console.error(`  期望：${expected}`);
  console.error(`  实际：${actual.hash}（${actual.files} 个文件）`);
  console.error("  修改面板源码后请运行 node scripts/check-dashboard-source.js --write 并同步两个仓库。");
  process.exit(1);
}
console.log(`[source-hash] 面板源码校验通过：${actual.hash}（${actual.files} 个文件）`);
