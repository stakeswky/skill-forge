// evolution-engine/src/config.ts
// 可调策略配置 — 评分权重、过滤规则、集成策略

import { readFileSync, writeFileSync, existsSync } from "fs";
import { join } from "path";

const CONFIG_PATH = "/Volumes/data/openclaw/evolution-engine/evolution.config.json";

export interface EvolutionConfig {
  // 采集配置
  scout: {
    searxngUrl: string;
    githubKeywords: string[];
    hfKeywords: string[];
    redditSubs: string[];
    maxPerSource: number;
    /** 跳过已见过的 URL */
    dedup: boolean;
    /** 历史池最大容量 */
    historyMax: number;
  };

  // 评估权重 (总和应为 1.0)
  weights: {
    relevance: number;
    deployEase: number;    // 10 - deployDifficulty
    resourceEff: number;   // 10 - resourceCost
    security: number;      // 10 - securityRisk
  };

  // 分层阈值
  tiers: {
    /** auto 最低总分 */
    autoMinScore: number;
    /** manual 最高安全风险 */
    manualSecurityThreshold: number;
    /** auto 最高部署难度 */
    autoMaxDifficulty: number;
    /** auto 最高安全风险 */
    autoMaxSecurity: number;
    /** auto 最低互补性 */
    autoMinRelevance: number;
  };

  // 集成策略
  integrate: {
    /** 每次最多自动集成数 */
    maxAutoPerRun: number;
    /** 是否执行 YARA 扫描 */
    yaraScan: boolean;
    /** clone 超时 (ms) */
    cloneTimeout: number;
    /** 是否生成 Skill 草案 */
    generateSkillDraft: boolean;
  };

  // 管线调度
  schedule: {
    /** cron 表达式 */
    cronExpr: string;
    /** 时区 */
    timezone: string;
    /** 是否在 Nightly Build 窗口运行 */
    nightlyOnly: boolean;
    /** Nightly 窗口 (24h) */
    nightlyStart: number;
    nightlyEnd: number;
  };

  // 通知
  notify: {
    /** 管线完成后是否通知 */
    onComplete: boolean;
    /** 仅在有 auto 候选时通知 */
    onlyIfActionable: boolean;
    /** 通知渠道 */
    channel: "telegram" | "silent";
  };
}

export const DEFAULT_EVOLUTION_CONFIG: EvolutionConfig = {
  scout: {
    searxngUrl: "http://127.0.0.1:58080",
    githubKeywords: [
      "AI agent tool",
      "MCP server",
      "CLI automation",
      "self-hosted AI",
      "RAG pipeline",
      "local LLM tool",
      "agentic framework",
      "terminal AI assistant",
    ],
    hfKeywords: [
      "agent tool",
      "embedding model small",
      "whisper alternative",
      "local inference",
      "code generation",
    ],
    redditSubs: [
      "r/LocalLLaMA",
      "r/selfhosted",
      "r/MachineLearning",
      "r/opensource",
      "r/commandline",
    ],
    maxPerSource: 10,
    dedup: true,
    historyMax: 500,
  },

  weights: {
    relevance: 0.4,
    deployEase: 0.25,
    resourceEff: 0.15,
    security: 0.2,
  },

  tiers: {
    autoMinScore: 6.0,
    manualSecurityThreshold: 7,
    autoMaxDifficulty: 4,
    autoMaxSecurity: 3,
    autoMinRelevance: 6,
  },

  integrate: {
    maxAutoPerRun: 3,
    yaraScan: true,
    cloneTimeout: 120_000,
    generateSkillDraft: true,
  },

  schedule: {
    cronExpr: "0 23 * * *",
    timezone: "Asia/Shanghai",
    nightlyOnly: true,
    nightlyStart: 23,
    nightlyEnd: 7,
  },

  notify: {
    onComplete: true,
    onlyIfActionable: false,
    channel: "telegram",
  },
};

/**
 * 加载配置，不存在则创建默认
 */
export function loadConfig(): EvolutionConfig {
  if (!existsSync(CONFIG_PATH)) {
    saveConfig(DEFAULT_EVOLUTION_CONFIG);
    return DEFAULT_EVOLUTION_CONFIG;
  }
  try {
    const raw = readFileSync(CONFIG_PATH, "utf-8");
    const loaded = JSON.parse(raw) as Partial<EvolutionConfig>;
    // 深度合并，确保新字段有默认值
    return deepMerge(DEFAULT_EVOLUTION_CONFIG, loaded) as EvolutionConfig;
  } catch {
    return DEFAULT_EVOLUTION_CONFIG;
  }
}

export function saveConfig(config: EvolutionConfig): void {
  writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

function deepMerge(target: any, source: any): any {
  const result = { ...target };
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === "object" &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === "object"
    ) {
      result[key] = deepMerge(target[key], source[key]);
    } else {
      result[key] = source[key];
    }
  }
  return result;
}
