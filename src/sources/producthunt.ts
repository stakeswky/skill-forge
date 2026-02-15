// Product Hunt 采集 — 通过 SearXNG 搜索最新 AI/dev 工具
import type { Candidate } from "../types.js";

const QUERIES = [
  "site:producthunt.com AI tool 2026",
  "site:producthunt.com developer CLI tool",
  "site:producthunt.com self-hosted open source",
  "site:producthunt.com MCP agent",
];

export async function scoutProductHunt(
  searxngUrl: string,
  max: number = 10
): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  const seen = new Set<string>();

  for (const q of QUERIES) {
    if (candidates.length >= max) break;
    try {
      const url = `${searxngUrl}/search?q=${encodeURIComponent(q)}&format=json&categories=it&time_range=month`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = (await res.json()) as { results?: { title: string; url: string; content: string }[] };

      for (const r of data.results ?? []) {
        if (candidates.length >= max) break;
        if (seen.has(r.url)) continue;
        if (!r.url.includes("producthunt.com")) continue;
        seen.add(r.url);

        candidates.push({
          id: `ph-${Buffer.from(r.url).toString("base64url").slice(0, 16)}`,
          source: "producthunt",
          title: r.title.replace(/ \| Product Hunt$/, "").trim(),
          url: r.url,
          description: (r.content || "").slice(0, 500),
          scoutedAt: new Date().toISOString(),
        });
      }
    } catch { /* skip query */ }
  }

  return candidates;
}
