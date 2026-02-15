// evolution-engine/src/sources/huggingface-api.ts
// HuggingFace API 直接采集

import type { Candidate } from "../types.js";

interface HFModel {
  id: string;
  modelId: string;
  likes: number;
  downloads: number;
  tags: string[];
  createdAt: string;
  pipeline_tag?: string;
}

interface HFPaper {
  id: string;
  title: string;
  summary: string;
  publishedAt: string;
  upvotes: number;
}

/**
 * 搜索 HuggingFace 模型
 */
export async function searchHFModels(
  query: string,
  limit = 10
): Promise<Candidate[]> {
  const params = new URLSearchParams({
    search: query,
    sort: "likes",
    direction: "-1",
    limit: String(limit),
  });

  const res = await fetch(`https://huggingface.co/api/models?${params}`, {
    headers: { "User-Agent": "evolution-engine/0.1" },
  });

  if (!res.ok) return [];
  const items = (await res.json()) as HFModel[];

  return items.map((m) => ({
    id: `hf-${m.modelId.replace("/", "-")}`,
    source: "huggingface" as const,
    title: m.modelId,
    url: `https://huggingface.co/${m.modelId}`,
    description: `${m.pipeline_tag || "model"} | ${m.likes} likes | ${m.downloads} downloads`,
    stars: m.likes,
    topics: m.tags.slice(0, 10),
    createdAt: m.createdAt,
    scoutedAt: new Date().toISOString(),
  }));
}

/**
 * 获取 HuggingFace Daily Papers (近期热门论文)
 */
export async function fetchHFDailyPapers(limit = 10): Promise<Candidate[]> {
  const res = await fetch("https://huggingface.co/api/daily_papers", {
    headers: { "User-Agent": "evolution-engine/0.1" },
  });

  if (!res.ok) return [];
  const papers = (await res.json()) as HFPaper[];

  return papers.slice(0, limit).map((p) => ({
    id: `hf-paper-${p.id}`,
    source: "huggingface" as const,
    title: p.title,
    url: `https://huggingface.co/papers/${p.id}`,
    description: p.summary?.slice(0, 300) || "",
    stars: p.upvotes,
    createdAt: p.publishedAt,
    scoutedAt: new Date().toISOString(),
  }));
}

/**
 * 综合采集：热门小模型 + 工具 + 论文
 */
export async function trendingHFItems(limit = 15): Promise<Candidate[]> {
  const seen = new Set<string>();
  const all: Candidate[] = [];

  const searches = [
    "agent tool",
    "embedding small fast",
    "code assistant",
    "speech recognition small",
    "function calling",
  ];

  for (const q of searches) {
    if (all.length >= limit) break;
    try {
      const results = await searchHFModels(q, 5);
      for (const r of results) {
        if (seen.has(r.url) || all.length >= limit) continue;
        seen.add(r.url);
        all.push(r);
      }
      await new Promise((r) => setTimeout(r, 1000));
    } catch (e) {
      console.error(`[HF API] "${q}" failed:`, (e as Error).message);
    }
  }

  // 加入 daily papers
  try {
    const papers = await fetchHFDailyPapers(5);
    for (const p of papers) {
      if (seen.has(p.url) || all.length >= limit) continue;
      seen.add(p.url);
      all.push(p);
    }
  } catch (e) {
    console.error("[HF Papers] failed:", (e as Error).message);
  }

  return all.slice(0, limit);
}
