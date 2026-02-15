// evolution-engine/src/sources/github-api.ts
// GitHub API 直接采集 (trending repos, 不依赖 SearXNG)

import type { Candidate } from "../types.js";

interface GHSearchItem {
  full_name: string;
  html_url: string;
  description: string | null;
  stargazers_count: number;
  language: string | null;
  topics: string[];
  created_at: string;
}

interface GHSearchResponse {
  total_count: number;
  items: GHSearchItem[];
}

/**
 * 搜索最近创建/更新的 GitHub 仓库
 * 无需 token，匿名限速 10 req/min
 */
export async function searchGitHubAPI(
  query: string,
  sort: "stars" | "updated" = "stars",
  limit = 10
): Promise<Candidate[]> {
  const params = new URLSearchParams({
    q: query,
    sort,
    order: "desc",
    per_page: String(limit),
  });

  const res = await fetch(
    `https://api.github.com/search/repositories?${params}`,
    {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "evolution-engine/0.1",
      },
    }
  );

  if (!res.ok) {
    if (res.status === 403) {
      console.warn("[GitHub API] Rate limited, skipping");
      return [];
    }
    throw new Error(`GitHub API ${res.status}: ${res.statusText}`);
  }

  const data = (await res.json()) as GHSearchResponse;

  return data.items.map((item) => ({
    id: `gh-${item.full_name.replace("/", "-")}`,
    source: "github" as const,
    title: item.full_name,
    url: item.html_url,
    description: item.description || "",
    stars: item.stargazers_count,
    language: item.language || undefined,
    topics: item.topics,
    createdAt: item.created_at,
    scoutedAt: new Date().toISOString(),
  }));
}

/**
 * 获取近期热门 AI/Agent 相关仓库
 */
export async function trendingAgentRepos(limit = 15): Promise<Candidate[]> {
  // 最近30天创建，stars > 50
  const thirtyDaysAgo = new Date(Date.now() - 30 * 86400_000)
    .toISOString()
    .slice(0, 10);

  const queries = [
    `topic:ai-agent created:>${thirtyDaysAgo} stars:>50`,
    `topic:mcp created:>${thirtyDaysAgo} stars:>20`,
    `"CLI tool" "AI" created:>${thirtyDaysAgo} stars:>100`,
    `topic:rag created:>${thirtyDaysAgo} stars:>50`,
  ];

  const seen = new Set<string>();
  const all: Candidate[] = [];

  for (const q of queries) {
    if (all.length >= limit) break;
    try {
      const results = await searchGitHubAPI(q, "stars", 10);
      for (const r of results) {
        if (seen.has(r.url) || all.length >= limit) continue;
        seen.add(r.url);
        all.push(r);
      }
      // 避免触发限速
      await new Promise((r) => setTimeout(r, 2000));
    } catch (e) {
      console.error(`[GitHub API] query failed:`, (e as Error).message);
    }
  }

  return all.sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0)).slice(0, limit);
}
