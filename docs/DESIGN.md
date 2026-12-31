# 设计与实现记录

本文记录 `dsh-advisor-seat` 的形态、使用的公开扩展点、持久化与转写取舍。实现以 **DSH 0.4.1-alpha.1** 为主要验证基线，并在 **DSH 0.4.0-rc.2** 的 Desktop profile 上实机确认；兼容范围声明与实测情况见 [README](../README.md)。

## 1. 形态

一个 bundle 包，同时提供 Host 半与 Web Client 半：

- `cordis.patch.yml` 插入一行 Host 插件 `dsh-advisor-seat`：工具、`/advisor` 命令、system prompt 策略段、会话投影、用量与团队联动都注册在这一行里。
- `dsh.client` 声明 Web Client 半 `client-dist/client.js`，向模型菜单与 `/advisor` 选择器贡献 UI。

不复制任何现有 preset 树，只插入自己的 Host 行。

## 2. Host 侧扩展点

| 用途 | 扩展点 |
|---|---|
| 工具 | `ctx.tools.register(defineTool({...}))`，参数与输出 schema 由 `defineTool` 声明 |
| 单次模型调用 | `ctx.llm.stream(GenerateOptions)`；能力查询用 `ctx.llm.resolveModelInfo(...)` |
| 策略段 | `ctx.systemPrompt.section({ name, order, text, interpolate })` |
| 斜杠命令 | `ctx.commands.register({ name, description, input, handler })`；执行 `ctx.commands.execute(agent, line, attachments, signal)` |
| 会话派生状态 | `ctx.sessionProjections.register(ProjectionDefinition)`；返回可等待的 Handle，状态注册进 `ctx.sessionData` |
| 团队开关 | `ctx.agentTeams.isEnabled(agent)` / `ctx.agentTeams.setEnabled(agent, enabled, signal)`（可选服务） |

`agentTeams` 不在 `inject` 中：profile 没有团队服务时插件仍可加载，团队联动降级为提示。

### Agent Mode（PTC）与 Native

DSH 0.4.1 的 Web/Desktop/headless 默认使用 Agent Mode（`ptc`）：PTC 工具注册表只允许模型直接调用 `run_code`，其他工具必须在其程序内通过生成的 TypeScript SDK（`tools.<name>`）调用。插件仍然只通过 `ctx.tools.register(...)` 注册一次 `consult_advisor`；PTC 根会把它作为绑定暴露为 `tools.consult_advisor`，因此同一定义在两种工具模式下都可用：

- **Agent Mode（PTC）**：模型在 `run_code` 程序中调用 `tools.consult_advisor({})`；`ADVISOR_POLICY` 明确提示这种调用方式。
- **Native / Legacy**：`consult_advisor` 直接出现在模型工具列表中，模型直接调用。

插件不切换 root registry，也不强制会话模式；模型是否咨询由模型自己决定。

## 3. 持久化：标准 command 事件 + 侧车

**选择**：顾问的启用状态与模型选择折叠标准 `command/run` + `command/done` 事件（`/advisor` 命令自身的生命周期）；「进入顾问前的团队状态」存侧车 `$DSH_HOME/state/advisor-seat/<sessionId>.json`；用量另存 `<sessionId>.usage.jsonl`。

理由：

1. DSH 会话格式是白名单事件，第三方插件不新增事件类型；`command/run` / `command/done` 是标准事件，且携带 `/advisor` 的原始参数文本，足以恢复选择。
2. 「重启或恢复后保持」由 DSH 自己的日志回放保证，不依赖插件内存；投影只做纯 fold，加载时没有副作用（不会改团队）。
3. `teamBefore` 不是用户输入的一部分，放进命令参数会污染日志语义，因此放侧车；它只在 enable → disable 之间需要，丢失时降级为「不动团队」，不会误关用户手动开启的团队。

`command/done` 的 `kind` 必须为 `success` 才应用状态，因此 handler 返回 error 时不会留下半开状态。

## 4. 状态机

```text
off --/advisor on <provider> <model> [effort]--> on
on  --/advisor off--> off
on  --/advisor on（换模型）--> on（团队不变）
```

- **enable**：若当前是 off，先把 `teamBefore = agentTeams.isEnabled(agent)` 写入侧车；再按 `teamSync` 调 `setEnabled(agent, true)`，失败只提示、不阻断；命令返回 success 后投影落下开启状态。
- **disable**：读侧车；`teamBefore === false` 才把团队设回 `false`（`teamBefore === true` 保持开启，缺失则不动团队）；随后清空侧车并落下关闭状态。
- **用户手动关团队**：插件不监听、不纠正。
- **会话恢复**：投影回放日志得到状态；不触碰团队。

## 5. 转写

`session.deriveMessages()` 得到模型历史，转写规则如下：

1. 丢弃 developer 消息；system prompt 参考资料取自 `session.deriveMessages()` 中的全部 `role === 'system'` 消息，按 DSH 的 `system/message` 章节规则折叠：后续消息只携带 `source.sections` 增量（`contentIndex` 指向真实文本，`noticeIndex` / 未引用块是替换或退役提示；`state: 'retired'` 删除章节；`reset` 清空重来；无 `sections` 的旧式整段提示替换当前值）。最终按 `order` 升序、同名按名称升序拼接，作为 `<system_prompt>` 参考资料引用。
2. 悬空 tool-call（包括发起本次咨询的自身调用）与孤儿 tool result 被丢弃；assistant 的可读 reasoning 保留在 `<prev_model_think>` 中，被隐藏或为空的文本写占位。
3. 使用包裹标签 `<transcript>` / `<system_prompt>` / `<user>` / `<assistant>` / `<tool_call>` / `<tool_result>` / `<prev_model_think>`；引用内容中的闭合标签与属性做转义，防止伪造转写。
4. 图片只处理 user 与 tool result 中的 image 块。顾问模型能收图（`ctx.llm.resolveModelInfo().inputModalities` 含 `image` 且 `images: 'auto'`）时，写 `[image #n]` 标记并把原始图片块插入 content；否则写 `[image omitted]`；`offloaded` 图片仍占位；超过 `maxImages` 的写省略标记。
5. 预算：`maxTranscriptChars` 只计消息文本（system prompt 单独计算，不占该预算）；锚点是第一条 `source.kind === 'user'` 的消息，其前面的注入上下文只在预算允许时保留；最新消息永远保留（单条超预算也不丢，让 provider 报溢出）；省略处写入 `[N earlier messages omitted to fit the advisor's context window]`。
6. 发送形态：一条 user 消息，content 为 text/image 块序列；对于声明为纯文本的模型，DSH `LlmRuntime` 会做图片到文本的兜底投影。

## 6. 脱敏

只对发给顾问的**文本块**做替换（图片不做像素级脱敏）：

- `key=value` / `"key": "value"`（password/token/secret/api_key/...）→ 值替换为 `[redacted:secret]`，键名与引号保留；纯英文小写短词不误伤；
- `sk-…`、`ghp_/gho_/ghu_…`、`AKIA…`、`xoxb-…`、`Bearer …`；
- 长 hex（≥32）、长 base64/hex 风格串（≥40，要求含数字/符号或大小写混合，避免误伤英文长词）。

默认开启，`redaction: false` 可关闭。provider 错误文案在回给主模型前也会过一遍脱敏。

## 7. Client 侧

- **模型菜单行**：注册在 `conversation.input.model.options`（session 级 list slot）。渲染原生 `button[role="menuitem"]`，以便 DSH 模型菜单的 `↑/↓` 键盘导航能扫描到它；点击时先 `dismiss()` 关闭模型菜单，再通过共享 open store 打开选择器。状态来自 `useProjection('advisorSeat')` 的 wire view。
- **选择器（自绘浮层）**：`src/client/picker.jsx` 注册在 composer 的 `conversation.input.overlay` 槽（id `advisor-seat-picker`）。没有复用 `commandUi` 的 popupSelect 壳：实测两个入口都会把 popupSelect 内容叠在 composer/工具条上且缺少卡片底，定位与宿主菜单冲突。自绘卡片使用内联几何（`position: absolute; bottom: calc(100% + 4px); left: 0; right: 0; z-index: 100`）与不透明主题表面 `--dsw-alias-bg-layer-1`，带边框、阴影与兜底色；自行处理搜索过滤、分组、`↑/↓`、`Enter`/`Tab`、`Esc`、外部点击关闭、加载/失败/重试与 `✓` 选中标记。打开时自动聚焦搜索框，选中成功后关闭并恢复 composer 焦点，失败则留在卡片内显示。
- **命令入口**：裸 `/advisor` 用 `commandUi.decorate({ name: 'advisor', ui: { kind: 'action', run: session => openPicker(session.sessionId) } })`；action decoration 会消费裸命令 token 并运行客户端回调。带参数（`on|off|status ...`）仍走 Host 命令，不经过装饰。两个入口写入同一个 open store，因此打开的是同一张选择器卡片。
- **提交**：选中行后调用 `remote.commands.execute(sessionId, '/advisor on <provider> <model> [effort]', [])`（或 `/advisor off`），由 Host handler 落状态、同步团队并写标准命令事件；失败在卡片内显示错误。
- **模型目录**：通过 `remote.models.catalog()` 读取，注入键为 `remote:models`（命令执行注入键为 `remote:commands`）；返回结构为 `{ groups: [{ id, name, models: [{ id, name, reasoning: { efforts, defaultEffort } }] }] }`。属性访问仍是 `ctx.remote.models` / `ctx.remote.commands`。
- 选择器把「实际生效的推理档」标为 active：`current.effort ?? model.reasoning.defaultEffort`。
- 不引入任何 Harness Client 包作为模块依赖：浏览器侧只 `require('react')` / `react/jsx-runtime`（模块表基线项，React 19）。模型菜单的原生 detail pane 未接入，以让两个入口共用同一套选择与交互。

## 8. 与 MiniMax advisor 的行为对照

设计时参考了 MiniMax Code（MIT）公开的 advisor 实现（见 [NOTICE](../NOTICE)），只做行为对照，没有复制代码。主要取舍：

| 方面 | MiniMax advisor | 本插件 | 取舍原因 |
|---|---|---|---|
| 全局开关 / 新会话默认 | 有全局开关与新会话默认 advisor | 只做会话级；新会话默认关 | 顾问必须先有明确的模型选择，插件不替用户挑模型 |
| 主动审阅 | 支持 `proactive` 与按步数触发 | 只做按需工具调用 | 明确的范围选择；避免额外 token 消耗与打断 |
| 捕获时机 | 在 `before_tool_call` 冻结主模型即将发出的请求 | 执行时读取 `session.deriveMessages()` | DSH 插件没有等价的 prepared-request 公开钩子；悬空调用按规则清理 |
| 主模型是否收图 | 主模型与顾问模型都支持图才转发 | 只看顾问模型能力 | 让「开放识图」不依赖主模型能力 |
| 预算 | 按模型 token 上限计算 | `maxTranscriptChars` 字符预算；system prompt 单列 | 实现简单、行为可预期；代价是字符与 token 的换算不精确 |
| 图片上限 | 无显式张数上限 | `maxImages` 默认 12 | 防止一次咨询发送过多图片 |
| 重试 | 有 `maxRetries` | 不做自动重试 | 顾问是第二意见，失败文案直接返回更可控 |
| 单次时限 | 固定 5 分钟 | `timeoutMs` 默认 180 秒，可配 5 秒–30 分钟 | 按会话场景可调 |
| 选择粒度 | 模型 + effort + 独立 context window | provider / model / effort | 沿用 DSH 模型目录的粒度 |
| 工具常驻 | 仅开启时提供工具 | 工具常驻，关闭时拒绝执行并返回提示 | 保持工具目录/提示缓存稳定，模型始终知道顾问可用 |
| 输出结构 | Requirements / Risks / Earlier advice | Verdict + Requirements + Risks + Earlier advice | 先给结论，便于主模型快速决策 |

## 9. 模块解析与兼容性

第三方本地 bundle 的 `import '@deepseek-ai/dsh-tools'` 等必须在自身 `package.json` 的 `peerDependencies` 中逐名声明，DSH 才会把模块名解析到安装目录；否则会出现 `ERR_MODULE_NOT_FOUND`。本包当前声明：

```json
"engines": { "dsh": "^0.4.0-alpha.1 || ^0.4.1-alpha.1" },
"peerDependencies": {
  "@deepseek-ai/dsh-tools": "0.4.1-alpha.1",
  "@deepseek-ai/schemastery": "3.21.1-alpha.1"
}
```

- `engines.dsh` 决定插件兼容性；`peerDependencies` 用于运行时模块解析。运行时依赖由 DSH 安装提供，`lib/` 不打包这些模块。
- `devDependencies` 只有 `esbuild`（构建）与 `react`（JSX 运行时与 Client 契约校验）。
- 已在 DSH 0.4.1-alpha.1 的隔离实例中验证安装、激活、Agent Mode 下 `run_code` → `tools.consult_advisor({})`、开启/关闭与恢复、团队联动，以及 Web profile 的 Host 挂载、client 合成图与匿名 bundle 回读。
- `0.4.0-rc.2` 在 `engines.dsh` 范围内并已实机验证：该版本安装目录提供 `@deepseek-ai/dsh-tools@0.4.0-rc.2` 与 `@deepseek-ai/schemastery@3.21.0`，peer 版本仍按 0.4.1-alpha.1 固定；`engines.dsh` 存在时 DSH 按它判定兼容性，peer 版本不一致只会在 pnpm 安装时产生提示。升级 DSH 后应重新构建并核对兼容性。

## 10. 已知限制

- 顾问选择器按「模型 × 推理档」展开成行，推理档多的模型会占多行；这是单层列表的取舍。
- 自绘选择器没有复用 DSH 的 popupSelect / MenuSurface，位置用内联几何固定在 composer 上方；若 DSH 调整 overlay 槽结构或主题变量，需要重新核对视觉与定位。
- `defaultEnabled` 被接受并校验，但当前无实际效果：顾问必须先选定模型。
- 用量统计是「计不清就 unknown」，不做估算；provider 不返回 usage 时显示 unknown。
- 团队联动在服务缺失、侧车保存失败、侧车丢失三个降级路径都只提示，不阻断。
- 图片能力依赖 provider 自报的 `inputModalities`；未知时按无图处理。真实 vision provider 的图片尺寸/格式限制未实测；图片不做像素级脱敏。
- `maxTranscriptChars` 是字符预算，system prompt 额外附加；两者都不做 token 级估算，因此超长时可能直接触发 provider 的上下文溢出（按失败文案处理）。
- 未实现：主动审阅、预算硬上限、咨询历史面板、把顾问做成独立子代理、自动重试。
- DSH 0.4.x 仍处于 alpha 阶段，插件依赖其公开扩展点；升级后如出现加载或 UI 异常，需要重新构建并核对 `npm run verify` 与临时 profile 行为。
