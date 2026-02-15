// evolution-engine/src/scout.ts
// 主情报采集入口 — 汇总三源数据，输出候选列表

import { writeFileSync, mkdirSync, existsSync, readFileSync } from "fs";
import { join } from "path";
import { DEFAULT_CONFIG, type Candidate, type ScoutResult } from "./types.js";
import { trendingAgentRepos } from "./sources/github-api.js";
import { trendingHFItems } from "./sources/huggingface-api.js";
import { scoutRedditAPI } from "./sources/reddit-rss.js";
import { scoutGitHub, scoutHuggingFace, scoutReddit } from "./sources/searxng.js";
import { scoutProductHunt } from "./sources/producthunt.js";
import { scoutAwesomeLists } from "./sources/awesome-lists.js";
import { scoutXTrends } from "./sources/x-trends.js";
import { scoutClawHub } from "./sources/clawhub.js";
import { scoutOpenAISkills } from "./sources/openai-skills.js";
import { scoutClaudeSkills } from "./sources/claude-skills.js";

const OUTPUT_DIR = "/Volumes/data/openclaw/evolution-engine/data";
const HISTORY_FILE = join(OUTPUT_DIR, "scout-history.json");
const NEEDS_FILE = join(OUTPUT_DIR, "needs.json");
const DEDUP_WINDOW_DAYS = 7;

interface HistoryEntry {
  url: string;
  addedAt: number; // epoch ms
}

interface Need {
  area: string;
  description: string;
  keywords: string[];
  priority: string;
}

function loadNeeds(): Need[] {
  if (!existsSync(NEEDS_FILE)) return [];
  try {
    const data = JSON.parse(readFileSync(NEEDS_FILE, "utf-8"));
    return data.needs || [];
  } catch { return []; }
}

function loadHistory(): Map<string, number> {
  if (!existsSync(HISTORY_FILE)) return new Map();
  try {
    const raw = JSON.parse(readFileSync(HISTORY_FILE, "utf-8"));
    // 兼容旧格式 (string[])
    if (Array.isArray(raw) && typeof raw[0] === "string") {
      const m = new Map<string, number>();
      for (const url of raw) m.set(url, Date.now());
      return m;
    }
    const entries = raw as HistoryEntry[];
    const cutoff = Date.now() - DEDUP_WINDOW_DAYS * 86400_000;
    const m = new Map<string, number>();
    for (const e of entries) {
      if (e.addedAt >= cutoff) m.set(e.url, e.addedAt);
    }
    return m;
  } catch {
    return new Map();
  }
}

function saveHistory(history: Map<string, number>) {
  const entries: HistoryEntry[] = [];
  const cutoff = Date.now() - DEDUP_WINDOW_DAYS * 86400_000;
  for (const [url, addedAt] of history) {
    if (addedAt >= cutoff) entries.push({ url, addedAt });
  }
  // 保留最近 1000 条
  entries.sort((a, b) => b.addedAt - a.addedAt);
  writeFileSync(HISTORY_FILE, JSON.stringify(entries.slice(0, 1000), null, 2));
}

function dedup(candidates: Candidate[], history: Map<string, number>): Candidate[] {
  const seen = new Set<string>();
  return candidates.filter((c) => {
    if (history.has(c.url) || seen.has(c.url)) return false;
    seen.add(c.url);
    return true;
  });
}

/** Reddit 过滤: 只保留包含 GitHub/GitLab/HuggingFace 链接的帖子 */
function filterRedditForProjects(candidates: Candidate[]): Candidate[] {
  const projectUrlPattern = /github\.com|gitlab\.com|huggingface\.co/i;
  return candidates.filter((c) =>
    projectUrlPattern.test(c.description) || projectUrlPattern.test(c.url)
  );
}

async function main() {
  const config = DEFAULT_CONFIG;
  const history = loadHistory();

  console.log("🔍 Evolution Engine Scout — 开始情报采集");
  console.log(`  历史去重池: ${history.size} 条 (${DEDUP_WINDOW_DAYS}天滑动窗口)`);
  console.log("");

  // === GitHub ===
  console.log("📦 [1/6] GitHub 采集...");
  let ghCandidates: Candidate[] = [];
  try {
    ghCandidates = await trendingAgentRepos(config.maxPerSource);
    console.log(`  GitHub API: ${ghCandidates.length} 条`);
  } catch (e) {
    console.warn(`  GitHub API 失败，回退 SearXNG:`, (e as Error).message);
    ghCandidates = await scoutGitHub(
      config.searxngUrl,
      config.githubKeywords,
      config.maxPerSource
    );
    console.log(`  SearXNG fallback: ${ghCandidates.length} 条`);
  }

  // === HuggingFace ===
  console.log("🤗 [2/6] HuggingFace 采集...");
  let hfCandidates: Candidate[] = [];
  try {
    hfCandidates = await trendingHFItems(config.maxPerSource);
    console.log(`  HF API: ${hfCandidates.length} 条`);
  } catch (e) {
    console.warn(`  HF API 失败，回退 SearXNG:`, (e as Error).message);
    hfCandidates = await scoutHuggingFace(
      config.searxngUrl,
      config.hfKeywords,
      config.maxPerSource
    );
    console.log(`  SearXNG fallback: ${hfCandidates.length} 条`);
  }

  // === Reddit (过滤纯讨论，只保留含项目链接的帖子) ===
  console.log("💬 [3/6] Reddit 采集 (项目链接过滤)...");
  let rdCandidates: Candidate[] = [];
  try {
    const rdRaw = await scoutReddit(
      config.searxngUrl,
      config.redditSubs,
      config.maxPerSource * 3 // 多采集，过滤后留下的少
    );
    rdCandidates = filterRedditForProjects(rdRaw);
    console.log(`  SearXNG: ${rdRaw.length} 条 → 过滤后 ${rdCandidates.length} 条 (含项目链接)`);
  } catch (e) {
    console.warn(`  SearXNG 失败，尝试 Reddit API:`, (e as Error).message);
    try {
      const rdRaw = await scoutRedditAPI(config.redditSubs, config.maxPerSource * 3);
      rdCandidates = filterRedditForProjects(rdRaw);
      console.log(`  Reddit API fallback: ${rdCandidates.length} 条`);
    } catch (e2) {
      console.warn(`  Reddit 全部失败:`, (e2 as Error).message);
    }
  }

  // === Product Hunt ===
  console.log("🚀 [4/6] Product Hunt 采集...");
  let phCandidates: Candidate[] = [];
  try {
    phCandidates = await scoutProductHunt(config.searxngUrl, config.maxPerSource);
    console.log(`  Product Hunt: ${phCandidates.length} 条`);
  } catch (e) {
    console.warn(`  Product Hunt 失败:`, (e as Error).message);
  }

  // === Awesome Lists ===
  console.log("📋 [5/6] Awesome Lists 采集...");
  let awCandidates: Candidate[] = [];
  try {
    awCandidates = await scoutAwesomeLists(config.maxPerSource);
    console.log(`  Awesome Lists: ${awCandidates.length} 条`);
  } catch (e) {
    console.warn(`  Awesome Lists 失败:`, (e as Error).message);
  }

  // === X/Twitter 趋势 (SearXNG + Grok 分析) ===
  console.log("🐦 [6/9] X/Twitter 趋势采集...");
  let xtCandidates: Candidate[] = [];
  try {
    xtCandidates = await scoutXTrends(config.searxngUrl, config.maxPerSource);
    console.log(`  X Trends: ${xtCandidates.length} 条`);
  } catch (e) {
    console.warn(`  X Trends 失败:`, (e as Error).message);
  }

  // === ClawHub 技能市场 ===
  console.log("🐾 [7/9] ClawHub 技能市场采集...");
  let chCandidates: Candidate[] = [];
  try {
    chCandidates = await scoutClawHub(config.maxPerSource);
    console.log(`  ClawHub: ${chCandidates.length} 条`);
  } catch (e) {
    console.warn(`  ClawHub 失败:`, (e as Error).message);
  }

  // === OpenAI Codex Skills ===
  console.log("🤖 [8/9] OpenAI Codex Skills 采集...");
  let oaiCandidates: Candidate[] = [];
  try {
    oaiCandidates = await scoutOpenAISkills(config.maxPerSource);
    console.log(`  OpenAI Skills: ${oaiCandidates.length} 条`);
  } catch (e) {
    console.warn(`  OpenAI Skills 失败:`, (e as Error).message);
  }

  // === Claude Skills (社区) ===
  console.log("🎭 [9/9] Claude Skills 社区采集...");
  let clCandidates: Candidate[] = [];
  try {
    clCandidates = await scoutClaudeSkills(config.maxPerSource);
    console.log(`  Claude Skills: ${clCandidates.length} 条`);
  } catch (e) {
    console.warn(`  Claude Skills 失败:`, (e as Error).message);
  }

  // === 需求驱动定向搜索 (Needs-Driven Scout) ===
  const needs = loadNeeds();
  let needsCandidates: Candidate[] = [];
  if (needs.length > 0) {
    console.log(`\n🎯 [Bonus] 需求驱动搜索 (${needs.length} 个缺口)...`);
    for (const need of needs) {
      for (const kw of need.keywords.slice(0, 2)) {
        try {
          const results = await scoutGitHub(config.searxngUrl, [kw], 3);
          for (const r of results) {
            r.topics = [...(r.topics || []), `need:${need.area}`];
          }
          needsCandidates.push(...results);
        } catch { /* individual search fail ok */ }
      }
    }
    console.log(`  需求搜索: ${needsCandidates.length} 条`);
  }

  // === 汇总去重 ===
  const allRaw = [...ghCandidates, ...hfCandidates, ...rdCandidates, ...phCandidates, ...awCandidates, ...xtCandidates, ...chCandidates, ...oaiCandidates, ...clCandidates, ...needsCandidates];
  const candidates = dedup(allRaw, history);

  const result: ScoutResult = {
    timestamp: new Date().toISOString(),
    candidates,
    stats: {
      github: ghCandidates.length,
      huggingface: hfCandidates.length,
      reddit: rdCandidates.length,
      xTrends: xtCandidates.length,
      clawhub: chCandidates.length,
      openaiSkills: oaiCandidates.length,
      claudeSkills: clCandidates.length,
      needsDriven: needsCandidates.length,
      total: candidates.length,
    },
  };

  // === 输出 ===
  mkdirSync(OUTPUT_DIR, { recursive: true });

  const dateStr = new Date().toISOString().slice(0, 10);
  const outFile = join(OUTPUT_DIR, `scout-${dateStr}.json`);
  writeFileSync(outFile, JSON.stringify(result, null, 2));

  const md = generateMarkdown(result);
  const mdFile = join(OUTPUT_DIR, `scout-${dateStr}.md`);
  writeFileSync(mdFile, md);

  // 更新历史
  const now = Date.now();
  for (const c of candidates) history.set(c.url, now);
  saveHistory(history);

  console.log("");
  console.log(`✅ 采集完成: ${candidates.length} 个新候选 (去重前 ${allRaw.length})`);
  console.log(`  输出: ${outFile}`);
  console.log(`  摘要: ${mdFile}`);
}

function generateMarkdown(result: ScoutResult): string {
  const lines: string[] = [
    `# 🧬 进化候选报告 — ${result.timestamp.slice(0, 10)}`,
    "",
    `采集时间: ${result.timestamp}`,
    `GitHub: ${result.stats.github} | HuggingFace: ${result.stats.huggingface} | Reddit: ${result.stats.reddit} | X Trends: ${result.stats.xTrends} | ClawHub: ${result.stats.clawhub} | OpenAI Skills: ${result.stats.openaiSkills} | Claude Skills: ${result.stats.claudeSkills} | 需求驱动: ${result.stats.needsDriven} | 去重后: ${result.stats.total}`,
    "",
  ];

  const bySource = {
    github: "📦 GitHub",
    huggingface: "🤗 HuggingFace",
    reddit: "💬 Reddit",
    "x-trends": "🐦 X/Twitter Trends",
    clawhub: "🐾 ClawHub",
    "openai-skills": "🤖 OpenAI Skills",
    "claude-skills": "🎭 Claude Skills",
  } as const;

  for (const [src, label] of Object.entries(bySource)) {
    const items = result.candidates.filter((c) => c.source === src);
    if (items.length === 0) continue;
    lines.push(`## ${label}`, "");
    for (const c of items) {
      const stars = c.stars ? ` ⭐${c.stars}` : "";
      const lang = c.language ? ` [${c.language}]` : "";
      lines.push(`- **${c.title}**${stars}${lang}`);
      lines.push(`  ${c.url}`);
      if (c.description) lines.push(`  ${c.description.slice(0, 150)}`);
      lines.push("");
    }
  }

  lines.push("---", `*Generated by 天一 Evolution Engine v0.1*`);
  return lines.join("\n");
}

main().catch((e) => {
  console.error("❌ Scout 失败:", e);
  process.exit(1);
});
