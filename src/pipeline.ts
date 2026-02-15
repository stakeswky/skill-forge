// evolution-engine/src/pipeline.ts
// 完整管线编排 — scout → evaluate → integrate → verify 一键执行

import { execSync } from "child_process";
import { readFileSync, existsSync } from "fs";
import { join } from "path";

const ENGINE_DIR = "/Volumes/data/openclaw/evolution-engine";
const DATA_DIR = join(ENGINE_DIR, "data");
const LOG_DIR = join(ENGINE_DIR, "logs");

function runStep(name: string, script: string): boolean {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`▶ ${name}`);
  console.log("=".repeat(60));
  try {
    execSync(`pnpm tsx src/${script}`, {
      cwd: ENGINE_DIR,
      stdio: "inherit",
      timeout: 300_000, // 5 min per step
    });
    return true;
  } catch (e) {
    console.error(`❌ ${name} 失败:`, (e as Error).message);
    return false;
  }
}

async function main() {
  const dateStr = new Date().toISOString().slice(0, 10);
  const startTime = Date.now();

  console.log("🧬 天一进化引擎 v0.1 — 完整管线");
  console.log(`📅 ${dateStr}`);
  console.log(`🕐 ${new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}`);

  const steps = [
    { name: "🔍 Scout (情报采集)", script: "scout.ts" },
    { name: "🧪 Evaluate (价值评估)", script: "evaluate.ts" },
    { name: "🔧 Integrate (自动集成)", script: "integrate.ts" },
    { name: "🛡 Verify (安全验证)", script: "verify.ts" },
    { name: "📊 Benchmark (效能基准)", script: "benchmark.ts --auto" },
    { name: "📢 Announce (舆情+宣传)", script: "announce.ts" },
  ];

  const results: { name: string; ok: boolean }[] = [];

  for (const step of steps) {
    const ok = runStep(step.name, step.script);
    results.push({ name: step.name, ok });
    if (!ok && step.script === "scout.ts") {
      // scout 失败则后续无意义
      console.error("\n⛔ Scout 失败，管线终止");
      break;
    }
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log(`\n${"=".repeat(60)}`);
  console.log("📊 管线执行摘要");
  console.log("=".repeat(60));
  for (const r of results) {
    console.log(`  ${r.ok ? "✅" : "❌"} ${r.name}`);
  }
  console.log(`\n⏱ 总耗时: ${elapsed}s`);

  // 生成简报摘要供 cron/heartbeat 使用
  const summary = generateSummary(dateStr, results, elapsed);
  const summaryFile = join(DATA_DIR, `pipeline-summary-${dateStr}.txt`);
  const { writeFileSync } = await import("fs");
  writeFileSync(summaryFile, summary);
  console.log(`\n📝 摘要: ${summaryFile}`);
}

function generateSummary(
  date: string,
  results: { name: string; ok: boolean }[],
  elapsed: string
): string {
  const dateDir = join(DATA_DIR, `evaluated-${date}.json`);
  let stats = "";

  if (existsSync(dateDir)) {
    try {
      const evaluated = JSON.parse(readFileSync(dateDir, "utf-8")) as any[];
      const auto = evaluated.filter((c: any) => c.evaluation?.tier === "auto").length;
      const confirm = evaluated.filter((c: any) => c.evaluation?.tier === "confirm").length;
      const manual = evaluated.filter((c: any) => c.evaluation?.tier === "manual").length;
      stats = `候选: ${evaluated.length} (🟢${auto} 🟡${confirm} 🔴${manual})`;
    } catch { /* ignore */ }
  }

  const lines = [
    `🧬 进化引擎日报 — ${date}`,
    "",
    ...results.map((r) => `${r.ok ? "✅" : "❌"} ${r.name}`),
    "",
    stats,
    `耗时: ${elapsed}s`,
  ];

  return lines.join("\n");
}

main().catch((e) => {
  console.error("❌ Pipeline 失败:", e);
  process.exit(1);
});
