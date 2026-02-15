// evolution-engine/src/evaluate.ts
// 候选项评估引擎 — 对 scout 输出打分排序

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";
import type { Candidate, Evaluation, ScoutResult } from "./types.js";
import { checkTextCompat, detectRuntime } from "./runtime-detect.js";

const DATA_DIR = "/Volumes/data/openclaw/evolution-engine/data";
const CAPABILITIES_PATH = "/Volumes/data/openclaw/evolution-engine/capabilities.json";

// --- 动态能力基线 ---
interface Capabilities {
  cliTools?: { installed?: string[]; missing?: string[] };
  pythonLibs?: { ai?: string[]; data?: string[]; missing?: string[] };
  skills?: { builtin?: string[]; custom?: string[]; global?: string[] };
  capabilities?: Record<string, string[]>;
  gaps?: { area: string; description: string; priority: string }[];
}

let _caps: Capabilities | null = null;
function loadCapabilities(): Capabilities {
  if (_caps) return _caps;
  if (!existsSync(CAPABILITIES_PATH)) return {};
  try {
    _caps = JSON.parse(readFileSync(CAPABILITIES_PATH, "utf-8"));
    return _caps!;
  } catch { return {}; }
}

/** 已有工具/库名称集合 (小写) */
function getExistingNames(): Set<string> {
  const caps = loadCapabilities();
  const names = new Set<string>();
  for (const t of caps.cliTools?.installed ?? []) names.add(t.toLowerCase());
  for (const libs of [caps.pythonLibs?.ai, caps.pythonLibs?.data]) {
    for (const l of libs ?? []) names.add(l.toLowerCase());
  }
  for (const skills of [caps.skills?.builtin, caps.skills?.custom, caps.skills?.global]) {
    for (const s of skills ?? []) names.add(s.toLowerCase());
  }
  return names;
}

/** 已知能力缺口关键词 */
function getGapKeywords(): string[] {
  const caps = loadCapabilities();
  const kws: string[] = [];
  for (const g of caps.gaps ?? []) {
    kws.push(g.area.toLowerCase());
    // 从描述中提取关键词
    for (const w of g.description.split(/[\s,，()（）]+/)) {
      if (w.length > 2) kws.push(w.toLowerCase());
    }
  }
  for (const m of caps.cliTools?.missing ?? []) kws.push(m.toLowerCase());
  for (const m of caps.pythonLibs?.missing ?? []) kws.push(m.toLowerCase());
  return kws;
}

// 天一现有能力关键词 — 匹配度越高，互补性评分越高
const CAPABILITY_KEYWORDS = [
  "mcp", "agent", "cli", "rag", "embedding", "tts", "stt", "whisper",
  "search", "automation", "pipeline", "self-hosted", "local", "terminal",
  "coding", "pdf", "email", "calendar", "monitor", "backup", "proxy",
  "api", "gateway", "webhook", "scraper", "crawler",
];

// 高价值信号
const HIGH_VALUE = [
  "mcp server", "mcp tool", "agent framework", "function calling",
  "local inference", "edge model", "small model", "cli tool",
  "self-hosted alternative", "open source replacement",
];

// 风险信号
const RISK_SIGNALS = [
  "requires gpu", "cuda", "nvidia", "a100", "h100",
  "cloud only", "saas", "subscription", "paid",
  "root access", "sudo", "kernel",
];

// 兼容性检测已迁移到 runtime-detect.ts（真实运行时探测）

function computeRelevance(c: Candidate): number {
  const text = `${c.title} ${c.description} ${(c.topics || []).join(" ")}`.toLowerCase();
  const existing = getExistingNames();
  const gapKws = getGapKeywords();
  let score = 0;

  // 重复检测: 如果已有同名工具，大幅降分
  const nameTokens = c.title.toLowerCase().split(/[\s\-_/]+/);
  const isDuplicate = nameTokens.some((t) => t.length > 2 && existing.has(t));
  if (isDuplicate) return 1; // 已有类似能力，低互补

  // 缺口匹配: 填补已知短板加大分
  for (const gk of gapKws) {
    if (text.includes(gk)) score += 3;
  }

  // 需求驱动加分: 来自 needs.json 定向搜索的候选项
  if ((c.topics || []).some(t => t.startsWith("need:"))) score += 4;

  // 基础关键词匹配
  for (const kw of CAPABILITY_KEYWORDS) {
    if (text.includes(kw)) score += 1;
  }

  // 高价值加分
  for (const hv of HIGH_VALUE) {
    if (text.includes(hv)) score += 2;
  }

  // stars 加分
  if (c.stars) {
    if (c.stars > 1000) score += 3;
    else if (c.stars > 100) score += 2;
    else if (c.stars > 20) score += 1;
  }

  return Math.min(10, score);
}

function computeDifficulty(c: Candidate): number {
  const text = `${c.title} ${c.description}`.toLowerCase();

  // 简单: npm/pip 一键安装
  if (text.includes("npm install") || text.includes("pip install") || text.includes("brew install")) return 2;
  if (text.includes("cli") || text.includes("command line")) return 3;
  if (text.includes("docker")) return 5;
  if (text.includes("kubernetes") || text.includes("k8s")) return 8;
  if (text.includes("compile") || text.includes("build from source")) return 6;

  return 5; // 默认中等
}

function computeResourceCost(c: Candidate): number {
  const text = `${c.title} ${c.description}`.toLowerCase();

  if (text.includes("lightweight") || text.includes("tiny") || text.includes("small")) return 2;
  if (text.includes("gpu") || text.includes("cuda") || text.includes("vram")) return 9;
  if (text.includes("large model") || text.includes("70b") || text.includes("405b")) return 10;

  return 4; // 默认中低
}

function computeSecurityRisk(c: Candidate): number {
  const text = `${c.title} ${c.description}`.toLowerCase();
  let risk = 2; // 基线

  for (const sig of RISK_SIGNALS) {
    if (text.includes(sig)) risk += 1;
  }

  if (c.source === "reddit") risk += 1; // Reddit 来源信任度稍低
  if (c.source === "clawhub") risk -= 1; // ClawHub 有基本审核
  if ((c.topics || []).some(t => ["openai", "claude", "openclaw"].includes(t))) risk -= 1;
  if (c.stars && c.stars > 500) risk -= 1; // 高星项目风险较低

  return Math.max(0, Math.min(10, risk));
}

function computeCompatibility(c: Candidate): number {
  const text = `${c.title} ${c.description} ${(c.topics || []).join(" ")}`.toLowerCase();

  // 使用真实运行时探测做基础评分
  const rtCheck = checkTextCompat(text);
  let score = rtCheck.score;

  // 来源加分: 技能市场的东西天然更兼容 agent 环境
  if (c.source === "clawhub") score += 2;
  if (c.source === "openai-skills" || c.source === "claude-skills") score += 1;

  // 语言加分: 基于实际检测到的运行时
  const env = detectRuntime();
  const lang = (c.language || "").toLowerCase();
  if (["typescript", "javascript"].includes(lang) && env.node) score += 1;
  if (lang === "python" && env.python) score += 1;
  if (lang === "rust" && env.rust) score += 1;
  if (lang === "go" && env.go) score += 1;
  if (["java", "c#", "php", "ruby"].includes(lang)) score -= 2;

  return Math.max(0, Math.min(10, score));
}

function determineTier(eval_: Omit<Evaluation, "tier" | "totalScore" | "reason">): Evaluation["tier"] {
  if (eval_.securityRisk >= 7) return "manual";
  if (eval_.compatibility <= 3) return "manual"; // 环境严重不兼容
  if (eval_.deployDifficulty >= 7 || eval_.resourceCost >= 7) return "confirm";
  if (eval_.compatibility <= 5) return "confirm"; // 兼容性存疑
  if (eval_.relevance >= 6 && eval_.deployDifficulty <= 4 && eval_.securityRisk <= 3 && eval_.compatibility >= 6) return "auto";
  return "confirm";
}

function evaluate(c: Candidate): Evaluation {
  const relevance = computeRelevance(c);
  const deployDifficulty = computeDifficulty(c);
  const resourceCost = computeResourceCost(c);
  const securityRisk = computeSecurityRisk(c);
  const compatibility = computeCompatibility(c);

  // 加权总分: 高互补 + 低难度 + 低资源 + 低风险 + 高兼容 = 高分
  const totalScore =
    relevance * 0.30 +
    (10 - deployDifficulty) * 0.20 +
    (10 - resourceCost) * 0.10 +
    (10 - securityRisk) * 0.15 +
    compatibility * 0.25;

  const partial = { relevance, deployDifficulty, resourceCost, securityRisk, compatibility };
  const tier = determineTier(partial);

  const tierLabel = { auto: "可自动集成", confirm: "需确认", manual: "需人工审批" }[tier];
  const reason = `互补${relevance}/10, 难度${deployDifficulty}/10, 资源${resourceCost}/10, 风险${securityRisk}/10, 兼容${compatibility}/10 → ${tierLabel}`;

  return { relevance, deployDifficulty, resourceCost, securityRisk, compatibility, totalScore, reason, tier };
}

async function main() {
  const dateStr = new Date().toISOString().slice(0, 10);
  const scoutFile = join(DATA_DIR, `scout-${dateStr}.json`);

  if (!existsSync(scoutFile)) {
    console.error(`❌ 未找到今日 scout 数据: ${scoutFile}`);
    console.error("  请先运行: pnpm scout");
    process.exit(1);
  }

  const scoutData = JSON.parse(readFileSync(scoutFile, "utf-8")) as ScoutResult;
  console.log(`🧪 评估 ${scoutData.candidates.length} 个候选项...`);
  console.log("");

  const evaluated = scoutData.candidates.map((c) => ({
    ...c,
    evaluation: evaluate(c),
  }));

  // 按总分排序
  evaluated.sort((a, b) => b.evaluation.totalScore - a.evaluation.totalScore);

  // 输出
  const outFile = join(DATA_DIR, `evaluated-${dateStr}.json`);
  writeFileSync(outFile, JSON.stringify(evaluated, null, 2));

  // Markdown 报告
  const md = generateReport(evaluated, dateStr);
  const mdFile = join(DATA_DIR, `evaluated-${dateStr}.md`);
  writeFileSync(mdFile, md);

  // 统计
  const auto = evaluated.filter((c) => c.evaluation.tier === "auto");
  const confirm = evaluated.filter((c) => c.evaluation.tier === "confirm");
  const manual = evaluated.filter((c) => c.evaluation.tier === "manual");

  console.log(`✅ 评估完成:`);
  console.log(`  🟢 可自动集成: ${auto.length}`);
  console.log(`  🟡 需确认: ${confirm.length}`);
  console.log(`  🔴 需人工审批: ${manual.length}`);
  console.log(`  输出: ${outFile}`);
}

function generateReport(candidates: (Candidate & { evaluation: Evaluation })[], date: string): string {
  const lines = [
    `# 🧪 进化评估报告 — ${date}`,
    "",
    `评估数量: ${candidates.length}`,
    "",
  ];

  const tiers = [
    { key: "auto" as const, label: "🟢 可自动集成", items: candidates.filter((c) => c.evaluation.tier === "auto") },
    { key: "confirm" as const, label: "🟡 需确认", items: candidates.filter((c) => c.evaluation.tier === "confirm") },
    { key: "manual" as const, label: "🔴 需人工审批", items: candidates.filter((c) => c.evaluation.tier === "manual") },
  ];

  for (const { label, items } of tiers) {
    if (items.length === 0) continue;
    lines.push(`## ${label} (${items.length})`, "");
    for (const c of items) {
      const e = c.evaluation;
      lines.push(`### ${c.title} (${e.totalScore.toFixed(1)}分)`);
      lines.push(`- 来源: ${c.source} | ${c.url}`);
      lines.push(`- 评估: ${e.reason}`);
      if (c.description) lines.push(`- 描述: ${c.description.slice(0, 200)}`);
      lines.push("");
    }
  }

  lines.push("---", `*Generated by 天一 Evolution Engine v0.1*`);
  return lines.join("\n");
}

main().catch((e) => {
  console.error("❌ Evaluate 失败:", e);
  process.exit(1);
});
