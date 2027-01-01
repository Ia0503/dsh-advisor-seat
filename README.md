简体中文 | [English](README.en.md)

# dsh-advisor-seat（顾问席）

> 给 DeepSeek Harness 加一个**按需顾问**：主模型在关键决策点调用 `consult_advisor`，把当前会话交给用户指定的任意已配置模型（含推理档）审阅一次，拿回四段式第二意见。顾问是单次模型调用，不是子代理；没有工具、不执行动作、不能授权任何操作。
>
> 兼容版本：`engines.dsh: "^0.4.0-alpha.1 || ^0.4.1-alpha.1"`，覆盖 0.4.0 预发布（含 `0.4.0-rc.2`）与 0.4.1 预发布（含 `0.4.1-alpha.1`）。**本版已在 DSH 0.4.1-alpha.1 与 DSH 0.4.0-rc.2 上实测**：0.4.1-alpha.1 在真实进程中完成安装与全流程验证；0.4.0-rc.2 在 Desktop profile 上安装生效，并经用户实测确认功能正常。

## 1. 安装

仓库只保存源码；`lib/` 与 `client-dist/` 由 `npm run build` 生成，不入库。推送 `v*` tag 后，GitHub Actions（`.github/workflows/release.yml`）会构建、自检，并把 `dsh-advisor-seat-<版本>.tgz` 作为 GitHub Release 附件发布。

- **Release 附件（推荐）**：用 DSH 自带的 `dsh` CLI 安装指定的发布版本：

  ```powershell
  dsh plugin add https://github.com/Ia0503/dsh-advisor-seat/releases/download/v0.2.3/dsh-advisor-seat-0.2.3.tgz
  ```

  需要指定 profile 时在 `plugin` 后加 `--profile <name>`。

- **本地目录（开发）**：先构建，再安装本目录：

  ```powershell
  npm ci --legacy-peer-deps
  npm run build
  dsh plugin --profile desktop add <本目录>
  ```

  也可在 Desktop 打开 **Plugins → Add plugin**，选择构建后的本目录；把 `<本目录>` 换成实际绝对路径，`desktop` 换成对应 profile 名。

安装后需要让 Host 行与 Client bundle 重新加载：**重启 DSH**，或在 Plugins 页面重新启用该插件；以 Settings → Plugins 中本插件的状态为准。目录安装通过 `link:` 指向该目录，**移动或删除该目录会让插件失效**，请保留原位置。

运行时**不需要**再安装 npm 依赖：除 Node 内置模块（`node:fs/promises`、`node:path`、`node:os`）外，Host 产物只 import 两个随 DSH 安装提供的模块（`@deepseek-ai/dsh-tools`、`@deepseek-ai/schemastery`，已在 `peerDependencies` 中声明）；Client 产物只 `require` 浏览器模块表基线项 `react` 与 `react/jsx-runtime`。插件不会修改 profile 的 `cordis.patch.yml`、凭据或系统级依赖。

## 2. 使用

### 2.1 模型菜单「顾问」行

模型/推理档菜单底部会多出一行：

- `顾问：未设置`（关闭）
- `顾问：<provider>/<model>`（开启；已保存推理档时显示为 `<provider>/<model> @ <effort>`）

右侧圆点表示开关状态。点击该行会关闭模型菜单并打开顾问选择器。选择器按 provider 分组，每个模型展开可用的推理档，首项为「无顾问（关闭）」；支持搜索、`↑/↓`、`Enter`、`Esc` 与外部点击关闭。

### 2.2 `/advisor` 命令

| 命令 | 行为 |
|---|---|
| `/advisor` | 打开顾问选择器（与模型菜单行共用同一张卡片） |
| `/advisor on` | 用已保存的模型启用；从未选择过时提示先选择 |
| `/advisor on <provider> <model> [effort]` | 用指定路由与推理档启用（选择器内部也走这条） |
| `/advisor off` | 关闭顾问，并按规则恢复团队状态 |
| `/advisor status` | 查看开关、模型、推理档、团队联动状态、本会话咨询次数与 token 合计 |

### 2.3 工具 `consult_advisor`

- **无参数**；主模型调用时自动转发整段会话转写。
- 发送前会：清理悬空 tool-call 与孤儿工具结果、丢弃 developer 消息、引用当前有效的 system prompt（按 `system/message` 的章节增量折叠，兼容旧式整段提示）、按 `maxTranscriptChars` 裁剪并标注省略、按配置脱敏。
- **识图**：当顾问模型声明支持 image 输入时，转写中的图片会以 `[image #n]` 标记 + 真实图片块发送；否则图片替换为占位符，并明确提示顾问「没有看到图」。`images: off` 或 `maxImages: 0` 可完全关闭。
- 返回四段式建议：**Verdict**（结论先行）、**Requirements**（逐条核对用户要求）、**Risks**（风险与可执行的验证方式）、**Earlier advice**（早前建议的落实情况）。结果作为**工具结果**回到主模型，不打断回合。
- 失败语义区分超时、用户取消、上下文溢出、provider 报错、空回复、输出被截断，各自返回可读文案；顾问未开启时调用只返回提示，不发起请求。

### 2.4 Agent Mode（PTC）与 Native 工具模式

DSH 0.4.1 的 Web/Desktop/headless 默认使用 **Agent Mode（`ptc`）**：模型只能直接调用 `run_code`，其他工具通过提示词中生成的 TypeScript SDK 调用。本插件用 `ctx.tools.register(defineTool(...))` 注册 `consult_advisor`；在 PTC 根下它作为绑定暴露为 `tools.consult_advisor`，策略段会引导模型在 `run_code` 程序中调用 `tools.consult_advisor({})`。在 Native / Legacy 工具模式下，同一工具直接以 `consult_advisor` 出现在工具列表中。

插件不改变 profile 的 tool registry 设置，也不强制会话模式；模型是否调用顾问由模型根据任务与策略决定。

## 3. 配置

`cordis.patch.yml` 中插件行的 `config`：

| 键 | 默认 | 边界 | 说明 |
|---|---|---|---|
| `defaultEnabled` | `false` | 布尔 | 保留项；顾问必须先选定模型，新会话仍默认关闭 |
| `maxTranscriptChars` | `80000` | 2 000 – 2 000 000 | 发给顾问的会话消息字符上限 |
| `maxOutputTokens` | `8000` | 64 – 64 000 | 单次顾问回答的输出 token 上限；**推理 token 也计入这个上限** |
| `timeoutMs` | `180000` | 5 000 – 1 800 000 | 单次顾问调用的墙钟超时（毫秒） |
| `redaction` | `true` | 布尔 | 发送前对文本副本脱敏 |
| `usageJournal` | `true` | 布尔 | 写 `$DSH_HOME/state/advisor-seat/<sessionId>.usage.jsonl` |
| `teamSync` | `true` | 布尔 | 开启顾问时同步开启智能体团队，关闭时恢复 |
| `images` | `auto` | `auto` / `off` | `auto`：顾问模型支持 image 时转发图片；`off`：永不转发 |
| `maxImages` | `12` | 0 – 64 | 单次咨询最多转发的图片张数；`0` 表示不发送图片 |

补充说明：

- `maxTranscriptChars` 只限制会话消息文本；当前有效的 system prompt 作为参考资料额外附加（同样经过文本脱敏），不占该字符预算。
- `maxOutputTokens` 默认为 8000，而不是更小的值：推理档（尤其是高推理档）的 reasoning token 与正文共享这一上限，过小会在写出正文前耗尽预算。
- **未知配置键在加载期报错**，数值越界与类型错误同样在激活期失败并显示在 Plugins 状态中。

## 4. 持久化与团队语义

- 顾问开关与模型选择通过 `/advisor` 命令自身的标准事件 `command/run` + `command/done` 持久化；重启或恢复会话时由 DSH 日志回放恢复，插件不新增会话事件类型。
- 「进入顾问前的团队状态」保存在侧车文件 `$DSH_HOME/state/advisor-seat/<sessionId>.json`；用量记录在同目录的 `<sessionId>.usage.jsonl`。
- 开启顾问时：若当前团队关闭，先记录状态，再尝试开启团队；保存失败只提示，不阻断顾问启用。
- 关闭顾问时：仅当进入前团队是关闭状态才把它关回去；进入前已开启则保持开启；侧车缺失时不改动团队。
- **用户手动关闭团队不会被插件纠正**；会话加载或重启时插件也不会强制改团队状态。

## 5. 隐私、用量与费用

- 每次咨询记录时间、provider/model、推理档、输入/输出/缓存 token、耗时、结果（`advice`/`empty`/`timeout`/`error` 等）、转写字符数、脱敏次数、发送图片数与是否截断。`/advisor status` 汇总本会话次数与 token；只有成功返回建议的调用缺少输入/输出 token 时合计才显示 `unknown`；失败调用缺少的用量不计入合计，也不估算。
- 文本脱敏只作用于发给顾问的副本：`sk-…`、`ghp_/gho_/ghu_…`、`AKIA…`、`xoxb-…`、`Bearer …`、长 hex（≥32）、长 base64 风格串（≥40）、`password=/token=/secret=/api_key=…` 的值；保留键名、路径与 JSON 结构。`redaction: false` 可关闭。
- **system prompt 会作为参考资料发给顾问**（按章节折叠后，经文本脱敏），用于让顾问理解当前 agent 的约束。
- **图片不做像素级脱敏**：当顾问模型支持图像识别且 `images: auto` 时，会话中的图片会发送给你选择的顾问 provider；如截图含敏感信息，请关闭 `images` 或改用可信 provider。
- 插件自身不联网、不读取或写入凭据；顾问调用经 DSH 的模型服务使用你配置的 provider，会消耗该 provider 的额度。插件只做用量计数，**不做预算硬上限**。

## 6. 目录结构

```text
.
├─ package.json / package-lock.json   # bundle 清单、依赖与脚本
├─ .github/workflows/release.yml      # 推送 v* tag 时构建、自检并发布 Release 附件
├─ cordis.patch.yml                   # 只插入本插件自己的 Host 行
├─ src/
│  ├─ host/                           # 工具、命令、投影、转写、脱敏、用量、侧车
│  ├─ client/                         # 模型菜单行 + 自绘选择器浮层
│  └─ shared/                         # 两侧共用的命令语法
├─ locale/{en,zh}.json                # 插件管理页展示元数据
├─ icon.svg                           # 原创图标
├─ scripts/build.mjs                  # 构建 Host + Client 产物
├─ scripts/verify.mjs                 # 产物与模块契约自检
├─ docs/
│  ├─ DESIGN.md                       # 设计与实现记录
│  └─ DETAIL.md                       # 插件详情页文案
├─ README.md / README.en.md / LICENSE / NOTICE
├─ lib/                               # Host 构建产物（不入库，npm run build 生成）
├─ client-dist/                       # Web Client 构建产物（不入库，随 Release 附件分发）
└─ .gitignore                         # 忽略构建产物、.cache/、node_modules/ 等
```

`lib/`、`client-dist/`、`node_modules/` 与 `.cache/` 只存在于本地、已被 `.gitignore` 忽略，不会随仓库上传；发布时由 CI 重新构建并打进 Release 附件。

## 7. 开发与自检

仓库不含构建产物；克隆后、修改源码后或本地打包前都需要先构建。

```powershell
# 首次安装构建依赖（esbuild、react）；peerDependencies 由 DSH 安装提供
npm ci --legacy-peer-deps

# 构建 lib/ 与 client-dist/
npm run build

# 产物与模块契约自检（manifest、client factory、slot 注册、patch 配置键等）
npm run verify

# 打包发布附件（prepack 会先重新构建）：dsh-advisor-seat-<版本>.tgz
npm pack
```

说明：

- `--legacy-peer-deps` 用于避免 npm 尝试单独安装由 DSH 提供的 peer 模块；运行时不需要它们出现在本目录的 `node_modules/` 中。
- 仓库不包含自动化测试套件；`npm run verify` 只校验构建产物与模块契约。修改运行时行为后，建议在临时 `DSH_HOME` 下创建一个隔离 profile 安装本目录，用无真实凭据的 mock provider 验证完整生命周期，避免影响真实 profile。
- 设计细节、扩展点与转写/持久化取舍见 [docs/DESIGN.md](docs/DESIGN.md)；插件管理页文案见 [docs/DETAIL.md](docs/DETAIL.md)。

## 8. 兼容性

- **运行目标**：DSH `0.4.1-alpha.1`（Desktop / Web profile；Windows 实测环境为 Electron 44.11.5 / Node 24.22.3）；同一构建也已在 DSH `0.4.0-rc.2` 的 Desktop profile 上实测。
- **兼容范围**：`engines.dsh: "^0.4.0-alpha.1 || ^0.4.1-alpha.1"`。`0.4.1-alpha.1` 与 `0.4.0-rc.2` 均已实机验证；升级到更高的 0.4.x 预发布版本后，建议先重新构建并核对 `npm run verify` 与临时 profile 行为。
- **Host 依赖**：`peerDependencies` 为 `@deepseek-ai/dsh-tools@0.4.1-alpha.1` 与 `@deepseek-ai/schemastery@3.21.1-alpha.1`，由 DSH 安装目录提供；`lib/` 不打包这些模块。`0.4.0-rc.2` 安装目录实际提供的是 `@deepseek-ai/dsh-tools@0.4.0-rc.2` 与 `@deepseek-ai/schemastery@3.21.0`：`engines.dsh` 存在时 DSH 按它判定兼容性、忽略 peer 版本，pnpm 安装时会给出 peer 版本提示，但不阻止模块按名从安装目录解析并正常加载。
- **Client 依赖**：只使用浏览器模块表基线 `react` / `react/jsx-runtime`；关联服务注入键使用 `remote:models` / `remote:commands`（属性访问仍为 `ctx.remote.models` / `ctx.remote.commands`）。
- 本包 `version: 0.2.3`，`private: true`（不作为 npm 包发布；以 GitHub Release 的 `.tgz` 附件分发，也支持本地目录安装）。
- 已在真实 0.4.1-alpha.1 进程上验证：`dsh plugin add` 安装、默认 Agent Mode 下 `run_code` 程序调用 `tools.consult_advisor({})`、开启/关闭命令、团队联动、会话恢复、Web profile Host 挂载与 client 合成图/bundle 回读；验证期间未改动真实 `~/.dsh/profiles` 内容，也未发起真实模型请求。
- 已在真实 0.4.0-rc.2 的 Desktop profile 上验证：`dsh-advisor-seat@0.2.3` 安装后热生效（`application: applied`），Host 配置条目与 `consult_advisor` 工具/策略段挂载正常，Client 侧 `conversation.input.model.options` 槽位中的 `advisor-seat` 条目处于 active；用户实测确认功能正常、符合要求。

## 9. 已知限制

- 顾问是**按需**工具：只做单次模型调用；不做主动审阅、不做每轮或每 N 步自动触发。
- 模型是否调用顾问由模型自行决定；策略段会给出触发时机，但插件不能强制模型调用。
- 顾问回答质量取决于所选模型；提示词要求四段式结构，但插件不校验回复结构。
- `maxTranscriptChars` 是字符预算而非 token 预算；system prompt 参考资料额外附加，不占该预算。上下文溢出的情况会返回可读失败提示，不阻断回合。
- 图片能力依赖 provider 自报的 `inputModalities`；自报未知或未声明 image 时按无图处理。图片只按张数限制，不按字节/视觉 token 裁剪，也不做像素级脱敏。
- 选择器把「模型 × 推理档」展开为单层行，推理档多的模型会占据多行。
- 自绘选择器浮层使用内联几何与主题表面 token；DSH 调整 overlay 槽结构或主题变量后需要重新核对位置与视觉。
- `defaultEnabled` 被接受并校验但没有实际效果：插件不会替用户挑选模型。
- 用量统计只有成功返回建议的调用缺少输入/输出 token 时合计才显示 `unknown`，其他情况下只累加 provider 实际返回的数值、不估算（失败调用缺少的用量不计入合计）；没有预算硬上限、咨询历史面板，也没有把顾问做成独立子代理或支持自动重试。
- DSH 0.4.x 仍处于 alpha 阶段，插件依赖的是该版本的公开扩展点；升级 DSH 后如出现加载或 UI 异常，请先重新构建并核对 `npm run verify`。

## 10. 后续计划

- 按会话累计 token/费用预算，超限拒绝调用。
- 咨询历史面板：可翻阅每次转写摘要与建议。
- 可选主动审阅模式（每轮或每隔 N 步触发）。
- 顾问作为独立子代理。
- 为不支持能力自报但实际支持图像的 provider 增加手动覆盖（如 `images: force`）。

## 11. 许可与归属

- 本包采用 MIT 许可，见 [LICENSE](LICENSE)；第三方归属与版权声明见 [NOTICE](NOTICE)。
- 本包最早借鉴 **MiniMax Code** 的 advisor 实现方式（advisor 调用形态、配置、转写序列化、图片处理与四段式回答结构），随后基于 DSH 的公开扩展点独立实现，未复制其源代码。MiniMax Code 以 MIT 许可发布，版权归 MiniMax Code 所有：
  - 仓库：<https://github.com/MiniMax-AI/minimax-code>
  - 许可：<https://github.com/MiniMax-AI/minimax-code/blob/main/LICENSE>
  - 文档：<https://code.minimax.io/docs/code/agents/advisor>
- 其他设计参考：
  - fromluli/dsh-advisor-mode（MIT，Copyright (c) 2026 imnairo）— Host 接线与状态投影模式：<https://github.com/fromluli/dsh-advisor-mode>
  - ccll/dsh-advisor-flow（MIT，Copyright (c) 2026 ccll）— 脱敏与隐私档位参考：<https://github.com/ccll/dsh-advisor-flow>
- 若后续复用或改写上述 MIT 项目的代码，须保留其原始版权声明与 MIT 许可声明；[NOTICE](NOTICE) 已收录各项目的归属说明与许可文本。
- DeepSeek Harness 及其随安装发布的模块由 DeepSeek 按其自身许可分发；本包不重分发 DSH 代码。
