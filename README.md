# SkillForge

AI skill auto-discovery, evaluation, and integration engine for [OpenClaw](https://github.com/openclaw/openclaw) agents.

SkillForge lets AI agents autonomously discover what capabilities they lack, search across multiple ecosystems for the best tools, evaluate compatibility and security, and integrate them as ready-to-use skills — all in one pipeline.

## Features

- **Multi-source discovery** — Scans 9+ sources simultaneously (GitHub, HuggingFace, Reddit, X/Twitter, ClawHub, OpenAI Skills, Claude Skills, Awesome Lists, Product Hunt)
- **Needs-driven search** — Agents declare capability gaps; Scout prioritizes filling them
- **Real runtime detection** — Checks actual local environment (Node/Python/Rust/Go versions, dependencies, platform constraints) instead of keyword guessing
- **Security gating** — YARA scanning + repo health checks + dangerous script detection
- **ClawHub-standard output** — Generates `skill.json` + `SKILL.md` ready for `clawhub publish`
- **Auto-tiering** — auto/confirm/manual classification based on risk and compatibility

## Quick Start

```bash
# Install dependencies
pnpm install

# Run full pipeline (scout → evaluate → integrate → verify → benchmark)
pnpm pipeline

# Or run individual stages
pnpm scout          # Discover candidates
pnpm evaluate       # Score and rank
pnpm integrate      # Auto-install top candidates
pnpm verify         # Security verification
```

## Needs-Driven Discovery

Declare what capabilities your agent lacks in `data/needs.json`:

```json
{
  "needs": [
    {
      "area": "video processing",
      "description": "Lightweight CLI for local video transcoding",
      "keywords": ["video transcoding", "ffmpeg wrapper", "video cli"],
      "priority": "medium"
    }
  ]
}
```

Scout will automatically search for tools matching these gaps, and matching candidates get bonus points during evaluation.

## Evaluation Dimensions

| Dimension | Weight | Description |
|-----------|--------|-------------|
| relevance | 30% | Complementarity with existing capabilities |
| compatibility | 25% | Real runtime detection (OS/arch/language/deps) |
| deployDifficulty | 20% | Installation complexity (lower = better) |
| securityRisk | 15% | Security signals (YARA + risk patterns) |
| resourceCost | 10% | Resource requirements (memory/GPU/disk) |

## Auto-Tiering

- **auto** 🟢 — High compatibility + low risk + high value → auto clone, scan, generate skill package
- **confirm** 🟡 — Medium risk or uncertain compatibility → needs human confirmation
- **manual** 🔴 — High risk or incompatible → needs manual review

## Runtime Detection

SkillForge detects your actual environment:

```
OS: darwin arm64
Node: 25.4.0 | Python: 3.14.3 | Rust: 1.93.1 | Go: 1.24.3
pnpm: ✓ | npm: ✓ | pip: ✓ | cargo: ✓ | brew: ✓ | docker: ✓
```

For cloned repos, it performs deep compatibility checks:
- `package.json` engines, native dependencies, install scripts
- `Cargo.toml` rust-version requirements
- `pyproject.toml` requires-python
- `go.mod` go version
- GPU/CUDA dependencies, platform restrictions

## Data Sources

| # | Source | Method | Fallback |
|---|--------|--------|----------|
| 1 | GitHub Trending | API | SearXNG |
| 2 | HuggingFace | API | SearXNG |
| 3 | Reddit | SearXNG | RSS API |
| 4 | Product Hunt | SearXNG | — |
| 5 | Awesome Lists | GitHub API | — |
| 6 | X/Twitter | SearXNG + Grok | — |
| 7 | ClawHub | API → HTML → CLI | 3-tier fallback |
| 8 | OpenAI Skills | GitHub API | — |
| 9 | Claude Skills | GitHub API | — |
| 🎯 | Needs-driven | SearXNG | — |

## Output Structure

```
data/
  scout-YYYY-MM-DD.json       # Raw candidates
  evaluated-YYYY-MM-DD.json   # Scored results
  needs.json                  # Capability gap declarations
  skill-drafts/
    <slug>/
      SKILL.md                # Skill documentation
      skill.json              # ClawHub manifest
logs/
  integrate-YYYY-MM-DD.json   # Integration logs
  verify-YYYY-MM-DD.json      # Verification logs
```

## Nightly Evolution

Combine with cron for autonomous overnight improvement:

```
23:00 → pnpm pipeline → discover + evaluate + integrate + verify
```

Wake up to a stronger agent.

## Publishing to ClawHub

Integrated skills can be published directly:

```bash
clawhub publish data/skill-drafts/<slug> --slug <slug> --version 0.1.0
```

## License

MIT
