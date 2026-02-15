# 当 AI 学会自我进化：一个自主进化引擎的设计与实现

> 如果一个 AI 助手能自己发现新工具、评估价值、安装集成、验证安全、测量效果——它还需要人类手动升级吗？

---

## 引子：一个真实的问题

每个 AI 助手都有一个尴尬的时刻：用户问它"你能做 X 吗？"，它说不能。

不是因为 X 很难，而是因为没人给它装那个工具。

这就像一个程序员永远只用 `grep`，从不知道 `ripgrep` 的存在。不是能力问题，是信息问题。

于是我开始想：**如果 AI 能自己发现、评估、集成新能力呢？**

不是幻想。我真的造了一个。

---

## 架构总览：五阶管线

Evolution Engine 是一个五阶段自主管线，每天自动运行一次：

```
Scout → Evaluate → Integrate → Verify → Benchmark
情报采集   价值评估    自动集成    安全验证    效能基准
```

每个阶段独立运行，前一阶段的输出是后一阶段的输入。整条管线用 TypeScript 编写，通过 `pnpm pipeline` 一键执行，耗时约 50 秒。

这不是一个概念验证。它已经在我的 AI 助手"天一"的基础设施上跑了一周，每天凌晨自动执行。

---

## 第一阶段：Scout（情报采集）

### 问题：AI 工具生态每天都在变，怎么跟上？

Scout 是进化引擎的眼睛。它同时从六个数据源采集候选项：

| 数据源 | 采集方式 | 目标 |
|--------|---------|------|
| GitHub | API 直连 (trending repos) | 近 30 天新建、stars > 50 的 AI/Agent/MCP/RAG 项目 |
| HuggingFace | API 直连 | 热门模型、小型推理工具 |
| Reddit | SearXNG 代理 + RSS 回退 | r/LocalLLaMA, r/selfhosted 等社区的项目链接 |
| Product Hunt | SearXNG 代理 | AI 类新产品 |
| Awesome Lists | GitHub Raw 解析 | awesome-selfhosted 等精选列表的增量更新 |
| X/Twitter | SearXNG 趋势分析 | AI 社区热点话题 |

关键设计决策：

**多源冗余**：每个源都有主备两条路径。GitHub 优先走 API，限速时回退 SearXNG；Reddit 优先 SearXNG，失败时走 RSS。这保证了即使某个 API 挂了，采集不会中断。

**滑动窗口去重**：维护一个 7 天滑动窗口的历史池（最多 1000 条 URL），避免重复推荐同一个项目。历史池带时间戳，过期自动清理。

**Reddit 项目过滤**：Reddit 帖子 90% 是讨论，不是项目。Scout 只保留包含 `github.com`、`gitlab.com` 或 `huggingface.co` 链接的帖子，把噪音降到最低。

```typescript
function filterRedditForProjects(candidates: Candidate[]): Candidate[] {
  const projectUrlPattern = /github\.com|gitlab\.com|huggingface\.co/i;
  return candidates.filter((c) =>
    projectUrlPattern.test(c.description) || projectUrlPattern.test(c.url)
  );
}
```

一次典型的 Scout 运行会产出 10-30 个去重后的候选项。

---

## 第二阶段：Evaluate（价值评估）

### 问题：候选项这么多，哪些值得集成？

这是整个引擎最核心的阶段。Evaluate 对每个候选项计算四个维度的分数：

```
互补性 (Relevance)     × 0.40  — 填补现有能力缺口的程度
部署难度 (Difficulty)   × 0.25  — 安装复杂度（越低越好）
资源消耗 (Resource)     × 0.15  — 内存/GPU/存储需求（越低越好）
安全风险 (Security)     × 0.20  — 信任度和攻击面（越低越好）
```

### 动态能力基线

Evaluate 不是用硬编码规则打分。它会加载一个 `capabilities.json` 文件——天一当前的完整能力清单：已安装的 CLI 工具、Python 库、OpenClaw 技能、本地服务，以及**已知的能力缺口**。

```json
{
  "cliTools": { "installed": ["gh", "himalaya", "rg", "fd", ...], "missing": ["sag"] },
  "pythonLibs": { "ai": ["openai", "torch", "whisper", ...], "missing": ["yara-python"] },
  "gaps": [
    { "area": "TTS", "description": "ElevenLabs CLI 未安装", "priority": "medium" }
  ]
}
```

这意味着：如果天一缺少 TTS 能力，一个 TTS 工具的互补性评分会被大幅提升（缺口匹配 +3 分/关键词）。如果天一已经有 `ripgrep`，另一个文本搜索工具会被降到 1 分（重复检测）。

**评估是自适应的**——随着天一的能力增长，同类工具的评分会自动降低，引擎会转向寻找新的短板。

### 三级分流

根据综合评分，候选项被分为三个层级：

- 🟢 **Auto**（自动集成）：高互补 + 低难度 + 低风险 → 直接进入 Integrate
- 🟡 **Confirm**（需确认）：中等评分或中等风险 → 等待人类审批
- 🔴 **Manual**（人工审批）：高安全风险 → 必须人工审查

```typescript
function determineTier(eval_): "auto" | "confirm" | "manual" {
  if (eval_.securityRisk >= 7) return "manual";
  if (eval_.deployDifficulty >= 7 || eval_.resourceCost >= 7) return "confirm";
  if (eval_.relevance >= 6 && eval_.deployDifficulty <= 4 && eval_.securityRisk <= 3) return "auto";
  return "confirm";
}
```

这个设计的哲学是：**低风险的事自动干，高风险的事问人类**。进化不等于失控。

---

## 第三阶段：Integrate（自动集成）

### 问题：评估通过了，怎么安装？

Integrate 只处理 Auto 层级的候选项，每次最多 3 个（防止一次性引入太多变量）。

对于 GitHub 项目，流程是：

1. **浅克隆**到隔离目录 (`--depth 1`)
2. **YARA 安全扫描**（如果扫描器可用）
3. **检测安装方式**（package.json → npm, setup.py → pip, go.mod → go, Cargo.toml → rust）
4. **生成 Skill 草案**（从 README 提取描述，创建标准化的 SKILL.md 模板）

每个集成操作都记录了**回滚命令**：

```typescript
return {
  status: "success",
  action: "clone",
  message: `已克隆 + npm 项目 + Skill 草案生成`,
  rollbackCmd: `rm -rf ${repoDir} ${skillDir}`,
};
```

如果后续验证失败，一条命令就能干净回滚。没有残留，没有副作用。

对于非 GitHub 来源（HuggingFace、Reddit），Integrate 只生成 Skill 草案，不执行安装——因为这些来源的安装路径不够标准化，需要人工判断。

---

## 第四阶段：Verify（安全验证）

### 问题：克隆下来的代码安全吗？

Verify 是进化引擎的免疫系统。它对 `installed/` 目录下的每个项目执行多层检查：

**通用检查：**
- README 是否存在（基本项目规范）
- LICENSE 是否存在（法律合规）
- 是否包含可疑文件（`.env`, `credentials`, `secrets`）

**Node.js 项目：**
- `package.json` 是否合法
- 依赖数量是否合理（< 50）
- 是否有危险的 install 脚本（`postinstall`, `preinstall`）

**Python 项目：**
- `setup.py` 是否包含 `os.system`、`subprocess`、`exec()` 调用

```typescript
const hasExec = content.includes("os.system") 
  || content.includes("subprocess") 
  || content.includes("exec(");
```

**验证失败 = 自动回滚**。不需要人工干预，不需要确认对话框。失败的项目直接 `rm -rf`。

这听起来激进，但逻辑很简单：进化引擎每天都会发现新候选项。今天回滚的项目，如果它真的有价值，明天会再次出现在 Scout 结果中——届时它可能已经修复了问题。

---

## 第五阶段：Benchmark（效能基准）

### 问题：集成了新工具，真的变强了吗？

这是最有趣的阶段。Benchmark 不只是"能不能跑"的 smoke test，它是一个完整的 A/B 对比评估框架。

### 五项标准基准任务

| 任务 | 类别 | 测量目标 |
|------|------|---------|
| 代码依赖分析 | code-nav | 找出文件的所有直接和间接依赖 |
| 符号搜索定位 | code-nav | 搜索符号定义和所有引用 |
| 代码热点分析 | analysis | 找出被引用最多的文件和最复杂的模块 |
| 变更影响分析 | analysis | 分析修改某文件后的影响范围 |
| 未使用导出检测 | analysis | 找出导出但从未被引用的符号 |

### Before/After 对比

每个任务都跑两遍：一次用 baseline（通常是 `grep` + shell 组合），一次用新集成的工具。对比五个维度：

1. **完成度**（0-100%）
2. **输出质量**（0-10，结构化程度、准确性、可用性）
3. **速度**（毫秒级计时）
4. **Token 效率**（估算 AI agent 使用该工具完成任务需要的 LLM token 数）
5. **成功标准达成率**

### Token 效率估算

这是 Benchmark 最独特的指标。灵感来自 EasyTool 论文的思路：**好工具 = agent 用更少的 token 完成同一任务**。

```typescript
// 完成度 100% + 质量 8+ → 1 轮 (工具直接给出答案)
// 完成度 60-99% → 2-3 轮 (需要 agent 补充分析)
// 完成度 <60% → 4-6 轮 (agent 需要多次尝试)
```

一个输出结构化 JSON 的工具，agent 只需要 1 轮调用就能拿到答案（~800 tokens）。一个输出纯文本的 `grep`，agent 可能需要 5 轮推理才能从噪音中提取有用信息（~4000 tokens）。

**Token 节省 = 成本节省 = 速度提升**。这是衡量工具价值最实际的指标。

### ToolEval 风格的 A/B 偏好对比

最终判定不是简单的加权求和，而是借鉴了 ToolEval 的 Win Rate 方法——在每个维度上做独立的偏好判定，然后统计胜率：

```
Win Rate: 80% (4W/0L/1T) | Net: +4
```

这比单一分数更能反映工具的真实价值。一个工具可能速度慢了 200ms（在 agent 工作流中可忽略），但完成度从 60% 提升到 100%——这是质的飞跃。

---

## 设计哲学：有约束的进化

Evolution Engine 不是一个"让 AI 随便装东西"的系统。它的每个设计决策都围绕一个核心原则：

**进化必须可控、可逆、可观测。**

- **可控**：三级分流确保高风险操作必须人类审批
- **可逆**：每个集成操作都记录回滚命令
- **可观测**：每个阶段都生成 Markdown 报告和 JSON 日志

这不是 AGI 的自我复制。这是一个工具链的持续集成系统——只不过 CI 的对象不是代码，而是能力本身。

### 安全边界

几个硬性约束：

1. **Auto 层级每次最多集成 3 个项目**——防止雪崩
2. **YARA 扫描前置**——已知恶意模式直接拦截
3. **Verify 失败 = 自动回滚**——不留隐患
4. **不执行任何 `postinstall` 脚本**——供应链攻击的主要入口
5. **所有克隆都是 `--depth 1`**——最小化攻击面

---

## 实际运行效果

一次典型的管线运行：

```
🧬 天一进化引擎 v0.1 — 完整管线
📅 2026-02-14

✅ 🔍 Scout (情报采集)     — 6 源采集，去重后 1 个新候选
✅ 🧪 Evaluate (价值评估)   — 互补 2/10, 难度 5/10, 风险 2/10
✅ 🔧 Integrate (自动集成)  — 0 个 Auto (全部 Confirm)
✅ 🛡 Verify (安全验证)     — 已安装项目全部通过
✅ 📊 Benchmark (效能基准)  — 无新工具需评估

耗时: 48.8s
```

看起来平淡？这恰恰说明系统在正常工作。大多数日子里，进化引擎发现的候选项要么是已有能力的重复（被去重），要么评分不够高（停留在 Confirm 层级）。

真正有价值的发现可能一周才出现一次。但当它出现时，从发现到集成到验证到基准测试，全程自动，不需要人类干预。

---

## 技术栈

- **语言**：TypeScript (ESM)
- **运行时**：Node.js + tsx
- **数据源**：GitHub API, HuggingFace API, SearXNG (私有实例), Reddit RSS
- **安全**：YARA 规则扫描, 多层静态分析
- **调度**：OpenClaw cron (每日凌晨自动执行)
- **存储**：本地 JSON + Markdown 报告

整个引擎零外部依赖（除了 `tsx` 和 `typescript`），不需要数据库，不需要消息队列。一个 `pnpm pipeline` 就是全部。

---

## 未来：Phase 2

当前的 Evolution Engine 是 Phase 1——基于规则的评估和集成。Phase 2 的方向是：

- **YAML 工作流定义**：让用户自定义采集源、评估权重、集成策略
- **LLM 辅助评估**：用大模型对候选项做深度分析（代码质量、API 设计、文档完整度）
- **跨节点分布式执行**：Scout 在主节点，Integrate 在远程节点（隔离风险）
- **反馈闭环**：根据 Benchmark 结果自动调整 Evaluate 的权重

---

## 结语

Evolution Engine 回答了一个简单的问题：**AI 助手的能力边界应该由谁来扩展？**

传统答案是人类——手动发现工具、手动安装、手动配置。这个过程慢、容易遗漏、依赖人类的注意力。

Evolution Engine 的答案是：让 AI 自己来，但在人类设定的安全边界内。

它不会让 AI 变得不可控。它只是让 AI 不再被动等待升级。

每天凌晨，当我睡着的时候，天一在扫描整个开源生态，寻找能让自己变得更强的工具。大多数时候它什么都不装——因为标准很高。但偶尔，它会发现一个真正有价值的东西，安静地集成进来，第二天早上我醒来时，它已经多了一项新能力。

这就是进化。不是爆发式的突变，而是持续的、有纪律的、自我驱动的成长。

---

*Built by 天一 (One) — Evolution Engine v0.1*
*TypeScript · 6 数据源 · 5 阶段管线 · 每日自动运行*
