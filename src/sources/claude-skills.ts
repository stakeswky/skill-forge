// evolution-engine/src/sources/claude-skills.ts
// Claude Skills 社区采集 — 从 Jeffallan/claude-skills GitHub repo

import type { Candidate } from "../types.js";

const REPO_API = "https://api.github.com/repos/Jeffallan/claude-skills";
const CONTENTS_API = "https://api.github.com/repos/Jeffallan/claude-skills/contents";
const RAW_BASE = "https://raw.githubusercontent.com/Jeffallan/claude-skills/main";

interface GitHubContent {
  name: string;
  path: string;
  type: "file" | "dir";
  html_url: string;
}

const HEADERS: Record<string, string> = {
  "Accept": "application/vnd.github.v3+json",
  "User-Agent": "TianYi-EvolutionEngine/0.2",
};

const GH_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
if (GH_TOKEN) HEADERS["Authorization"] = `Bearer ${GH_TOKEN}`;

/**
 * List skill directories — claude-skills uses a flat structure with .md files
 */
async function listSkillFiles(): Promise<GitHubContent[]> {
  // Try skills/ subdirectory first, then root
  for (const path of ["skills", "prompts", ""]) {
    try {
      const url = path ? `${CONTENTS_API}/${path}` : CONTENTS_API;
      const res = await fetch(url, {
        headers: HEADERS,
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) continue;
      const items = await res.json() as GitHubContent[];
      const relevant = items.filter(i =>
        (i.type === "dir" && !i.name.startsWith(".")) ||
        (i.type === "file" && i.name.endsWith(".md") && i.name !== "README.md" && i.name !== "LICENSE")
      );
      if (relevant.length > 0) return relevant;
    } catch {
      continue;
    }
  }
  return [];
}

/**
 * Read a .md skill file to extract title + description
 */
async function readSkillContent(item: GitHubContent): Promise<{ title: string; description: string } | null> {
  const rawUrl = item.type === "file"
    ? `${RAW_BASE}/${item.path}`
    : `${RAW_BASE}/${item.path}/README.md`;

  try {
    const res = await fetch(rawUrl, { signal: AbortSignal.timeout(8_000) });
    if (!res.ok) return null;
    const text = await res.text();
    const titleMatch = text.match(/^#\s+(.+)/m);
    const title = titleMatch ? titleMatch[1].trim() : item.name.replace(/\.md$/, "");
    const lines = text.split("\n").filter(l => l.trim() && !l.startsWith("#") && !l.startsWith("---") && !l.startsWith("```"));
    const description = lines.slice(0, 3).join(" ").slice(0, 300);
    return { title, description };
  } catch {
    return null;
  }
}

async function getRepoStars(): Promise<number> {
  try {
    const res = await fetch(REPO_API, {
      headers: HEADERS,
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return 0;
    const data = await res.json() as { stargazers_count?: number };
    return data.stargazers_count ?? 0;
  } catch {
    return 0;
  }
}

export async function scoutClaudeSkills(maxItems: number): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  const repoStars = await getRepoStars();

  const items = await listSkillFiles();

  for (const item of items.slice(0, 20)) {
    if (candidates.length >= maxItems) break;

    const meta = await readSkillContent(item);
    const name = item.name.replace(/\.md$/, "");

    candidates.push({
      id: `claude-skill-${name}`,
      source: "github",
      title: meta?.title || name,
      url: item.html_url,
      description: meta?.description || `Claude Code skill: ${name}`,
      stars: repoStars,
      topics: ["claude", "claude-code", "skill"],
      scoutedAt: new Date().toISOString(),
    });

    await new Promise(r => setTimeout(r, 200));
  }

  return candidates.slice(0, maxItems);
}
