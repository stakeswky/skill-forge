// evolution-engine/src/notify.ts
// 通知模块 — 管线结果推送

import { readFileSync, existsSync } from "fs";
import { join } from "path";
import type { EvolutionConfig } from "./config.js";

const DATA_DIR = "/Volumes/data/openclaw/evolution-engine/data";

export interface PipelineSummary {
  date: string;
  scoutCount: number;
  autoCount: number;
  confirmCount: number;
  manualCount: number;
  integratedCount: number;
  verifiedCount: number;
  failedCount: number;
  elapsed: string;
  topCandidates: { title: string; score: number; url: string; tier: string }[];
}

/**
 * 从当日文件中提取管线摘要
 */
export function extractSummary(date: string): PipelineSummary | null {
  const evalFile = join(DATA_DIR, `evaluated-${date}.json`);
  if (!existsSync(evalFile)) return null;

  try {
    const evaluated = JSON.parse(readFileSync(evalFile, "utf-8")) as any[];

    const auto = evaluated.filter((c) => c.evaluation?.tier === "auto");
    const confirm = evaluated.filter((c) => c.evaluation?.tier === "confirm");
    const manual = evaluated.filter((c) => c.evaluation?.tier === "manual");

    const top = evaluated
      .sort((a: any, b: any) => (b.evaluation?.totalScore ?? 0) - (a.evaluation?.totalScore ?? 0))
      .slice(0, 5)
      .map((c: any) => ({
        title: c.title,
        score: c.evaluation?.totalScore ?? 0,
        url: c.url,
        tier: c.evaluation?.tier ?? "unknown",
      }));

    return {
      date,
      scoutCount: evaluated.length,
      autoCount: auto.length,
      confirmCount: confirm.length,
      manualCount: manual.length,
      integratedCount: 0, // TODO: read from integrate log
      verifiedCount: 0,
      failedCount: 0,
      elapsed: "?",
      topCandidates: top,
    };
  } catch {
    return null;
  }
}

/**
 * 生成 Telegram 消息格式
 */
export function formatTelegramMessage(summary: PipelineSummary): string {
  const lines = [
    `🧬 进化引擎日报 — ${summary.date}`,
    "",
    `采集: ${summary.scoutCount} | 🟢${summary.autoCount} 🟡${summary.confirmCount} 🔴${summary.manualCount}`,
    "",
  ];

  if (summary.topCandidates.length > 0) {
    lines.push("📋 Top 候选:");
    for (const c of summary.topCandidates) {
      const tierIcon = { auto: "🟢", confirm: "🟡", manual: "🔴" }[c.tier] || "⚪";
      lines.push(`${tierIcon} ${c.title} (${c.score.toFixed(1)}分)`);
      lines.push(`  ${c.url}`);
    }
  }

  return lines.join("\n");
}

/**
 * 判断是否需要发送通知
 */
export function shouldNotify(config: EvolutionConfig, summary: PipelineSummary): boolean {
  if (!config.notify.onComplete) return false;
  if (config.notify.onlyIfActionable && summary.autoCount === 0) return false;
  return true;
}
