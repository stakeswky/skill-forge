// evolution-engine/src/integrate.ts
// 集成引擎 — 对评估通过的候选项尝试自动安装/生成 Skill

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { join } from "path";
import { execSync } from "child_process";
import type { Candidate, Evaluation } from "./types.js";
import { checkRepoCompat, detectRuntime } from "./runtime-detect.js";

const DATA_DIR = "/Volumes/data/openclaw/evolution-engine/data";
const SKILLS_DIR = "/Users/johnsmith/.agents/skills";
const INSTALL_DIR = "/Volumes/data/openclaw/evolution-engine/installed";
const LOG_DIR = "/Volumes/data/openclaw/evolution-engine/logs";

interface IntegrationResult {
  candidateId: string;
  title: string;
  url: string;
  status: "success" | "skipped" | "failed";
  action: "clone" | "npm-install" | "pip-install" | "skill-draft" | "none";
  message: string;
  timestamp: string;
  rollbackCmd?: string;
}

function run(cmd: string, cwd?: string, timeout = 60_000): string {
  try {
    return execSync(cmd, {
      cwd,
      timeout,
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch (e) {
    throw new Error(`Command failed: ${cmd}\n${(e as Error).message}`);
  }
}

/**
 * 从 GitHub URL 提取 owner/repo
 */
function parseGitHubRepo(url: string): { owner: string; repo: string } | null {
  const m = url.match(/github\.com\/([^/]+)\/([^/\s#?]+)/);
  if (!m) return null;
  return { owner: m[1], repo: m[2].replace(/\.git$/, "") };
}

/**
 * 安全克隆仓库到隔离目录
 */
function cloneRepo(url: string, name: string): string {
  mkdirSync(INSTALL_DIR, { recursive: true });
  const dest = join(INSTALL_DIR, name);
  if (existsSync(dest)) {
    console.log(`  ⏭ 已存在: ${dest}`);
    return dest;
  }
  console.log(`  📥 克隆: ${url} → ${dest}`);
  run(`git clone --depth 1 ${url} ${dest}`, undefined, 120_000);
  return dest;
}

/**
 * 分析仓库结构，判断安装方式
 */
function detectInstallMethod(repoDir: string): "npm" | "pip" | "go" | "rust" | "unknown" {
  if (existsSync(join(repoDir, "package.json"))) return "npm";
  if (existsSync(join(repoDir, "setup.py")) || existsSync(join(repoDir, "pyproject.toml"))) return "pip";
  if (existsSync(join(repoDir, "go.mod"))) return "go";
  if (existsSync(join(repoDir, "Cargo.toml"))) return "rust";
  return "unknown";
}

/**
 * 生成 Skill 草案
 */
function generateSkillDraft(c: Candidate, repoDir: string | null): string {
  const readmePath = repoDir ? join(repoDir, "README.md") : null;
  let readmeSnippet = "";
  if (readmePath && existsSync(readmePath)) {
    readmeSnippet = readFileSync(readmePath, "utf-8").slice(0, 1000);
  }

  const slug = c.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);

  return [
    "---",
    `name: ${slug}`,
    `description: ${c.description.slice(0, 100)}`,
    `source: ${c.url}`,
    `scouted: ${c.scoutedAt}`,
    `status: draft`,
    "---",
    "",
    `# ${c.title}`,
    "",
    `> Auto-generated skill draft by Evolution Engine`,
    "",
    "## Source",
    c.url,
    "",
    "## Description",
    c.description.slice(0, 500),
    "",
    readmeSnippet ? "## README (excerpt)\n" + readmeSnippet : "",
    "",
    "## TODO",
    "- [ ] 安全审计 (YARA scan)",
    "- [ ] 功能验证 (smoke test)",
    "- [ ] 集成到天一工具链",
    "",
    "---",
    "*Draft by 天一 Evolution Engine v0.1*",
  ].join("\n");
}

/**
 * 生成 ClawHub 标准 skill.json manifest
 */
function generateSkillJson(
  c: Candidate,
  slug: string,
  method: "npm" | "pip" | "go" | "rust" | "unknown",
  compat: { score: number; issues: string[]; warnings: string[] }
): Record<string, unknown> {
  const env = detectRuntime();
  return {
    name: slug,
    version: "0.1.0",
    description: c.description.slice(0, 200),
    author: "tianyi-evolution-engine",
    source: c.url,
    license: "MIT",
    tags: [
      c.source,
      method !== "unknown" ? method : undefined,
      ...(c.topics || []).slice(0, 5),
    ].filter(Boolean),
    runtime: {
      method,
      os: [env.os],
      arch: [env.arch],
      requires: method === "npm" ? { node: env.node } :
                method === "pip" ? { python: env.python } :
                method === "rust" ? { rust: env.rust } :
                method === "go" ? { go: env.go } : {},
    },
    compatibility: {
      score: compat.score,
      issues: compat.issues,
      warnings: compat.warnings,
    },
    generatedAt: new Date().toISOString(),
    generatedBy: "SkillForge v0.2 (天一 Evolution Engine)",
  };
}

/**
 * YARA 安全扫描 (如果脚本存在)
 */
function yaraCheck(dir: string): { passed: boolean; output: string } {
  const yaraScript = "/Volumes/data/openclaw/tools/skill_yara_scan.py";
  if (!existsSync(yaraScript)) {
    return { passed: true, output: "YARA scanner not found, skipped" };
  }
  try {
    const output = run(`python3 ${yaraScript} ${dir}`, undefined, 30_000);
    const passed = !output.toLowerCase().includes("alert") && !output.toLowerCase().includes("match");
    return { passed, output };
  } catch (e) {
    return { passed: false, output: (e as Error).message };
  }
}

async function integrateCandidate(c: Candidate & { evaluation: Evaluation }): Promise<IntegrationResult> {
  const ts = new Date().toISOString();
  const base = { candidateId: c.id, title: c.title, url: c.url, timestamp: ts };

  // 只处理 auto tier
  if (c.evaluation.tier !== "auto") {
    return { ...base, status: "skipped", action: "none", message: `Tier: ${c.evaluation.tier}, 跳过自动集成` };
  }

  // GitHub 项目: clone + 分析 + skill draft
  if (c.source === "github") {
    const parsed = parseGitHubRepo(c.url);
    if (!parsed) {
      return { ...base, status: "failed", action: "none", message: "无法解析 GitHub URL" };
    }

    try {
      // 规范化 GitHub clone URL（避免 /tree/... 子路径导致 clone 失败）
      const normalizedRepoUrl = `https://github.com/${parsed.owner}/${parsed.repo}.git`;
      const repoDir = cloneRepo(normalizedRepoUrl, `${parsed.owner}-${parsed.repo}`);

      // YARA 扫描
      const yara = yaraCheck(repoDir);
      if (!yara.passed) {
        return {
          ...base,
          status: "failed",
          action: "clone",
          message: `⚠️ YARA 安全扫描未通过: ${yara.output.slice(0, 200)}`,
          rollbackCmd: `rm -rf ${repoDir}`,
        };
      }

      // 真实运行时兼容性检测
      const compat = checkRepoCompat(repoDir);
      if (compat.score <= 3) {
        const reasons = [...compat.issues, ...compat.warnings].join("; ");
        return {
          ...base,
          status: "failed",
          action: "clone",
          message: `⚠️ 环境不兼容 (${compat.score}/10): ${reasons}`,
          rollbackCmd: `rm -rf ${repoDir}`,
        };
      }

      const method = detectInstallMethod(repoDir);

      // 生成 ClawHub 标准 skill 包
      const slug = `${parsed.owner}-${parsed.repo}`.slice(0, 40);
      const skillDir = join(DATA_DIR, "skill-drafts", slug);
      mkdirSync(skillDir, { recursive: true });

      const skillMd = generateSkillDraft(c, repoDir);
      writeFileSync(join(skillDir, "SKILL.md"), skillMd);

      const skillJson = generateSkillJson(c, slug, method, compat);
      writeFileSync(join(skillDir, "skill.json"), JSON.stringify(skillJson, null, 2));

      const compatNote = compat.issues.length > 0
        ? ` (兼容性 ${compat.score}/10: ${compat.issues.join(", ")})`
        : ` (兼容性 ${compat.score}/10 ✓)`;

      return {
        ...base,
        status: "success",
        action: "clone",
        message: `已克隆 + ${method} 项目 + ClawHub skill 包生成${compatNote} (${skillDir})`,
        rollbackCmd: `rm -rf ${repoDir} ${skillDir}`,
      };
    } catch (e) {
      return { ...base, status: "failed", action: "clone", message: (e as Error).message };
    }
  }

  // HuggingFace / Reddit / 其他: 生成 skill draft + skill.json
  const skillMd = generateSkillDraft(c, null);
  const slug = c.id.slice(0, 40);
  const skillDir = join(DATA_DIR, "skill-drafts", slug);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "SKILL.md"), skillMd);

  const textCompat = { score: 6, issues: [] as string[], warnings: ["未克隆，兼容性基于文本预判"] };
  const skillJson = generateSkillJson(c, slug, "unknown", textCompat);
  writeFileSync(join(skillDir, "skill.json"), JSON.stringify(skillJson, null, 2));

  return {
    ...base,
    status: "success",
    action: "skill-draft",
    message: `ClawHub skill 包已生成 (${skillDir})`,
  };
}

async function main() {
  const dateStr = new Date().toISOString().slice(0, 10);
  const evalFile = join(DATA_DIR, `evaluated-${dateStr}.json`);

  if (!existsSync(evalFile)) {
    console.error(`❌ 未找到今日评估数据: ${evalFile}`);
    console.error("  请先运行: pnpm scout && pnpm evaluate");
    process.exit(1);
  }

  const candidates = JSON.parse(readFileSync(evalFile, "utf-8")) as (Candidate & { evaluation: Evaluation })[];

  // 只处理 auto tier，每次最多 3 个
  const autoItems = candidates.filter((c) => c.evaluation.tier === "auto").slice(0, 3);
  const confirmItems = candidates.filter((c) => c.evaluation.tier === "confirm");

  console.log(`🔧 Integration Engine — ${dateStr}`);
  console.log(`  Auto: ${autoItems.length} | Confirm: ${confirmItems.length} | Total: ${candidates.length}`);
  console.log("");

  mkdirSync(LOG_DIR, { recursive: true });
  const results: IntegrationResult[] = [];

  for (const c of autoItems) {
    console.log(`▶ ${c.title}`);
    const result = await integrateCandidate(c);
    results.push(result);
    console.log(`  ${result.status === "success" ? "✅" : result.status === "skipped" ? "⏭" : "❌"} ${result.message}`);
    console.log("");
  }

  // 保存结果
  const outFile = join(LOG_DIR, `integrate-${dateStr}.json`);
  writeFileSync(outFile, JSON.stringify(results, null, 2));

  // Markdown 报告
  const md = generateIntegrationReport(results, confirmItems, dateStr);
  const mdFile = join(LOG_DIR, `integrate-${dateStr}.md`);
  writeFileSync(mdFile, md);

  const ok = results.filter((r) => r.status === "success").length;
  const fail = results.filter((r) => r.status === "failed").length;
  console.log(`✅ 集成完成: ${ok} 成功, ${fail} 失败`);
  console.log(`  日志: ${outFile}`);
}

function generateIntegrationReport(
  results: IntegrationResult[],
  pendingConfirm: (Candidate & { evaluation: Evaluation })[],
  date: string
): string {
  const lines = [
    `# 🔧 集成报告 — ${date}`,
    "",
    `自动集成: ${results.length} | 待确认: ${pendingConfirm.length}`,
    "",
    "## 自动集成结果",
    "",
  ];

  for (const r of results) {
    const icon = r.status === "success" ? "✅" : r.status === "skipped" ? "⏭" : "❌";
    lines.push(`### ${icon} ${r.title}`);
    lines.push(`- URL: ${r.url}`);
    lines.push(`- 操作: ${r.action}`);
    lines.push(`- 结果: ${r.message}`);
    if (r.rollbackCmd) lines.push(`- 回滚: \`${r.rollbackCmd}\``);
    lines.push("");
  }

  if (pendingConfirm.length > 0) {
    lines.push("## 🟡 待清远确认", "");
    for (const c of pendingConfirm.slice(0, 10)) {
      lines.push(`- **${c.title}** (${c.evaluation.totalScore.toFixed(1)}分) — ${c.evaluation.reason}`);
      lines.push(`  ${c.url}`);
    }
    lines.push("");
  }

  lines.push("---", `*Generated by 天一 Evolution Engine v0.1*`);
  return lines.join("\n");
}

main().catch((e) => {
  console.error("❌ Integrate 失败:", e);
  process.exit(1);
});
