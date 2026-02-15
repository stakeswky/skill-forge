// evolution-engine/src/sources/clawhub.ts
// ClawHub 技能市场采集 — 从 clawhub.com 搜索可安装技能

import type { Candidate } from "../types.js";

const CLAWHUB_SEARCH_URL = "https://clawhub.com/api/skills/search";
const CLAWHUB_TRENDING_URL = "https://clawhub.com/api/skills/trending";
const CLAWHUB_WEB_URL = "https://clawhub.com";

interface ClawHubSkill {
  name: string;
  slug: string;
  description: string;
  author: string;
  downloads?: number;
  stars?: number;
  version?: string;
  tags?: string[];
  url?: string;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * 从 ClawHub trending 获取热门技能
 */
async function fetchTrending(limit: number): Promise<ClawHubSkill[]> {
  const res = await fetch(`${CLAWHUB_TRENDING_URL}?limit=${limit}&period=week`, {
    headers: { "Accept": "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`ClawHub trending ${res.status}`);
  const data = await res.json() as { skills?: ClawHubSkill[] };
  return data.skills ?? [];
}

/**
 * 从 ClawHub 搜索关键词
 */
async function fetchSearch(query: string, limit: number): Promise<ClawHubSkill[]> {
  const res = await fetch(`${CLAWHUB_SEARCH_URL}?q=${encodeURIComponent(query)}&limit=${limit}`, {
    headers: { "Accept": "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`ClawHub search ${res.status}`);
  const data = await res.json() as { skills?: ClawHubSkill[] };
  return data.skills ?? [];
}

/**
 * 回退: 解析 clawhub 首页 HTML 抓热门技能卡片
 */
async function htmlFallback(limit: number): Promise<Candidate[]> {
  try {
    const res = await fetch(CLAWHUB_WEB_URL, { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) return [];
    const html = await res.text();

    // 提取 /skills/<slug> 链接
    const matches = [...html.matchAll(/href=["']\/skills\/([a-zA-Z0-9-_]+)["']/g)];
    const slugs = Array.from(new Set(matches.map(m => m[1]))).slice(0, limit);

    return slugs.map((slug, idx) => ({
      id: `clawhub-${slug}`,
      source: "clawhub",
      title: slug.replace(/[-_]/g, " "),
      url: `${CLAWHUB_WEB_URL}/skills/${slug}`,
      description: `ClawHub skill: ${slug}`,
      stars: Math.max(1, limit - idx),
      topics: ["clawhub", "skill"],
      scoutedAt: new Date().toISOString(),
    }));
  } catch {
    return [];
  }
}

/**
 * 回退: 用 clawhub CLI 搜索
 */
async function cliFallback(keywords: string[], limit: number): Promise<Candidate[]> {
  const { execSync } = await import("child_process");
  const candidates: Candidate[] = [];

  for (const kw of keywords.slice(0, 3)) {
    try {
      const out = execSync(`clawhub search "${kw}" --json --limit ${limit}`, {
        encoding: "utf-8",
        timeout: 20_000,
        stdio: ["pipe", "pipe", "pipe"],
      }).trim();
      if (!out) continue;
      const items = JSON.parse(out) as ClawHubSkill[];
      for (const s of items) {
        candidates.push(skillToCandidate(s));
      }
    } catch {
      // CLI not available or failed, skip
    }
  }
  return candidates;
}

function skillToCandidate(s: ClawHubSkill): Candidate {
  return {
    id: `clawhub-${s.slug || s.name}`,
    source: "clawhub",
    title: s.name,
    url: s.url || `https://clawhub.com/skills/${s.slug || s.name}`,
    description: s.description || "",
    stars: s.downloads ?? s.stars,
    topics: s.tags,
    createdAt: s.createdAt,
    scoutedAt: new Date().toISOString(),
  };
}

const SEARCH_KEYWORDS = [
  "automation", "mcp", "coding", "monitor",
  "search", "api", "security", "data",
];

export async function scoutClawHub(maxItems: number): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  const seen = new Set<string>();

  // 1. Trending
  try {
    const trending = await fetchTrending(maxItems);
    for (const s of trending) {
      const c = skillToCandidate(s);
      if (!seen.has(c.id)) { seen.add(c.id); candidates.push(c); }
    }
  } catch (e) {
    console.warn(`  ClawHub trending API 失败: ${(e as Error).message}`);
  }

  // 2. Keyword search
  for (const kw of SEARCH_KEYWORDS.slice(0, 4)) {
    if (candidates.length >= maxItems) break;
    try {
      const results = await fetchSearch(kw, 5);
      for (const s of results) {
        const c = skillToCandidate(s);
        if (!seen.has(c.id)) { seen.add(c.id); candidates.push(c); }
      }
    } catch {
      // individual search fail is ok
    }
  }

  // 3. HTML fallback if API yielded nothing
  if (candidates.length === 0) {
    const htmlResults = await htmlFallback(Math.min(maxItems, 10));
    for (const c of htmlResults) {
      if (!seen.has(c.id)) { seen.add(c.id); candidates.push(c); }
    }
  }

  // 4. CLI fallback if still empty
  if (candidates.length === 0) {
    try {
      const cliResults = await cliFallback(SEARCH_KEYWORDS, 5);
      for (const c of cliResults) {
        if (!seen.has(c.id)) { seen.add(c.id); candidates.push(c); }
      }
    } catch {
      // no CLI either
    }
  }

  return candidates.slice(0, maxItems);
}
