// evolution-engine/src/sources/x-trends.ts
// X/Twitter 趋势采集 — SearXNG 搜索 + Grok 分析提取项目链接

import type { Candidate } from "../types.js";
import { searchSearxng } from "./searxng.js";

const GROK_API = "https://glk.jia4u.de/v1/chat/completions";
const GROK_KEY = "sk-1jgTN-WySvd5ydwkv4DTrKMY--suzJUJ";
const GROK_MODEL = "grok-4.1-fast";

// X/Twitter 搜索关键词 — AI agent 工具趋势
const X_KEYWORDS = [
  "new AI agent tool open source",
  "AI CLI tool release github",
  "MCP server new release",
  "self-hosted AI tool launch",
  "agentic framework open source 2026",
  "local LLM tool new",
  "RAG pipeline open source new",
  "AI coding agent release",
];

interface XTrendItem {
  title: string;
  url: string;        // tweet or referenced project URL
  description: string;
  projectUrl?: string; // extracted github/gitlab/hf link
}

/**
 * Phase 1: SearXNG 搜索 X/Twitter 上的 AI 工具趋势
 */
async function searchXTrends(
  searxngUrl: string,
  max: number
): Promise<XTrendItem[]> {
  const items: XTrendItem[] = [];
  const seen = new Set<string>();

  for (const kw of X_KEYWORDS) {
    if (items.length >= max * 2) break; // 多采集，后面 Grok 过滤
    try {
      // 直接用 general 类别 + site:x.com 过滤
      // (social media 类别只有 Mastodon/Lemmy，没有 X/Twitter 引擎)
      const results = await searchSearxng(
        searxngUrl,
        `${kw} site:x.com`,
        "general",
        5
      );
      for (const r of results) {
        // 只保留真正的 x.com / twitter.com 链接
        if (!r.url.includes("x.com/") && !r.url.includes("twitter.com/")) continue;
        const key = r.url.replace(/\?.*$/, ""); // 去参数去重
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          title: r.title,
          url: r.url,
          description: r.content || "",
        });
      }
    } catch {
      // skip on error
    }
  }

  return items.slice(0, max * 2);
}

/**
 * Phase 2: Grok 分析 — 从 X 趋势中提取有价值的项目
 */
async function analyzeWithGrok(items: XTrendItem[]): Promise<{
  projects: Array<{
    name: string;
    url: string;
    description: string;
    tweetUrl: string;
    relevance: string;
  }>;
}> {
  if (items.length === 0) return { projects: [] };

  const itemList = items
    .map((it, i) => `${i + 1}. [${it.title}](${it.url})\n   ${it.description.slice(0, 200)}`)
    .join("\n");

  const prompt = `You are an AI tool scout. Analyze these X/Twitter posts about AI tools and extract REAL open-source projects mentioned.

For each post, identify:
1. The actual project name and GitHub/GitLab/HuggingFace URL (if mentioned or inferable)
2. What the tool does
3. Why it's relevant for an autonomous AI agent system

POSTS:
${itemList}

Return JSON only (no markdown):
{
  "projects": [
    {
      "name": "project-name",
      "url": "https://github.com/...",
      "description": "what it does in one sentence",
      "tweetUrl": "original tweet url",
      "relevance": "why useful for AI agents"
    }
  ]
}

Rules:
- Only include projects with identifiable source code URLs (github.com, gitlab.com, huggingface.co)
- Skip pure discussion/opinion tweets with no project reference
- Skip commercial/closed-source products
- Max 10 projects`;

  try {
    const res = await fetch(GROK_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${GROK_KEY}`,
      },
      body: JSON.stringify({
        model: GROK_MODEL,
        messages: [{ role: "user", content: prompt }],
        max_tokens: 2000,
        temperature: 0.3,
        stream: false,
      }),
    });

    if (!res.ok) {
      console.warn(`  Grok API ${res.status}: ${await res.text().then(t => t.slice(0, 200))}`);
      return { projects: [] };
    }

    const data = (await res.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    const content = data.choices?.[0]?.message?.content || "";

    // 提取 JSON（可能被包在 ```json ... ``` 里）
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { projects: [] };

    return JSON.parse(jsonMatch[0]);
  } catch (e) {
    console.warn(`  Grok 分析失败:`, (e as Error).message);
    return { projects: [] };
  }
}

/**
 * 主入口: SearXNG 搜索 X 趋势 → Grok 提取项目 → 输出 Candidate[]
 */
export async function scoutXTrends(
  searxngUrl: string,
  max: number
): Promise<Candidate[]> {
  // Phase 1: 搜索
  console.log("  Phase 1: SearXNG X/Twitter 搜索...");
  const rawItems = await searchXTrends(searxngUrl, max);
  console.log(`  找到 ${rawItems.length} 条 X 帖子`);

  if (rawItems.length === 0) return [];

  // Phase 2: Grok 分析
  console.log("  Phase 2: Grok 分析提取项目...");
  const analysis = await analyzeWithGrok(rawItems);
  console.log(`  提取到 ${analysis.projects.length} 个项目`);

  // 转换为 Candidate
  const candidates: Candidate[] = [];
  const seen = new Set<string>();

  for (const p of analysis.projects) {
    if (!p.url || seen.has(p.url)) continue;
    // 验证 URL 是项目链接
    if (
      !p.url.includes("github.com/") &&
      !p.url.includes("gitlab.com/") &&
      !p.url.includes("huggingface.co/")
    ) continue;

    seen.add(p.url);
    candidates.push({
      id: `xt-${Buffer.from(p.url).toString("base64url").slice(0, 16)}`,
      source: "x-trends",
      title: p.name,
      url: p.url,
      description: `${p.description} | Relevance: ${p.relevance} | Tweet: ${p.tweetUrl}`,
      scoutedAt: new Date().toISOString(),
    });

    if (candidates.length >= max) break;
  }

  return candidates;
}
