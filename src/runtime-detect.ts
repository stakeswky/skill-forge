// evolution-engine/src/runtime-detect.ts
// 真实运行时环境探测 — 检测本机实际能力而非关键词猜测

import { execSync } from "child_process";
import { existsSync, readFileSync } from "fs";
import { join } from "path";

export interface RuntimeEnv {
  os: string;           // darwin | linux | win32
  arch: string;         // arm64 | x64
  node: string | null;  // e.g. "25.4.0"
  python: string | null;
  rust: string | null;
  go: string | null;
  docker: boolean;
  pnpm: boolean;
  npm: boolean;
  pip: boolean;
  cargo: boolean;
  brew: boolean;
}

export interface CompatCheck {
  score: number;        // 0-10
  issues: string[];     // 不兼容原因
  warnings: string[];   // 可能的问题
}

let _env: RuntimeEnv | null = null;

function cmd(c: string): string | null {
  try {
    return execSync(c, { encoding: "utf-8", timeout: 5000, stdio: ["pipe", "pipe", "pipe"] }).trim();
  } catch { return null; }
}

function parseVersion(raw: string | null): string | null {
  if (!raw) return null;
  const m = raw.match(/(\d+\.\d+[\.\d]*)/);
  return m ? m[1] : null;
}

export function detectRuntime(): RuntimeEnv {
  if (_env) return _env;
  _env = {
    os: process.platform,
    arch: process.arch,
    node: parseVersion(cmd("node --version")),
    python: parseVersion(cmd("python3 --version")),
    rust: parseVersion(cmd("rustc --version")),
    go: parseVersion(cmd("go version")),
    docker: cmd("docker --version") !== null,
    pnpm: cmd("pnpm --version") !== null,
    npm: cmd("npm --version") !== null,
    pip: cmd("pip3 --version") !== null,
    cargo: cmd("cargo --version") !== null,
    brew: cmd("brew --version") !== null,
  };
  return _env;
}

/**
 * 解析 semver 主版本号
 */
function major(v: string): number {
  return parseInt(v.split(".")[0], 10) || 0;
}

/**
 * 对已克隆的仓库做真实兼容性检测
 */
export function checkRepoCompat(repoDir: string): CompatCheck {
  const env = detectRuntime();
  const issues: string[] = [];
  const warnings: string[] = [];
  let score = 7; // 基线: 假设大概率兼容

  // --- Node.js 项目 ---
  const pkgPath = join(repoDir, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));

      // engines 检查
      if (pkg.engines?.node) {
        const required = pkg.engines.node;
        if (!env.node) {
          issues.push(`需要 Node.js ${required}，但本机未安装`);
          score -= 4;
        } else {
          // 简单检查: 如果要求 >=18 而我们有 25，OK
          const reqMatch = required.match(/(\d+)/);
          if (reqMatch && major(env.node) < parseInt(reqMatch[1])) {
            issues.push(`需要 Node.js ${required}，本机 v${env.node}`);
            score -= 3;
          }
        }
      }

      // 包管理器
      if (pkg.packageManager?.startsWith("pnpm") && !env.pnpm) {
        warnings.push("项目使用 pnpm，本机未安装");
        score -= 1;
      }

      // 原生依赖检测 (常见需要编译的包)
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
      const nativePkgs = ["sharp", "canvas", "sqlite3", "better-sqlite3", "bcrypt", "node-gyp"];
      const foundNative = nativePkgs.filter(p => p in allDeps);
      if (foundNative.length > 0) {
        warnings.push(`含原生依赖: ${foundNative.join(", ")}（可能需要编译工具链）`);
        score -= 1;
      }

      // 平台限制
      if (pkg.os && !pkg.os.includes(env.os) && !pkg.os.includes("!win32")) {
        issues.push(`平台限制: ${JSON.stringify(pkg.os)}，本机 ${env.os}`);
        score -= 3;
      }

    } catch { /* parse error, skip */ }
  }

  // --- Python 项目 ---
  const pyprojectPath = join(repoDir, "pyproject.toml");
  const setupPath = join(repoDir, "setup.py");
  const requirementsPath = join(repoDir, "requirements.txt");

  if (existsSync(pyprojectPath) || existsSync(setupPath) || existsSync(requirementsPath)) {
    if (!env.python) {
      issues.push("Python 项目，但本机未安装 python3");
      score -= 4;
    } else if (!env.pip) {
      warnings.push("Python 项目，但 pip3 不可用");
      score -= 1;
    }

    // 检查 requires-python
    if (existsSync(pyprojectPath)) {
      try {
        const content = readFileSync(pyprojectPath, "utf-8");
        const m = content.match(/requires-python\s*=\s*"([^"]+)"/);
        if (m && env.python) {
          const req = m[1];
          const reqMatch = req.match(/(\d+)\.(\d+)/);
          if (reqMatch) {
            const [, reqMaj, reqMin] = reqMatch;
            const [envMaj, envMin] = env.python.split(".");
            if (parseInt(envMaj) < parseInt(reqMaj) ||
                (envMaj === reqMaj && parseInt(envMin) < parseInt(reqMin))) {
              issues.push(`需要 Python ${req}，本机 ${env.python}`);
              score -= 3;
            }
          }
        }
      } catch { /* ignore */ }
    }

    // GPU 依赖检测
    if (existsSync(requirementsPath)) {
      try {
        const reqs = readFileSync(requirementsPath, "utf-8").toLowerCase();
        if (reqs.includes("torch") || reqs.includes("tensorflow") || reqs.includes("jax")) {
          warnings.push("依赖 ML 框架 (torch/tf/jax)，可能需要 GPU 或大量内存");
          score -= 2;
        }
        if (reqs.includes("cuda") || reqs.includes("nvidia")) {
          issues.push("需要 CUDA/NVIDIA GPU");
          score -= 4;
        }
      } catch { /* ignore */ }
    }
  }

  // --- Rust 项目 ---
  const cargoPath = join(repoDir, "Cargo.toml");
  if (existsSync(cargoPath)) {
    if (!env.rust) {
      issues.push("Rust 项目，但本机未安装 rustc");
      score -= 4;
    } else if (!env.cargo) {
      issues.push("Rust 项目，但 cargo 不可用");
      score -= 4;
    } else {
      // 检查 rust-version
      try {
        const cargo = readFileSync(cargoPath, "utf-8");
        const m = cargo.match(/rust-version\s*=\s*"(\d+\.\d+[\.\d]*)"/);
        if (m) {
          const [reqMaj, reqMin] = m[1].split(".").map(Number);
          const [envMaj, envMin] = env.rust.split(".").map(Number);
          if (envMaj < reqMaj || (envMaj === reqMaj && envMin < reqMin)) {
            issues.push(`需要 Rust >=${m[1]}，本机 ${env.rust}`);
            score -= 3;
          }
        }
      } catch { /* ignore */ }
    }
  }

  // --- Go 项目 ---
  const goModPath = join(repoDir, "go.mod");
  if (existsSync(goModPath)) {
    if (!env.go) {
      issues.push("Go 项目，但本机未安装 go");
      score -= 4;
    } else {
      try {
        const gomod = readFileSync(goModPath, "utf-8");
        const m = gomod.match(/^go\s+(\d+\.\d+)/m);
        if (m) {
          const [reqMaj, reqMin] = m[1].split(".").map(Number);
          const [envMaj, envMin] = env.go.split(".").map(Number);
          if (envMaj < reqMaj || (envMaj === reqMaj && envMin < reqMin)) {
            warnings.push(`需要 Go >=${m[1]}，本机 ${env.go}`);
            score -= 2;
          }
        }
      } catch { /* ignore */ }
    }
  }

  // --- Docker 依赖 ---
  const dockerfilePath = join(repoDir, "Dockerfile");
  const composeFiles = ["docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml"];
  const needsDocker = existsSync(dockerfilePath) || composeFiles.some(f => existsSync(join(repoDir, f)));
  if (needsDocker && !env.docker) {
    warnings.push("包含 Docker 配置，但本机 Docker 不可用");
    score -= 1;
  }

  return {
    score: Math.max(0, Math.min(10, score)),
    issues,
    warnings,
  };
}

/**
 * 基于候选描述文本做轻量兼容性预判（未克隆时使用）
 */
export function checkTextCompat(text: string): CompatCheck {
  const env = detectRuntime();
  const lower = text.toLowerCase();
  const issues: string[] = [];
  const warnings: string[] = [];
  let score = 6; // 基线: 未知

  // 平台
  if (lower.includes("windows only") || lower.includes("windows-only")) {
    issues.push("仅支持 Windows"); score -= 5;
  }
  if (lower.includes("linux only") || lower.includes("linux-only")) {
    if (env.os !== "linux") { issues.push("仅支持 Linux"); score -= 3; }
  }

  // GPU
  if (lower.includes("cuda") || lower.includes("nvidia gpu")) {
    issues.push("需要 NVIDIA GPU"); score -= 4;
  }

  // 语言匹配
  const langMap: Record<string, boolean> = {
    "typescript": !!env.node, "javascript": !!env.node, "node": !!env.node,
    "python": !!env.python, "rust": !!env.rust, "go": !!env.go,
  };
  for (const [lang, available] of Object.entries(langMap)) {
    if (lower.includes(lang) && available) { score += 1; break; }
  }

  // 不兼容语言
  const badLangs = ["java ", "jvm", ".net", "c#", "dotnet", "php", "ruby"];
  for (const bl of badLangs) {
    if (lower.includes(bl)) { warnings.push(`使用 ${bl.trim()} 生态`); score -= 2; break; }
  }

  // 正向信号
  if (lower.includes("macos") || lower.includes("apple silicon") || lower.includes("arm64")) score += 1;
  if (lower.includes("cross-platform") || lower.includes("portable")) score += 1;
  if (lower.includes("no dependencies") || lower.includes("zero-dep")) score += 1;
  if (lower.includes("mcp") || lower.includes("openclaw") || lower.includes("skill")) score += 1;

  return {
    score: Math.max(0, Math.min(10, score)),
    issues,
    warnings,
  };
}
