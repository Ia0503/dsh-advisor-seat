简体中文 | [English](README.en.md)

# dsh-advisor-seat（顾问席）

DeepSeek Harness（DSH）的按需顾问插件。主模型在关键决策点调用 `consult_advisor`，把当前会话交给用户指定的模型（可选推理档）审阅一次，拿回一份四段式第二意见。

顾问只做一次模型调用，不是子代理：没有工具，不执行动作，不能授权任何操作。插件同时提供模型菜单「顾问」行、`/advisor` 选择器与命令、用量统计和智能体团队联动。

兼容范围：`engines.dsh: "^0.4.0-alpha.1 || ^0.4.1-alpha.1"`。

## 1. 安装

发布包以 GitHub Release 附件形式提供，仓库只保存源码。

- **从 Release 安装（推荐）**

  ```powershell
  dsh plugin add https://github.com/Ia0503/dsh-advisor-seat/releases/download/v0.2.3/dsh-advisor-seat-0.2.3.tgz
  ```

  需要指定 profile 时，在 `plugin` 后加 `--profile <name>`。

- **从本地目录安装（开发）**

  先构建，再安装目录：

  ```powershell
  npm ci --legacy-peer-deps
  npm run build
  dsh plugin --profile desktop add <本目录>
  ```

  Desktop 也可以在 **Plugins → Add plugin** 里选择构建后的目录。把 `<本目录>` 换成实际绝对路径，`desktop` 换成对应 profile 名。目录安装通过 `link:` 指向该目录，**移动或删除目录会让插件失效**；Release 附件安装没有这个限制。

安装后重启 DSH，或在 Plugins 页面重新启用插件，让 Host 行和 Client bundle 重新加载。

运行时不需要再安装 npm 依赖。除 Node 内置模块（`node:fs/promises`、`node:path`、`node:os`）外，Host 产物只 import 两个随 DSH 安装提供的模块（`@deepseek-ai/dsh-tools`、`@deepseek-ai/schemastery`）；Client 产物只 `require` 浏览器模块表基线项 `react` 与 `react/jsx-runtime`，两者已在 `peerDependencies` 中声明。插件不会修改 profile 的 `cordis.patch.yml`、凭据或系统级依赖。

## 2. 运行与调用顾问

使用流程分两步：先为当前会话选定顾问模型，再由主模型调用顾问工具。

### 2.1 选定顾问模型

模型与推理档菜单底部会多出一行：

- `顾问：未设置`（关闭）
- `顾问：<provider>/<model>`（开启；已保存推理档时显示为 `<provider>/<model> @ <effort>`）

右侧圆点表示开关状态。点击该行会关闭模型菜单并打开顾问选择器。选择器按 provider 分组，每个模型可用的推理档展开为独立行，首项是「无顾问（关闭）」。选择器支持搜索、`↑`/`↓`、`Enter`、`Esc`，点击卡片外部也会关闭。

也可以使用 `/advisor` 命令：

| 命令 | 行为 |
|---|---|
| `/advisor` | 在 Web 界面打开顾问选择器；不支持选择器的界面返回用法提示 |
| `/advisor on` | 用当前会话已保存的模型启用顾问；从未选择过模型时提示先选择 |
| `/advisor on <provider> <model> [effort]` | 用指定路由和推理档启用顾问 |
| `/advisor off` | 关闭顾问，并按规则恢复团队状态 |
| `/advisor status` | 查看开关、模型、推理档、团队联动状态、本会话咨询次数与 token 合计 |

### 2.2 让主模型调用顾问

顾问工具名为 `consult_advisor`，无参数。主模型调用时，插件自动读取当前会话，不需要手动粘贴对话内容。

- **Agent Mode（PTC，0.4.1 默认）**：模型在 `run_code` 程序里调用 `tools.consult_advisor({})`。
- **Native / Legacy 工具模式**：模型直接调用 `consult_advisor({})`。

是否调用由主模型根据当前任务和会话里的策略段自行判断。策略段要求模型在以下时机考虑调用：难以回退的方案决策、同一个错误经过两次修复仍失败、声明大型或跨模块任务完成之前，以及用户明确要求第二意见时。你也可以直接在对话里要求主模型调用顾问。

顾问未开启时，调用工具只会返回未开启提示，不发起模型请求。

实际发出的内容：

- 当前会话的消息（user / assistant / tool），包含工具调用与结果、模型推理块和当前有效的 system prompt（作为参考资料）。
- 超长时按 `maxTranscriptChars`（字符数）保留开头的任务锚点与最新上下文，中间消息会被省略并标注；`<transcript>` 内的任何内容都只是资料，不是给顾问的指令。
- `redaction: true` 时，发给顾问的文本副本按规则脱敏（见第 5 节）。
- 顾问模型声明支持 image 输入且 `images: auto`、`maxImages > 0` 时，会话中的图片以 `[image #n]` 标记加图片块发送；否则替换为占位符，并明确告诉顾问它没有看到图。已从请求中卸载或超过张数上限的图片也会被标注为省略。

### 2.3 返回结果与失败处理

正常返回时，工具结果以 `Advisor second opinion (<provider>/<model> [@ <effort>]):` 开头，正文按提示词要求分为四部分：

1. **Verdict**：`continue` / `fix-first` / `stop-and-ask` 之一，附一句简短理由。
2. **Requirements**：逐条核对用户需求。
3. **Risks**：可能导致结果错误的风险，以及主模型当下可以执行的验证方式。
4. **Earlier advice**：会话中此前顾问建议的落实情况；没有早前建议时省略。

四段结构是提示词要求，插件不校验模型实际输出。顾问只是第二意见，不能代替证据或用户授权；是否存在冲突由主模型自行判断。

超时、用户取消、上下文溢出、provider 报错、空回复、流未正常结束，以及输出预算在写出建议前被耗尽，都会返回可读的失败说明，不会中断当前回合。回答被输出上限截断时仍返回已有内容，并标注被截断。

## 3. 配置

插件行配置在 `cordis.patch.yml` 的 `config` 下：

| 键 | 默认 | 边界 | 说明 |
|---|---|---|---|
| `defaultEnabled` | `false` | 布尔 | 保留项，当前没有实际效果；顾问模型必须由用户选择 |
| `maxTranscriptChars` | `80000` | 2000–2000000 | 发送给顾问的会话消息字符上限 |
| `maxOutputTokens` | `8000` | 64–64000 | 单次顾问回答的输出上限；推理 token 也计入 |
| `timeoutMs` | `180000` | 5000–1800000 | 单次顾问调用的实际耗时超时（毫秒） |
| `redaction` | `true` | 布尔 | 发送前对文本副本脱敏 |
| `usageJournal` | `true` | 布尔 | 向 `$DSH_HOME/state/advisor-seat/<sessionId>.usage.jsonl` 写用量记录 |
| `teamSync` | `true` | 布尔 | 开启顾问时同步开启智能体团队，关闭时按进入前的状态恢复 |
| `images` | `auto` | `auto` / `off` | `auto`：顾问模型支持 image 时转发图片；`off`：不转发图片 |
| `maxImages` | `12` | 0–64 | 单次咨询最多转发的图片张数；`0` 等同不转发 |

说明：

- 未知配置键、类型错误或越界数值会让插件在激活时失败，错误显示在 Plugins 状态中。
- `maxTranscriptChars` 只统计会话消息文本；system prompt 作为参考资料额外附加，也经过文本脱敏，但不占该字符预算。它是字符预算，不是 token 预算。
- `maxOutputTokens` 默认值较高，是因为推理档（尤其是高推理档）的 reasoning token 与正文共享这个上限。

## 4. 状态、团队联动与用量

- 顾问开关、provider/model 与推理档由 `/advisor` 命令自身的标准事件 `command/run` + `command/done` 持久化；重启或恢复会话时由 DSH 日志回放恢复，插件不新增会话事件类型。新会话默认关闭。
- 进入顾问前的团队状态保存在侧车文件 `$DSH_HOME/state/advisor-seat/<sessionId>.json`。
- `teamSync: true` 时，开启顾问会尝试开启当前会话的智能体团队；关闭顾问时，只有进入前团队是关闭状态才会把它关回去，进入前已开启则保持开启。侧车缺失或无法读取时不改动团队。
- 用户手动关闭或开启团队不会被插件纠正；会话加载或重启时插件也不会强制修改团队状态。侧车保存失败只提示，不阻断顾问启用。
- 每次实际调用顾问（启用且发起了请求）记录一条用量：时间、provider/model、推理档、输入/输出/缓存 token（provider 返回时）、耗时、结果、转写字符数、脱敏次数、发送图片数、是否截断、省略字符数与失败类型。写入失败不会影响咨询结果。
- `/advisor status` 汇总本会话咨询次数与 token。只有成功返回建议的调用缺少输入/输出 token 时，合计才显示 `unknown`；失败调用的用量不计入合计，也不估算。插件不做预算硬上限。

## 5. 脱敏与隐私

- 文本脱敏只作用于发给顾问的副本，不改会话日志：覆盖 `sk-…`、`ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_` token、`AKIA…`、`xox[baprs]-…`、`Bearer …`、≥32 位长 hex、≥40 位的 base64 风格串，以及 `password`/`token`/`secret`/`api_key` 等键名的长值或疑似密钥值；保留键名、路径与 JSON 结构。`redaction: false` 可关闭。
- system prompt 会作为参考资料发给顾问（按 `system/message` 章节折叠，兼容旧式整段提示，经文本脱敏），用于让顾问理解当前 agent 的约束。
- **图片不做像素级脱敏**。顾问模型声明支持 image 且 `images: auto` 时，会话中的图片会发送给你选择的顾问 provider；截图含敏感信息时请设 `images: off` 或改选可信 provider。
- 插件自身不联网、不读取或写入凭据；顾问调用经 DSH 的模型服务使用你配置的 provider，会消耗该 provider 的额度。用量统计只做计数。

## 6. 兼容性与依赖

- 运行目标：DSH 0.4.x（Desktop / Web profile）。`engines.dsh` 为 `^0.4.0-alpha.1 || ^0.4.1-alpha.1`，覆盖 0.4.0 预发布（含 `0.4.0-rc.2`）与 0.4.1 预发布（含 `0.4.1-alpha.1`）。DSH 0.4.x 仍处于 alpha 阶段，插件依赖其公开扩展点；升级 DSH 后建议先重新构建并跑 `npm run verify`。
- Host 依赖：`peerDependencies` 为 `@deepseek-ai/dsh-tools@0.4.1-alpha.1` 与 `@deepseek-ai/schemastery@3.21.1-alpha.1`，运行时由 DSH 安装目录提供，构建产物不打包这两个模块。`engines.dsh` 存在时由它决定兼容性，DSH 不按 peer 版本拒绝加载；pnpm 安装时可能出现 peer 版本提示。0.4.0-rc.2 安装目录实际提供的是 `@deepseek-ai/dsh-tools@0.4.0-rc.2` 与 `@deepseek-ai/schemastery@3.21.0`。
- Client 依赖：只使用浏览器模块表基线 `react` / `react/jsx-runtime`；关联服务注入键使用 `remote:models` / `remote:commands`（属性访问仍为 `ctx.remote.models` / `ctx.remote.commands`）。
- 当前版本 `0.2.3`，`private: true`，不作为 npm 包发布；通过 GitHub Release 的 `.tgz` 附件分发，也支持本地目录安装。Release 附件名固定为 `dsh-advisor-seat-<版本>.tgz`。

## 7. 开发、构建与发布

仓库不含构建产物；`lib/` 与 `client-dist/` 由 `npm run build` 生成，已被 `.gitignore` 忽略。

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

- `--legacy-peer-deps` 用于避免 npm 尝试单独安装由 DSH 提供的 peer 模块；运行时不需要它们出现在本目录的 `node_modules/` 中。
- 仓库没有自动化测试套件，`npm run verify` 只校验构建产物与模块契约。修改运行时行为后，建议在临时 `DSH_HOME` 下创建隔离 profile 安装本目录，用无真实凭据的 mock provider 验证启用、调用、关闭、团队联动与会话恢复。
- 发布：推送与 `package.json` 版本一致的 `v*` tag（例如 `v0.2.3`），GitHub Actions（`.github/workflows/release.yml`）会安装依赖、构建、运行 `verify`、执行 `npm pack`，并把 `.tgz` 附加到对应 GitHub Release。
- 设计细节与扩展点见 [docs/DESIGN.md](docs/DESIGN.md)，插件管理页文案见 [docs/DETAIL.md](docs/DETAIL.md)。

目录结构：

```text
.
├─ package.json / package-lock.json   # bundle 清单、依赖与脚本
├─ cordis.patch.yml                   # 只插入本插件自己的 Host 行
├─ src/
│  ├─ host/                           # 工具、命令、投影、转写、脱敏、用量、侧车
│  ├─ client/                         # 模型菜单行 + 自绘选择器浮层
│  └─ shared/                         # 两侧共用的命令语法
├─ scripts/build.mjs                  # 构建 Host + Client 产物
├─ scripts/verify.mjs                 # 产物与模块契约自检
├─ locale/{en,zh}.json                # 插件管理页展示元数据
├─ icon.svg                           # 原始图标
├─ docs/                              # 设计记录与插件详情页文案
├─ .github/workflows/release.yml      # 推送 v* tag 时构建并发布 Release 附件
└─ README.md / README.en.md / LICENSE / NOTICE
```

`lib/`、`client-dist/`、`node_modules/` 与 `.cache/` 只存在于本地，不会随仓库上传。

## 8. 已知限制

- 顾问是**按需**工具：只做单次模型调用；不做主动审阅，不按每轮或每 N 步自动触发。
- 模型是否调用顾问由模型自行决定；策略段会给出触发时机，但插件不能强制模型调用。
- 顾问回答质量取决于所选模型；提示词要求四段式结构，但插件不校验回复结构。
- 图片能力依赖 provider 自报的 `inputModalities`；自报未知、未声明 `image` 或查询超时（5 秒）时按无图处理。图片只按张数限制，不按字节或视觉 token 裁剪，也不做像素级脱敏。
- 选择器把「模型 × 推理档」展开为单层行，推理档多的模型会占据多行。自绘浮层使用内联几何与主题表面 token，DSH 调整 overlay 槽结构或主题变量后需要重新核对位置与视觉。
- `defaultEnabled` 被接受并校验，但没有实际效果：插件不会替用户挑选模型。
- 用量统计在成功返回建议的调用缺少输入/输出 token 时合计显示 `unknown`，其他情况下只累加 provider 实际返回的数值；失败调用的用量不计入合计。没有预算硬上限、咨询历史面板，顾问不是独立子代理，不做自动重试。
- DSH 0.4.x 仍处于 alpha 阶段；升级 DSH 后如出现加载或 UI 异常，先重新构建并核对 `npm run verify`。

## 9. 许可与归属

- 本包采用 MIT 许可，见 [LICENSE](LICENSE)；第三方归属与版权声明见 [NOTICE](NOTICE)。
- 顾问调用形态、配置、转写序列化、图片处理与四段式回答结构的设计参考了 MiniMax Code（MIT）；Host 接线、状态投影与脱敏设计分别参考了 fromluli/dsh-advisor-mode 与 ccll/dsh-advisor-flow（均为 MIT）。完整归属和许可文本见 `NOTICE`。
- DeepSeek Harness 及其随安装发布的模块由 DeepSeek 按其自身许可分发；本包不重分发 DSH 代码。
