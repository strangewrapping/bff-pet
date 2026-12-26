/**
 * 仓库规范与防泄露机械化自检门禁脚本（零外部依赖，Node.js >= 20 ESM）
 * 职责：校验分级文档体积与元数据、死链、冻结文件 SHA-256、补丁台账双向一致、命名、敏感凭据/邮箱/绝对路径及 Git 隐私提交邮箱。
 * 用法：node tests/smoke/check_repo_rules.mjs
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = process.cwd();
const MAX_OPEN_PATCHES = 3;

const TIER_LIMITS = {
  L0: { maxLines: 90, maxBytes: 3584 },
  L1: { maxLines: 180, maxBytes: 7168 },
  L2: { maxLines: 220, maxBytes: 9216 },
  L3: { maxLines: 150, maxBytes: 6144 }
};

const IGNORED_DIRS = new Set([".git", "node_modules", "__pycache__", "runtime", "legacy"]);
const IGNORED_LOCAL_FILE_RE = /(^AGENTS\.local\.md$|\.local\.|^\.env(\.|$))/i;
const FORBIDDEN_FILENAME_RE = /(^|[._-])(final\d*|temp|tmp|copy\d*|test123|new\d*)(\.[^.]+)?$/i;

const SECRET_PATTERNS = [
  { name: "OpenAI-like key", regex: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: "GitHub token", regex: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { name: "Google API key", regex: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
  { name: "AWS Access Key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Private Key PEM", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "Bearer token", regex: /\bBearer\s+[A-Za-z0-9._-]{20,}\b/ }
];

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const ALLOWED_EMAIL_DOMAINS = ["@users.noreply.github.com", "@example.com"];
const WIN_ABS_PATH_RE = /[A-Za-z]:\\[^\s"'`<>|]+/;

const TEXT_EXTENSIONS = new Set([
  ".md", ".js", ".mjs", ".cjs", ".ts", ".json", ".py", ".css", ".html", ".ps1", ".yml", ".yaml"
]);

/** 递归收集受检文件（跳过忽略目录与本地不入库文件）。 */
function walkFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        results.push(...walkFiles(path.join(dir, entry.name)));
      }
      continue;
    }
    if (IGNORED_LOCAL_FILE_RE.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    results.push(path.relative(REPO_ROOT, full).replace(/\\/g, "/"));
  }
  return results;
}

/** 解析 Markdown 顶部 YAML-like Frontmatter。 */
function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return null;
  const meta = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const idx = rawLine.indexOf(":");
    if (idx === -1) continue;
    const key = rawLine.slice(0, idx).trim();
    const val = rawLine.slice(idx + 1).trim();
    if (key) meta[key] = val;
  }
  return meta;
}

/** 计算文件 SHA-256 十六进制摘要。 */
function sha256File(relPath) {
  const buf = fs.readFileSync(path.join(REPO_ROOT, relPath));
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function expectedTier(relPath) {
  if (relPath === "AGENTS.md") return "L0";
  if (relPath.startsWith("docs/specs/") && relPath.endsWith(".md")) return "L1";
  if (relPath.startsWith("docs/tasks/") && relPath.endsWith(".md")) return "L2";
  if (relPath.startsWith("docs/research/") && relPath.endsWith(".md")) return "L3";
  return null;
}

/** 1) 校验分级文档体积与强制头部元数据。 */
function checkManagedDocs(allFiles, errors, metrics) {
  const requiredFields = ["tier", "status", "max_lines", "last_verified"];
  for (const relPath of allFiles) {
    const tier = expectedTier(relPath);
    if (!tier) continue;
    const buf = fs.readFileSync(path.join(REPO_ROOT, relPath));
    const text = buf.toString("utf8");
    const lines = text.split(/\r?\n/).length;
    const bytes = buf.length;
    const limit = TIER_LIMITS[tier];
    const meta = parseFrontmatter(text);

    metrics.docs.push({ relPath, tier, lines, maxLines: limit.maxLines, bytes, maxBytes: limit.maxBytes });
    if (!meta) {
      errors.push(`[DOC-META] ${relPath}: 缺少顶部元数据块 (---)`);
      continue;
    }
    for (const field of requiredFields) {
      if (!meta[field]) errors.push(`[DOC-META] ${relPath}: 缺少必填字段 '${field}'`);
    }
    if (meta.tier && meta.tier !== tier) {
      errors.push(`[DOC-TIER] ${relPath}: 声明 tier=${meta.tier}，预期 ${tier}`);
    }
    if (lines > limit.maxLines) {
      errors.push(`[DOC-SIZE] ${relPath}: 行数 ${lines} 超出 ${tier} 上限 ${limit.maxLines}`);
    }
    if (bytes > limit.maxBytes) {
      errors.push(`[DOC-SIZE] ${relPath}: 字节 ${bytes} 超出 ${tier} 上限 ${limit.maxBytes}`);
    }
  }
}

/** 2) 检查 AGENTS.md 路由表路径死链。 */
function checkAgentLinks(errors, metrics) {
  const agentPath = path.join(REPO_ROOT, "AGENTS.md");
  if (!fs.existsSync(agentPath)) {
    errors.push("[LINK] 缺少根目录 AGENTS.md");
    return;
  }
  const text = fs.readFileSync(agentPath, "utf8");
  const routeRe = /`((?:docs|tests|packages|hosts|plugins|data|assets)\/[A-Za-z0-9_./-]+)`/g;
  const checked = new Set();
  for (const match of text.matchAll(routeRe)) {
    const target = match[1];
    if (checked.has(target) || target.includes("xxx") || target === "packages/text-engine/") continue;
    checked.add(target);
    if (!fs.existsSync(path.join(REPO_ROOT, target))) {
      errors.push(`[DEAD-LINK] AGENTS.md 引用路径不存在: ${target}`);
    }
  }
  metrics.checkedLinks = checked.size;
}

/** 3) 校验 FROZEN_REGISTRY.md 中所有 FROZEN 文件的 SHA-256。 */
function checkFrozenRegistry(errors, metrics) {
  const regPath = path.join(REPO_ROOT, "docs/specs/FROZEN_REGISTRY.md");
  if (!fs.existsSync(regPath)) {
    errors.push("[FROZEN] 缺少 docs/specs/FROZEN_REGISTRY.md");
    return;
  }
  const text = fs.readFileSync(regPath, "utf8");
  const rowRe = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*([^|]+)\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|/gm;
  for (const match of text.matchAll(rowRe)) {
    const [, moduleId, relPath, , status, expectedHash] = match;
    metrics.frozenEntries += 1;
    if (status !== "FROZEN" && status !== "RE_FROZEN") continue;
    metrics.frozenLocked += 1;
    if (!fs.existsSync(path.join(REPO_ROOT, relPath))) {
      errors.push(`[FROZEN] ${moduleId} (${relPath}): 冻结文件缺失`);
      continue;
    }
    const actualHash = sha256File(relPath);
    if (!actualHash.startsWith(expectedHash.toLowerCase()) || expectedHash.length < 16) {
      errors.push(`[FROZEN] ${moduleId} (${relPath}): SHA-256 不匹配 (记录=${expectedHash}, 实测=${actualHash.slice(0, 16)}...)`);
    }
  }
}

/** 4) 双向核验 [TEMP-PATCH][PATCH-xxx] 与 PATCH_LEDGER.md。 */
function checkPatchLedger(allFiles, errors, metrics) {
  const ledgerPath = path.join(REPO_ROOT, "docs/tasks/PATCH_LEDGER.md");
  if (!fs.existsSync(ledgerPath)) {
    errors.push("[PATCH] 缺少 docs/tasks/PATCH_LEDGER.md");
    return;
  }
  const ledgerText = fs.readFileSync(ledgerPath, "utf8");
  const openInLedger = new Set();
  for (const match of ledgerText.matchAll(/^\|\s*`?(PATCH-\d+)`?\s*\|.*\|\s*`(OPEN|CLOSED)`\s*\|/gm)) {
    if (match[2] === "OPEN") openInLedger.add(match[1]);
  }
  metrics.openPatches = openInLedger.size;
  if (openInLedger.size > MAX_OPEN_PATCHES) {
    errors.push(`[PATCH-LIMIT] OPEN 补丁数 ${openInLedger.size} 超过硬上限 ${MAX_OPEN_PATCHES}`);
  }

  const foundInCode = new Set();
  for (const relPath of allFiles) {
    if (relPath.startsWith("docs/") || relPath === "tests/smoke/check_repo_rules.mjs") continue;
    if (!TEXT_EXTENSIONS.has(path.extname(relPath).toLowerCase())) continue;
    const text = fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
    let countInFile = 0;
    for (const m of text.matchAll(/\[TEMP-PATCH\]\[(PATCH-\d+)\]/g)) {
      countInFile += 1;
      foundInCode.add(m[1]);
      if (!openInLedger.has(m[1])) errors.push(`[PATCH-UNTRACKED] ${relPath} 出现未入台账的 ${m[1]}`);
    }
    if (countInFile > 1) errors.push(`[PATCH-STACK] ${relPath} 含 ${countInFile} 处临时补丁，违反禁叠补丁铁律`);
  }
  for (const pid of openInLedger) {
    if (!foundInCode.has(pid)) errors.push(`[PATCH-ORPHAN] 台账中 ${pid} 为 OPEN，源码未见对应标记`);
  }
}

/** 5) 检查禁命名、密钥泄露、个人邮箱与本机绝对路径泄露。 */
function checkNamingAndPrivacy(allFiles, errors, metrics) {
  for (const relPath of allFiles) {
    if (FORBIDDEN_FILENAME_RE.test(path.basename(relPath))) {
      errors.push(`[NAMING] 禁止的临时文件名: ${relPath}`);
    }
    if (!TEXT_EXTENSIONS.has(path.extname(relPath).toLowerCase())) continue;
    if (relPath === "tests/smoke/check_repo_rules.mjs") continue;

    const text = fs.readFileSync(path.join(REPO_ROOT, relPath), "utf8");
    metrics.scannedTextFiles += 1;
    for (const rule of SECRET_PATTERNS) {
      if (rule.regex.test(text)) errors.push(`[SECRET] ${relPath} 命中敏感凭据规则: ${rule.name}`);
    }
    for (const match of text.matchAll(EMAIL_RE)) {
      const addr = match[0].toLowerCase();
      if (!ALLOWED_EMAIL_DOMAINS.some((d) => addr.endsWith(d))) {
        errors.push(`[PRIVACY-EMAIL] ${relPath} 含非匿名邮箱: ${addr}`);
      }
    }
    if (WIN_ABS_PATH_RE.test(text)) {
      errors.push(`[PRIVACY-PATH] ${relPath} 含本机 Windows 绝对路径（应脱敏为 <REPO_ROOT>）`);
    }
  }
}

/** 6) 若当前已初始化 Git，强制校验仓库级提交邮箱为 GitHub noreply 隐私地址。 */
function checkGitPrivacy(errors, metrics) {
  if (!fs.existsSync(path.join(REPO_ROOT, ".git"))) {
    metrics.gitPrivacy = "N/A (no .git)";
    return;
  }
  try {
    const email = execFileSync("git", ["config", "--get", "user.email"], {
      cwd: REPO_ROOT,
      encoding: "utf8"
    }).trim();
    if (!email.toLowerCase().endsWith("@users.noreply.github.com")) {
      errors.push(`[GIT-PRIVACY] 当前生效的 git user.email (${email || "EMPTY"}) 非 GitHub noreply 隐私邮箱`);
      metrics.gitPrivacy = "FAIL";
    } else {
      metrics.gitPrivacy = "OK (noreply)";
    }
  } catch (err) {
    errors.push(`[GIT-PRIVACY] 无法读取 git user.email: ${err.message}`);
    metrics.gitPrivacy = "ERROR";
  }
}

function main() {
  const startMs = performance.now();
  const allFiles = walkFiles(REPO_ROOT);
  const errors = [];
  const metrics = {
    docs: [],
    checkedLinks: 0,
    frozenEntries: 0,
    frozenLocked: 0,
    openPatches: 0,
    scannedTextFiles: 0,
    gitPrivacy: "N/A"
  };

  checkManagedDocs(allFiles, errors, metrics);
  checkAgentLinks(errors, metrics);
  checkFrozenRegistry(errors, metrics);
  checkPatchLedger(allFiles, errors, metrics);
  checkNamingAndPrivacy(allFiles, errors, metrics);
  checkGitPrivacy(errors, metrics);

  const durationMs = (performance.now() - startMs).toFixed(1);
  console.log("=== BFF-Pet Repo Rules & Privacy Gate Report ===");
  console.log(`Runtime: Node ${process.version} | Duration: ${durationMs} ms | Git Privacy: ${metrics.gitPrivacy}`);
  console.log(`Managed Docs (${metrics.docs.length}):`);
  for (const d of metrics.docs) {
    console.log(`  [${d.tier}] ${d.relPath} -> ${d.lines}/${d.maxLines} lines, ${d.bytes}/${d.maxBytes} bytes`);
  }
  console.log(
    `Links: ${metrics.checkedLinks} | Frozen: ${metrics.frozenEntries} (Locked: ${metrics.frozenLocked}) | Open Patches: ${metrics.openPatches}/${MAX_OPEN_PATCHES} | Privacy-Scanned Files: ${metrics.scannedTextFiles}`
  );

  if (errors.length > 0) {
    console.error(`\nFAILED (${errors.length} issue(s)):`);
    for (const err of errors) console.error(`  - ${err}`);
    process.exit(1);
  }
  console.log("\nPASSED (0 issues, ExitCode=0)");
}

main();
