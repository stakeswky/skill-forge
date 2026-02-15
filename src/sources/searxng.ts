// evolution-engine/src/sources/searxng.ts
// SearXNG 搜索封装

import type { Candidate } from "../types.js";

interface SearxResult {
  title: string;
  url: string;
  content: string;
  engine: string;
}

export async function searchSearxng(
  baseUrl: string,
  query: string,
  categories = "general",
  limit = 10
): Promise<SearxResult[]> {
  const params = new URLSearchParams({
    q: query,
    format: "json",
    categories,
  });
  const res = await fetch(`${baseUrl}/search?${params}`);
  if (!res.ok) throw new Error(`SearXNG ${res.status}: ${res.statusText}`);
  const data = (await res.json()) as { results: SearxResult[] };
  return data.results.slice(0, limit);
}

export async function scoutGitHub(
  baseUrl: string,
  keywords: string[],
  max: number
): Promise<Candidate[]> {
  const seen = new Set<string>();
  const candidates: Candidate[] = [];

  for (const kw of keywords) {
    if (candidates.length >= max) break;
    try {
      const results = await searchSearxng(
        baseUrl,
        `site:github.com ${kw} created:>2026-01-01`,
        "it",
        5
      );
      for (const r of results) {
        if (seen.has(r.url) || candidates.length >= max) continue;
        if (!r.url.includes("github.com/")) continue;
        seen.add(r.url);
        candidates.push({
          id: `gh-${Buffer.from(r.url).toString("base64url").slice(0, 16)}`,
          source: "github",
          title: r.title,
          url: r.url,
          description: r.content || "",
          scoutedAt: new Date().toISOString(),
        });
      }
    } catch (e) {
      console.error(`[GitHub scout] "${kw}" failed:`, (e as Error).message);
    }
  }
  return candidates;
}

export async function scoutHuggingFace(
  baseUrl: string,
  keywords: string[],
  max: number
): Promise<Candidate[]> {
  const seen = new Set<string>();
  const candidates: Candidate[] = [];

  for (const kw of keywords) {
    if (candidates.length >= max) break;
    try {
      const results = await searchSearxng(
        baseUrl,
        `site:huggingface.co ${kw}`,
        "it",
        5
      );
      for (const r of results) {
        if (seen.has(r.url) || candidates.length >= max) continue;
        if (!r.url.includes("huggingface.co/")) continue;
        seen.add(r.url);
        candidates.push({
          id: `hf-${Buffer.from(r.url).toString("base64url").slice(0, 16)}`,
          source: "huggingface",
          title: r.title,
          url: r.url,
          description: r.content || "",
          scoutedAt: new Date().toISOString(),
        });
      }
    } catch (e) {
      console.error(`[HF scout] "${kw}" failed:`, (e as Error).message);
    }
  }
  return candidates;
}

export async function scoutReddit(
  baseUrl: string,
  subs: string[],
  max: number
): Promise<Candidate[]> {
  const seen = new Set<string>();
  const candidates: Candidate[] = [];

  for (const sub of subs) {
    if (candidates.length >= max) break;
    try {
      const results = await searchSearxng(
        baseUrl,
        `site:reddit.com ${sub} new open source tool 2026`,
        "general",
        5
      );
      for (const r of results) {
        if (seen.has(r.url) || candidates.length >= max) continue;
        if (!r.url.includes("reddit.com/")) continue;
        seen.add(r.url);
        candidates.push({
          id: `rd-${Buffer.from(r.url).toString("base64url").slice(0, 16)}`,
          source: "reddit",
          title: r.title,
          url: r.url,
          description: r.content || "",
          scoutedAt: new Date().toISOString(),
        });
      }
    } catch (e) {
      console.error(`[Reddit scout] "${sub}" failed:`, (e as Error).message);
    }
  }
  return candidates;
}
