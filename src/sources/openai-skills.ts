// evolution-engine/src/sources/openai-skills.ts
// OpenAI Codex Skills Catalog 采集 — 从 openai/skills GitHub repo

import type { Candidate } from "../types.js";

const REPO_API = "https://api.github.com/repos/openai/skills";
const CONTENTS_API = "https://api.github.com/repos/openai/skills/contents";
const RAW_BASE = "https://raw.githubusercontent.com/openai/skills/main";

interface GitHubContent {
  name: string;
  path: string;
  type: "file" | "dir";
  html_url: string;
  download_url?: string;
}

const HEADERS: Record<string, string> = {
  "Accept": "application/vnd.github.v3+json",
  "User-Agent": "TianYi-EvolutionEngine/0.2",
};

// Add token if available
const GH_TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
if (GH_TOKEN) HEADERS["Authorization"] = `Bearer ${GH_TOKEN}`;

/**
 * List skill directories from the repo root
 */
async function listSkillDirs(): Promise<GitHubContent[]> {
  const res = await fetch(CONTENTS_API, {
    headers: HEADERS,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}: ${res.statusText}`);
  const items = await res.json() as GitHubContent[];
  return items.filter(i => i.type === "dir" && !i.name.startsWith("."));
}

/**
 * Try to read a skill's metadata (README or skill.md)
 */
async function readSkillMeta(dirName: string): Promise<{ title: string; description: string } | null> {
  for (const file of ["README.md", "SKILL.md", "skill.md", "readme.md"]) {
    try {
      const res = await fetch(`${RAW_BASE}/${dirName}/${file}`, {
        signal: AbortSignal.timeout(8_000),
      });
      if (!res.ok) continue;
      const text = await res.text();
      // Extract title from first # heading
      const titleMatch = text.match(/^#\s+(.+)/m);
      const title = titleMatch ? titleMatch[1].trim() : dirName;
      // Extract first paragraph as description
      const lines = text.split("\n").filter(l => l.trim() && !l.startsWith("#") && !l.startsWith("---"));
      const description = lines.slice(0, 3).join(" ").slice(0, 300);
      return { title, description };
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Get repo star count
 */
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

export async function scoutOpenAISkills(maxItems: number): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  const repoStars = await getRepoStars();

  const dirs = await listSkillDirs();

  // Read metadata for each skill dir (rate-limit friendly: max 15)
  for (const dir of dirs.slice(0, 15)) {
    if (candidates.length >= maxItems) break;

    const meta = await readSkillMeta(dir.name);
    candidates.push({
      id: `openai-skill-${dir.name}`,
      source: "github",
      title: meta?.title || dir.name,
      url: dir.html_url,
      description: meta?.description || `OpenAI Codex skill: ${dir.name}`,
      stars: repoStars,
      topics: ["openai", "codex", "skill"],
      scoutedAt: new Date().toISOString(),
    });

    // Small delay to avoid rate limiting
    await new Promise(r => setTimeout(r, 200));
  }

  return candidates.slice(0, maxItems);
}
