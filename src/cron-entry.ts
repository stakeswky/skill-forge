// evolution-engine/src/cron-entry.ts
// Cron 入口 — 供 OpenClaw cron job 调用的单文件入口
// 执行完整管线 + 通知

import { execSync } from "child_process";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { loadConfig } from "./config.js";
import { extractSummary, formatTelegramMessage, shouldNotify } from "./notify.js";

const ENGINE_DIR = "/Volumes/data/openclaw/evolution-engine";

function isInNightlyWindow(config: ReturnType<typeof loadConfig>): boolean {
  if (!config.schedule.nightlyOnly) return true;
  const hour = new Date().getHours();
  const { nightlyStart, nightlyEnd } = config.schedule;
  // 跨午夜窗口: 23-7
  if (nightlyStart > nightlyEnd) {
    return hour >= nightlyStart || hour < nightlyEnd;
  }
  return hour >= nightlyStart && hour < nightlyEnd;
}

async function main() {
  const config = loadConfig();
  const dateStr = new Date().toISOString().slice(0, 10);

  console.log(`🧬 Evolution Cron Entry — ${dateStr}`);

  // 检查是否在允许窗口
  if (!isInNightlyWindow(config)) {
    console.log("⏭ 不在 Nightly 窗口内，跳过");
    return;
  }

  // 执行完整管线
  try {
    execSync("pnpm pipeline", {
      cwd: ENGINE_DIR,
      stdio: "inherit",
      timeout: 600_000, // 10 min
    });
  } catch (e) {
    console.error("❌ 管线执行失败:", (e as Error).message);
    // 即使失败也尝试通知
  }

  // 提取摘要并通知
  const summary = extractSummary(dateStr);
  if (!summary) {
    console.log("⚠️ 无法提取摘要");
    return;
  }

  if (shouldNotify(config, summary)) {
    const msg = formatTelegramMessage(summary);
    // 输出到 stdout，供 OpenClaw cron systemEvent 捕获
    console.log("\n--- NOTIFICATION ---");
    console.log(msg);
    console.log("--- END ---");
  } else {
    console.log("🔇 无需通知 (无可操作项)");
  }
}

main().catch((e) => {
  console.error("❌ Cron entry 失败:", e);
  process.exit(1);
});
