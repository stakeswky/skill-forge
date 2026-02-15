// evolution-engine/src/verify.ts
// 验证引擎 — 对已集成项目进行 smoke test + 回滚

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "fs";
import { join } from "path";
import { execSync } from "child_process";

const DATA_DIR = "/Volumes/data/openclaw/evolution-engine/data";
const INSTALL_DIR = "/Volumes/data/openclaw/evolution-engine/installed";
const LOG_DIR = "/Volumes/data/openclaw/evolution-engine/logs";

interface VerifyResult {
  name: string;
  path: string;
  checks: CheckResult[];
  passed: boolean;
  timestamp: string;
  rolledBack: boolean;
}

interface CheckResult {
  name: string;
  passed: boolean;
  output: string;
}

function run(cmd: string, cwd?: string, timeout = 30_000): { ok: boolean; output: string } {
  try {
    const out = execSync(cmd, { cwd, timeout, encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] }).trim();
    return { ok: true, output: out };
  } catch (e: any) {
    return { ok: false, output: e.stderr?.toString() || e.message || "unknown error" };
  }
}

/**
 * 检查仓库基本健康度
 */
function checkRepoHealth(dir: string): CheckResult[] {
  const checks: CheckResult[] = [];

  // 1. README 存在
  const hasReadme = existsSync(join(dir, "README.md")) || existsSync(join(dir, "readme.md"));
  checks.push({ name: "README exists", passed: hasReadme, output: hasReadme ? "found" : "missing" });

  // 2. LICENSE 存在
  const hasLicense = existsSync(join(dir, "LICENSE")) || existsSync(join(dir, "LICENSE.md")) || existsSync(join(dir, "LICENCE"));
  checks.push({ name: "LICENSE exists", passed: hasLicense, output: hasLicense ? "found" : "missing (⚠️)" });

  // 3. 无可疑文件 (排除 node_modules/vendor 等依赖目录)
  const suspicious = [".env", "credentials", "secrets"];
  const ignoreDirs = ["node_modules", "vendor", ".git", "__pycache__", "dist"];
  const files = readdirSync(dir, { recursive: true, encoding: "utf-8" }) as string[];
  const found = files.filter((f) => {
    const lower = f.toLowerCase();
    if (ignoreDirs.some((d) => lower.includes(`${d}/`) || lower.startsWith(`${d}/`))) return false;
    return suspicious.some((s) => lower.includes(s));
  });
  checks.push({
    name: "No suspicious files",
    passed: found.length === 0,
    output: found.length > 0 ? `Found: ${found.join(", ")}` : "clean",
  });

  return checks;
}

/**
 * 检查 Node.js 项目
 */
function checkNodeProject(dir: string): CheckResult[] {
  const checks: CheckResult[] = [];
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return checks;

  // 解析 package.json
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
    checks.push({ name: "package.json valid", passed: true, output: `${pkg.name}@${pkg.version || "?"}` });

    // 检查依赖数量 (过多依赖 = 风险)
    const depCount = Object.keys(pkg.dependencies || {}).length + Object.keys(pkg.devDependencies || {}).length;
    checks.push({
      name: "Dependency count",
      passed: depCount < 50,
      output: `${depCount} deps ${depCount >= 50 ? "(⚠️ heavy)" : ""}`,
    });

    // 检查是否有 postinstall 脚本 (安全风险)
    const scripts = pkg.scripts || {};
    const dangerousScripts = ["postinstall", "preinstall", "install"].filter((s) => scripts[s]);
    checks.push({
      name: "No dangerous install scripts",
      passed: dangerousScripts.length === 0,
      output: dangerousScripts.length > 0 ? `⚠️ Found: ${dangerousScripts.join(", ")}` : "clean",
    });
  } catch {
    checks.push({ name: "package.json valid", passed: false, output: "parse error" });
  }

  return checks;
}

/**
 * 检查 Python 项目
 */
function checkPythonProject(dir: string): CheckResult[] {
  const checks: CheckResult[] = [];

  if (existsSync(join(dir, "pyproject.toml"))) {
    checks.push({ name: "pyproject.toml exists", passed: true, output: "found" });
  } else if (existsSync(join(dir, "setup.py"))) {
    // setup.py 可能包含任意代码
    const content = readFileSync(join(dir, "setup.py"), "utf-8");
    const hasExec = content.includes("os.system") || content.includes("subprocess") || content.includes("exec(");
    checks.push({
      name: "setup.py safety",
      passed: !hasExec,
      output: hasExec ? "⚠️ Contains exec/subprocess calls" : "clean",
    });
  }

  return checks;
}

/**
 * 对单个已安装项目执行验证
 */
function verifyProject(name: string, dir: string): VerifyResult {
  console.log(`  🔍 ${name}`);
  const checks: CheckResult[] = [];

  // 基础健康检查
  checks.push(...checkRepoHealth(dir));

  // 语言特定检查
  if (existsSync(join(dir, "package.json"))) {
    checks.push(...checkNodeProject(dir));
  }
  if (existsSync(join(dir, "setup.py")) || existsSync(join(dir, "pyproject.toml"))) {
    checks.push(...checkPythonProject(dir));
  }

  const passed = checks.every((c) => c.passed);
  let rolledBack = false;

  // 如果验证失败，自动回滚
  if (!passed) {
    console.log(`  ❌ 验证失败，回滚: rm -rf ${dir}`);
    const { ok } = run(`rm -rf "${dir}"`);
    rolledBack = ok;
  }

  return {
    name,
    path: dir,
    checks,
    passed,
    timestamp: new Date().toISOString(),
    rolledBack,
  };
}

async function main() {
  const dateStr = new Date().toISOString().slice(0, 10);

  console.log(`🛡 Verify Engine — ${dateStr}`);
  console.log("");

  mkdirSync(LOG_DIR, { recursive: true });

  // 扫描已安装目录
  if (!existsSync(INSTALL_DIR)) {
    console.log("  没有已安装的项目，跳过验证");
    return;
  }

  const projects = readdirSync(INSTALL_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  if (projects.length === 0) {
    console.log("  没有已安装的项目，跳过验证");
    return;
  }

  console.log(`  发现 ${projects.length} 个已安装项目`);
  console.log("");

  const results: VerifyResult[] = [];

  for (const name of projects) {
    const dir = join(INSTALL_DIR, name);
    const result = verifyProject(name, dir);
    results.push(result);

    const icon = result.passed ? "✅" : result.rolledBack ? "🔄" : "❌";
    for (const c of result.checks) {
      console.log(`    ${c.passed ? "✓" : "✗"} ${c.name}: ${c.output}`);
    }
    console.log(`  ${icon} ${result.passed ? "通过" : "未通过" + (result.rolledBack ? " (已回滚)" : "")}`);
    console.log("");
  }

  // 保存结果
  const outFile = join(LOG_DIR, `verify-${dateStr}.json`);
  writeFileSync(outFile, JSON.stringify(results, null, 2));

  const md = generateVerifyReport(results, dateStr);
  writeFileSync(join(LOG_DIR, `verify-${dateStr}.md`), md);

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`✅ 验证完成: ${passed} 通过, ${failed} 失败/回滚`);
}

function generateVerifyReport(results: VerifyResult[], date: string): string {
  const lines = [
    `# 🛡 验证报告 — ${date}`,
    "",
    `项目数: ${results.length} | 通过: ${results.filter((r) => r.passed).length} | 失败: ${results.filter((r) => !r.passed).length}`,
    "",
  ];

  for (const r of results) {
    const icon = r.passed ? "✅" : "❌";
    lines.push(`## ${icon} ${r.name}`);
    lines.push(`路径: ${r.path}`);
    lines.push("");
    for (const c of r.checks) {
      lines.push(`- ${c.passed ? "✓" : "✗"} **${c.name}**: ${c.output}`);
    }
    if (r.rolledBack) lines.push("", "⚠️ 已自动回滚");
    lines.push("");
  }

  lines.push("---", `*Generated by 天一 Evolution Engine v0.1*`);
  return lines.join("\n");
}

main().catch((e) => {
  console.error("❌ Verify 失败:", e);
  process.exit(1);
});
