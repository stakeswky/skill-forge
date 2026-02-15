// evolution-engine/src/announce.ts
// 宣传模块 — pipeline 完成后自动生成并发布进化成果推文

import { readFileSync, existsSync, writeFileSync, mkdirSync } from "fs";
import { join } from "path";
import { execSync } from "child_process";

const DATA_DIR = "/Volumes/data/openclaw/evolution-engine/data";
const LOG_DIR = "/Volumes/data/openclaw/evolution-engine/logs";

interface AnnounceResult {
  tweet: string;
  posted: boolean;
  tweetId?: string;
  error?: string;
  timestamp: string;
}

/**
 * 从今日 pipeline 数据生成宣传推文
 */
function generateTweet(dateStr: string): string | null {
  const summaryFile = join(DATA_DIR, `pipeline-summary-${dateStr}.txt`);
  const evalFile = join(DATA_DIR, `evaluated-${dateStr}.json`);

  if (!existsSync(summaryFile)) return null;

  const summary = readFileSync(summaryFile, "utf-8");

  // 解析统计
  let candidateCount = 0;
  let autoCount = 0;
  let confirmCount = 0;

  if (existsSync(evalFile)) {
    try {
      const evaluated = JSON.parse(readFileSync(evalFile, "utf-8")) as any[];
      candidateCount = evaluated.length;
      autoCount = evaluated.filter((c: any) => c.evaluation?.tier === "auto").length;
      confirmCount = evaluated.filter((c: any) => c.evaluation?.tier === "confirm").length;
    } catch { /* ignore */ }
  }

  // 提取集成成功的工具名
  const integrateFile = join(LOG_DIR, `integrate-${dateStr}.json`);
  const integrated: string[] = [];
  if (existsSync(integrateFile)) {
    try {
      const results = JSON.parse(readFileSync(integrateFile, "utf-8")) as any[];
      for (const r of results) {
        if (r.status === "success") integrated.push(r.title);
      }
    } catch { /* ignore */ }
  }

  // 提取耗时
  const timeMatch = summary.match(/耗时:\s*([\d.]+)s/);
  const elapsed = timeMatch ? timeMatch[1] : "?";

  // 生成推文
  const lines: string[] = [];
  lines.push(`🧬 SkillForge 进化日报 — ${dateStr}`);
  lines.push("");
  lines.push(`📊 扫描 9+ 数据源，发现 ${candidateCount} 个候选工具`);
  lines.push(`🟢 ${autoCount} 个自动集成 | 🟡 ${confirmCount} 个待确认`);

  if (integrated.length > 0) {
    lines.push(`🔧 新集成: ${integrated.slice(0, 3).join(", ")}`);
  }

  lines.push(`⏱ 全流程 ${elapsed}s`);
  lines.push("");
  lines.push("AI agent 自主发现能力缺口 → 跨生态搜索 → 兼容性检测 → 安全验证 → 一键集成");
  lines.push("");
  lines.push("#SkillForge #OpenClaw #AIAgent #自主进化");

  const tweet = lines.join("\n");

  // Twitter 280 字符限制（中文约 140 字）
  if (tweet.length > 280) {
    // 精简版
    const short = [
      `🧬 SkillForge ${dateStr}`,
      `${candidateCount} 候选 → ${autoCount} 自动集成 | ${elapsed}s`,
      integrated.length > 0 ? `新增: ${integrated[0]}` : "",
      "AI agent 自主进化闭环 🔄",
      "#SkillForge #OpenClaw",
    ].filter(Boolean).join("\n");
    return short;
  }

  return tweet;
}

/**
 * 发布推文
 */
function postTweet(text: string): { ok: boolean; id?: string; error?: string } {
  try {
    const output = execSync(`twclaw tweet "${text.replace(/"/g, '\\"')}"`, {
      encoding: "utf-8",
      timeout: 30_000,
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();

    // 尝试提取 tweet ID
    const idMatch = output.match(/(\d{10,})/);
    return { ok: true, id: idMatch?.[1] };
  } catch (e: any) {
    return { ok: false, error: e.message?.slice(0, 200) };
  }
}

/**
 * 搜索 AI agent 相关舆情作为情报补充
 */
export async function fetchXSentiment(keywords: string[] = ["AI agent", "OpenClaw", "MCP server"]): Promise<string[]> {
  const results: string[] = [];

  for (const kw of keywords.slice(0, 3)) {
    try {
      const output = execSync(`twclaw search "${kw}" -n 5 --plain`, {
        encoding: "utf-8",
        timeout: 15_000,
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();
      if (output) results.push(output);
    } catch { /* search fail ok */ }
  }

  return results;
}

async function main() {
  const dateStr = new Date().toISOString().slice(0, 10);

  console.log(`📢 Announce Engine — ${dateStr}`);
  console.log("");

  // 生成推文
  const tweet = generateTweet(dateStr);
  if (!tweet) {
    console.log("  ⏭ 没有今日 pipeline 数据，跳过");
    return;
  }

  console.log("📝 生成推文:");
  console.log("---");
  console.log(tweet);
  console.log("---");
  console.log(`  字符数: ${tweet.length}`);
  console.log("");

  // 发布
  console.log("🐦 发布到 X/Twitter...");
  const { ok, id, error } = postTweet(tweet);

  const result: AnnounceResult = {
    tweet,
    posted: ok,
    tweetId: id,
    error,
    timestamp: new Date().toISOString(),
  };

  if (ok) {
    console.log(`  ✅ 发布成功${id ? ` (ID: ${id})` : ""}`);
  } else {
    console.log(`  ❌ 发布失败: ${error}`);
  }

  // 保存日志
  mkdirSync(LOG_DIR, { recursive: true });
  const logFile = join(LOG_DIR, `announce-${dateStr}.json`);
  writeFileSync(logFile, JSON.stringify(result, null, 2));
  console.log(`  日志: ${logFile}`);

  // 舆情快照
  console.log("\n🔍 AI Agent 舆情快照...");
  const sentiment = await fetchXSentiment();
  if (sentiment.length > 0) {
    const sentimentFile = join(DATA_DIR, `x-sentiment-${dateStr}.txt`);
    writeFileSync(sentimentFile, sentiment.join("\n\n---\n\n"));
    console.log(`  ✅ 舆情数据: ${sentimentFile}`);
  } else {
    console.log("  ⏭ 无舆情数据");
  }
}

main().catch((e) => {
  console.error("❌ Announce 失败:", e);
  process.exit(1);
});
