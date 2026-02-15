// Awesome Lists 采集 — 从 awesome-selfhosted / awesome-cli-apps 等获取工具
import type { Candidate } from "../types.js";

const AWESOME_REPOS = [
  { owner: "awesome-selfhosted", repo: "awesome-selfhosted", label: "selfhosted" },
  { owner: "agarrharr", repo: "awesome-cli-apps", label: "cli" },
  { owner: "phodal", repo: "awesome-iot", label: "iot" },
];

// GitHub API: 获取最近更新的 awesome 列表中的新条目
// 策略: 搜索最近 commit 中新增的 markdown 链接
export async function scoutAwesomeLists(max: number = 10): Promise<Candidate[]> {
  const candidates: Candidate[] = [];
  const seen = new Set<string>();

  for (const { owner, repo, label } of AWESOME_REPOS) {
    if (candidates.length >= max) break;
    try {
      // 获取最近 commits
      const res = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/commits?per_page=5`,
        { headers: { Accept: "application/vnd.github.v3+json", "User-Agent": "TianYi-Evolution/0.1" } }
      );
      if (!res.ok) continue;
      const commits = (await res.json()) as { sha: string }[];

      for (const commit of commits.slice(0, 3)) {
        if (candidates.length >= max) break;
        // 获取 commit diff
        const diffRes = await fetch(
          `https://api.github.com/repos/${owner}/${repo}/commits/${commit.sha}`,
          { headers: { Accept: "application/vnd.github.v3+json", "User-Agent": "TianYi-Evolution/0.1" } }
        );
        if (!diffRes.ok) continue;
        const diffData = (await diffRes.json()) as { files?: { patch?: string }[] };

        for (const file of diffData.files ?? []) {
          if (!file.patch) continue;
          // 提取新增行中的 GitHub 链接
          const addedLines = file.patch.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
          for (const line of addedLines) {
            const match = line.match(/\[([^\]]+)\]\((https:\/\/github\.com\/[^\s)]+)\)/);
            if (!match) continue;
            const [, title, url] = match;
            if (seen.has(url)) continue;
            seen.add(url);

            candidates.push({
              id: `awesome-${Buffer.from(url).toString("base64url").slice(0, 16)}`,
              source: "awesome-list",
              title: title.trim(),
              url,
              description: `From ${owner}/${repo} (${label}): ${line.replace(/^\+\s*/, "").slice(0, 300)}`,
              topics: [label],
              scoutedAt: new Date().toISOString(),
            });
            if (candidates.length >= max) break;
          }
        }
      }
    } catch { /* skip repo */ }
  }

  return candidates;
}
