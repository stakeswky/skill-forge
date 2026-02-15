// evolution-engine/src/types.ts
// 进化引擎核心类型定义

export interface Candidate {
  id: string;
  source: "github" | "huggingface" | "reddit" | "producthunt" | "awesome-list" | "clawhub" | "openai-skills" | "claude-skills" | "x-trends";
  title: string;
  url: string;
  description: string;
  stars?: number;
  score?: number;
  language?: string;
  topics?: string[];
  createdAt?: string;
  scoutedAt: string;
  evaluation?: Evaluation;
}

export interface Evaluation {
  relevance: number;      // 0-10 与天一能力的互补性
  deployDifficulty: number; // 0-10 部署难度 (越低越好)
  resourceCost: number;   // 0-10 资源消耗 (越低越好)
  securityRisk: number;   // 0-10 安全风险 (越低越好)
  compatibility: number;  // 0-10 环境兼容性 (越高越好: OS/runtime/deps 匹配度)
  totalScore: number;     // 加权总分
  reason: string;         // 一句话理由
  tier: "auto" | "confirm" | "manual"; // 集成级别
}

export interface ScoutConfig {
  searxngUrl: string;
  githubKeywords: string[];
  hfKeywords: string[];
  redditSubs: string[];
  maxPerSource: number;
}

export interface ScoutResult {
  timestamp: string;
  candidates: Candidate[];
  stats: {
    github: number;
    huggingface: number;
    reddit: number;
    xTrends: number;
    clawhub: number;
    openaiSkills: number;
    claudeSkills: number;
    needsDriven: number;
    total: number;
  };
}

export const DEFAULT_CONFIG: ScoutConfig = {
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
};
