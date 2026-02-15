// evolution-engine/src/sources/reddit-rss.ts
// Reddit RSS 采集 (无需 API key)

import type { Candidate } from "../types.js";

interface RedditEntry {
  title: string;
  link: string;
  content: string;
  published: string;
}

/**
 * 从 Reddit RSS 抓取子版块新帖
 * Reddit 提供 .json 端点，无需认证
 */
async function fetchSubreddit(
  sub: string,
  sort: "hot" | "new" = "hot",
  limit = 10
): Promise<RedditEntry[]> {
  const url = `https://www.reddit.com/${sub}/${sort}.json?limit=${limit}&raw_json=1`;
  const res = await fetch(url, {
    headers: { "User-Agent": "evolution-engine/0.1 (by tianyi-one)" },
  });

  if (!res.ok) {
    if (res.status === 429) {
      console.warn(`[Reddit] ${sub} rate limited`);
      return [];
    }
    throw new Error(`Reddit ${res.status}: ${res.statusText}`);
  }

  const data = (await res.json()) as {
    data: {
      children: Array<{
        data: {
          title: string;
          url: string;
          permalink: string;
          selftext: string;
          created_utc: number;
          score: number;
          num_comments: number;
          link_flair_text?: string;
        };
      }>;
    };
  };

  return data.data.children.map((c) => ({
    title: c.data.title,
    link: c.data.url.startsWith("https://www.reddit.com")
      ? c.data.url
      : `https://www.reddit.com${c.data.permalink}`,
    content: c.data.selftext?.slice(0, 500) || "",
    published: new Date(c.data.created_utc * 1000).toISOString(),
  }));
}

/**
 * 过滤出与 AI/Agent/工具相关的帖子
 */
function isRelevant(entry: RedditEntry): boolean {
  const text = `${entry.title} ${entry.content}`.toLowerCase();
  const keywords = [
    "agent", "mcp", "cli", "tool", "rag", "llm", "self-hosted",
    "automation", "open source", "embedding", "whisper", "tts",
    "local", "inference", "pipeline", "framework", "terminal",
    "coding", "assistant", "api", "server",
  ];
  return keywords.some((kw) => text.includes(kw));
}

export async function scoutRedditAPI(
  subs: string[],
  max: number
): Promise<Candidate[]> {
  const seen = new Set<string>();
  const candidates: Candidate[] = [];

  for (const sub of subs) {
    if (candidates.length >= max) break;
    try {
      const entries = await fetchSubreddit(sub, "hot", 15);
      const relevant = entries.filter(isRelevant);

      for (const entry of relevant) {
        if (seen.has(entry.link) || candidates.length >= max) continue;
        seen.add(entry.link);
        candidates.push({
          id: `rd-${Buffer.from(entry.link).toString("base64url").slice(0, 16)}`,
          source: "reddit",
          title: entry.title,
          url: entry.link,
          description: entry.content.slice(0, 300),
          createdAt: entry.published,
          scoutedAt: new Date().toISOString(),
        });
      }
      // Reddit 限速友好
      await new Promise((r) => setTimeout(r, 2000));
    } catch (e) {
      console.error(`[Reddit] ${sub} failed:`, (e as Error).message);
    }
  }

  return candidates;
}
