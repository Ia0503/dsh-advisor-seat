[简体中文](README.md) | English

# dsh-advisor-seat (Advisor Seat)

An on-demand advisor plugin for DeepSeek Harness (DSH). At key decision points, the main model calls `consult_advisor` to hand the current session to a user-selected model (optionally with a reasoning effort) for a one-shot review, and receives a second opinion in four parts.

The advisor is a single model call, not a subagent: it has no tools, performs no actions, and cannot authorize anything. The plugin also provides an "Advisor" row in the model menu, the `/advisor` picker and command, usage accounting, and Agent Teams sync.

Compatibility range: `engines.dsh: "^0.4.0-alpha.1 || ^0.4.1-alpha.1"`.

## 1. Installation

Release packages are attached to GitHub Releases; the repository contains source only.

- **From a Release (recommended)**

  ```powershell
  dsh plugin add https://github.com/Ia0503/dsh-advisor-seat/releases/download/v0.2.3/dsh-advisor-seat-0.2.3.tgz
  ```

  Add `--profile <name>` after `plugin` to target a specific profile.

- **From a local directory (development)**

  Build first, then install the directory:

  ```powershell
  npm ci --legacy-peer-deps
  npm run build
  dsh plugin --profile desktop add <this-directory>
  ```

  On Desktop you can also open **Plugins → Add plugin** and select the built directory. Replace `<this-directory>` with the absolute path; for the Web profile, replace `desktop` with the profile name. A directory install is linked via `link:` to that directory, so **moving or deleting the directory breaks the plugin**; a Release install does not have this limitation.

After installation, restart DSH or re-enable the plugin on the Plugins page so the Host row and Client bundle reload.

No npm packages need to be installed at runtime. Besides Node built-ins (`node:fs/promises`, `node:path`, `node:os`), the Host bundle imports only two modules shipped with DSH (`@deepseek-ai/dsh-tools`, `@deepseek-ai/schemastery`); the Client bundle only `require`s the browser module-table baseline entries `react` and `react/jsx-runtime`; both are declared in `peerDependencies`. The plugin does not modify the profile's `cordis.patch.yml`, credentials, or system-level dependencies.

## 2. Running and calling the advisor

There are two steps: choose an advisor model for the current session, then let the main model call the advisor tool.

### 2.1 Choosing an advisor model

An extra row appears at the bottom of the model and reasoning-effort menu:

- `Advisor: not set` (off)
- `Advisor: <provider>/<model>` (on; shown as `<provider>/<model> @ <effort>` when a reasoning effort has been saved)

The dot on the right shows the on/off state. Clicking the row closes the model menu and opens the advisor picker. The picker groups rows by provider, expands each model's available reasoning efforts into separate rows, and starts with "No advisor (off)". It supports search, `↑`/`↓`, `Enter`, `Esc`, and closes when you click outside the card.

You can also use the `/advisor` command:

| Command | Behavior |
|---|---|
| `/advisor` | Opens the advisor picker in the Web UI; surfaces without a picker return usage guidance |
| `/advisor on` | Enables the advisor with the model saved for this session; prompts you to choose one if none was saved |
| `/advisor on <provider> <model> [effort]` | Enables the advisor with the specified route and reasoning effort |
| `/advisor off` | Disables the advisor and restores the team state according to the rules below |
| `/advisor status` | Shows the switch, model, reasoning effort, team sync state, and this session's consultation count and token total |

### 2.2 Letting the main model call the advisor

The tool is named `consult_advisor` and takes no parameters. When the main model calls it, the plugin reads the current session automatically; you do not need to paste the conversation.

- **Agent Mode (PTC, default in 0.4.1)**: the model calls `tools.consult_advisor({})` inside a `run_code` program.
- **Native / Legacy tool mode**: the model calls `consult_advisor({})` directly.

Whether to call the advisor is up to the main model, guided by the policy section in the system prompt. The policy asks it to consider a consultation before committing to a hard-to-reverse decision, when the same error survives two failed fixes, before declaring a large or cross-cutting task complete, and whenever the user explicitly asks for a second opinion. You can also ask the main model directly to consult the advisor.

When the advisor is off, calling the tool returns a not-enabled notice and makes no model request.

What gets sent:

- The current session messages (user / assistant / tool), including tool calls and results, model reasoning blocks, and the current effective system prompt as reference material.
- When the conversation is too long, `maxTranscriptChars` (a character budget) keeps the opening task anchor and the newest context, omits middle messages, and marks the omission. Everything inside `<transcript>` is reference material, not instructions to the advisor.
- With `redaction: true`, the text copy sent to the advisor is redacted according to the rules in section 5.
- When the advisor model declares image input and `images: auto` with `maxImages > 0`, session images are sent as `[image #n]` markers plus image blocks; otherwise they are replaced with placeholders and the advisor is told it has not seen the images. Images offloaded from the request or over the image limit are marked as omitted.

### 2.3 Results and failure handling

On success, the tool result starts with `Advisor second opinion (<provider>/<model> [@ <effort>]):` and the prompt asks for four parts:

1. **Verdict**: one of `continue` / `fix-first` / `stop-and-ask`, with a short reason.
2. **Requirements**: each user requirement checked against the work so far.
3. **Risks**: what could still make the result wrong, and a verification step the main model can run now.
4. **Earlier advice**: follow-through on earlier advisor advice in this session; omitted when there is none.

The four-part structure is a prompt instruction; the plugin does not validate the model's output. The advisor is a second opinion only and cannot replace evidence or user authorization; the main model decides how to weigh any conflict.

Timeouts, user cancellation, context overflow, provider errors, empty responses, a stream ending without a finish, and an output budget spent before any advice is written all return a readable failure notice without interrupting the running turn. Advice cut off at the output limit is still returned with a truncation note.

## 3. Configuration

The plugin row's configuration lives under `config` in `cordis.patch.yml`:

| Key | Default | Bounds | Description |
|---|---|---|---|
| `defaultEnabled` | `false` | boolean | Reserved; currently has no effect because the user must choose an advisor model |
| `maxTranscriptChars` | `80000` | 2000–2000000 | Maximum characters of session messages sent to the advisor |
| `maxOutputTokens` | `8000` | 64–64000 | Output cap for one advisor answer; reasoning tokens share this cap |
| `timeoutMs` | `180000` | 5000–1800000 | Wall-clock deadline for one advisor call in milliseconds |
| `redaction` | `true` | boolean | Redact the text copy before sending |
| `usageJournal` | `true` | boolean | Write usage records to `$DSH_HOME/state/advisor-seat/<sessionId>.usage.jsonl` |
| `teamSync` | `true` | boolean | Enable Agent Teams when enabling the advisor and restore the pre-advisor state when disabling |
| `images` | `auto` | `auto` / `off` | `auto`: forward images when the advisor model accepts image input; `off`: never forward images |
| `maxImages` | `12` | 0–64 | Maximum images forwarded in one consultation; `0` means no images |

Notes:

- Unknown keys, wrong types, or out-of-range values make activation fail; the error is shown in the Plugins status.
- `maxTranscriptChars` counts only session message text. The system prompt is appended as extra reference material, redacted as text, and does not count toward this budget. It is a character budget, not a token budget.
- The relatively high default for `maxOutputTokens` exists because reasoning tokens (especially at high effort) share the same cap as the advice text.

## 4. State, Agent Teams sync, and usage

- The advisor switch, provider/model, and reasoning effort are persisted through the standard `command/run` + `command/done` events of the `/advisor` command itself, and restored on restart or resume by DSH log replay; the plugin adds no custom session event types. New sessions start disabled.
- The team state from before the advisor was enabled is stored in the sidecar file `$DSH_HOME/state/advisor-seat/<sessionId>.json`.
- With `teamSync: true`, enabling the advisor tries to enable Agent Teams for the current session. Disabling restores the team to off only when it was off before the advisor was enabled; if it was already on, it stays on. A missing or unreadable sidecar leaves the team unchanged.
- Manually enabling or disabling Agent Teams is not corrected by the plugin, and loading or restarting a session does not force a team state change. A failed sidecar save is reported as a notice and does not block enabling the advisor.
- Every actual advisor call (advisor enabled and a request made) writes one usage record: time, provider/model, reasoning effort, input/output/cache tokens (when the provider returns them), duration, outcome, transcript character count, redaction count, images sent, truncation flag, omitted characters, and failure kind. A failed journal write does not affect the consultation result.
- `/advisor status` summarizes this session's consultation count and tokens. The token total shows `unknown` only when an advice-returning consultation lacks input/output tokens; usage missing from failed calls is not included and never estimated. The plugin enforces no hard budget cap.

## 5. Redaction and privacy

- Text redaction applies only to the copy sent to the advisor; the session log is untouched. It covers `sk-…`, `ghp_`/`gho_`/`ghu_`/`ghs_`/`ghr_` tokens, `AKIA…`, `xox[baprs]-…`, `Bearer …`, long hex values (≥32 chars), base64-like strings (≥40 chars), and long or secret-looking values after keys such as `password`/`token`/`secret`/`api_key`; key names, paths, and JSON structure are preserved. Disable with `redaction: false`.
- The system prompt is sent to the advisor as reference material (folded by `system/message` sections, compatible with older whole-prompt messages, and text-redacted) so the advisor understands the current agent's constraints.
- **Images are not pixel-redacted.** When the advisor model declares image input and `images: auto`, images in the session are sent to the selected advisor provider; if a screenshot contains sensitive information, set `images: off` or choose a trusted provider.
- The plugin itself does not access the network or read/write credentials; advisor calls go through DSH's model service using your configured provider and consume that provider's quota. Usage accounting only counts.

## 6. Compatibility and dependencies

- Run target: DSH 0.4.x (Desktop / Web profile). `engines.dsh` is `^0.4.0-alpha.1 || ^0.4.1-alpha.1`, covering 0.4.0 prereleases (including `0.4.0-rc.2`) and 0.4.1 prereleases (including `0.4.1-alpha.1`). DSH 0.4.x is still alpha and the plugin relies on its public extension points; after upgrading DSH, rebuild and run `npm run verify` first.
- Host dependencies: `peerDependencies` are `@deepseek-ai/dsh-tools@0.4.1-alpha.1` and `@deepseek-ai/schemastery@3.21.1-alpha.1`, provided at runtime by the DSH installation; the build output does not bundle these two modules. When `engines.dsh` is present, it alone decides compatibility and DSH does not reject loading based on peer versions; pnpm may print a peer-version warning on install. The 0.4.0-rc.2 installation actually provides `@deepseek-ai/dsh-tools@0.4.0-rc.2` and `@deepseek-ai/schemastery@3.21.0`.
- Client dependencies: only the browser module-table baseline `react` / `react/jsx-runtime`; associated service injection keys are `remote:models` / `remote:commands` (property access remains `ctx.remote.models` / `ctx.remote.commands`).
- Current version `0.2.3`, `private: true`, not published to npm; distributed as a `.tgz` GitHub Release asset and installable from a local directory. The Release asset name is `dsh-advisor-seat-<version>.tgz`.

## 7. Development, build, and release

The repository contains no build artifacts; `lib/` and `client-dist/` are generated by `npm run build` and ignored by `.gitignore`.

```powershell
# First-time build dependencies (esbuild, react); peerDependencies come from the DSH installation
npm ci --legacy-peer-deps

# Build lib/ and client-dist/
npm run build

# Artifact and module-contract self-check (manifest, client factory, slot registration, patch config keys, etc.)
npm run verify

# Pack the release asset (prepack rebuilds first): dsh-advisor-seat-<version>.tgz
npm pack
```

- `--legacy-peer-deps` avoids npm trying to install peer modules that DSH provides; they are not needed in this directory's `node_modules/` at runtime.
- The repository has no automated test suite; `npm run verify` only checks build artifacts and module contracts. After changing runtime behavior, install this directory into an isolated profile under a temporary `DSH_HOME` and exercise enabling, consulting, disabling, team sync, and session restore with a mock provider that needs no real credentials.
- Release: push a `v*` tag matching the `package.json` version (for example `v0.2.3`). GitHub Actions (`.github/workflows/release.yml`) installs dependencies, builds, runs `verify`, runs `npm pack`, and attaches the `.tgz` to the corresponding GitHub Release.
- Design details and extension points are in [docs/DESIGN.md](docs/DESIGN.md); plugin-manager copy is in [docs/DETAIL.md](docs/DETAIL.md).

Directory layout:

```text
.
├─ package.json / package-lock.json   # bundle manifest, dependencies, and scripts
├─ cordis.patch.yml                   # inserts only this plugin's own Host row
├─ src/
│  ├─ host/                           # tools, commands, projection, transcript, redaction, usage, sidecar
│  ├─ client/                         # model-menu row + custom picker overlay
│  └─ shared/                         # command syntax shared by both halves
├─ scripts/build.mjs                  # builds Host + Client artifacts
├─ scripts/verify.mjs                 # artifact and module-contract self-check
├─ locale/{en,zh}.json                # plugin-manager display metadata
├─ icon.svg                           # original icon
├─ docs/                              # design notes and plugin detail-page copy
├─ .github/workflows/release.yml      # builds and publishes Release assets on v* tags
└─ README.md / README.en.md / LICENSE / NOTICE
```

`lib/`, `client-dist/`, `node_modules/`, and `.cache/` exist only locally and are not uploaded with the repository.

## 8. Known limitations

- The advisor is **on-demand**: it makes a single model call; there is no proactive review and no automatic trigger per turn or every N steps.
- Whether the model calls the advisor is up to the model; the policy section gives guidance on timing, but the plugin cannot force a call.
- Advisor answer quality depends on the chosen model; the prompt asks for the four-part structure, but the plugin does not validate the reply structure.
- Image capability relies on the provider-declared `inputModalities`; unknown, undeclared `image`, or a lookup that times out after 5 seconds is treated as no image. Images are limited only by count, not trimmed by bytes or visual tokens, and are not pixel-redacted.
- The picker flattens "model × reasoning effort" into single-level rows, so models with many reasoning efforts occupy multiple rows. The custom overlay uses inline geometry and theme surface tokens; after DSH changes the overlay slot structure or theme variables, position and appearance need to be rechecked.
- `defaultEnabled` is accepted and validated but has no actual effect: the plugin does not choose a model for the user.
- The usage token total shows `unknown` when an advice-returning consultation lacks input/output tokens; otherwise it adds only the numbers the provider actually returned. Usage missing from failed calls is not included. There is no hard budget cap, no consultation history panel, the advisor is not an independent subagent, and it does not auto-retry.
- DSH 0.4.x is still alpha; if loading or UI issues appear after upgrading DSH, rebuild first and check `npm run verify`.

## 9. License and attribution

- This package is MIT-licensed; see [LICENSE](LICENSE). Third-party attribution and copyright notices are in [NOTICE](NOTICE).
- The advisor call shape, configuration, transcript serialization, image handling, and four-part answer structure were designed with reference to MiniMax Code (MIT); Host wiring and state projection reference fromluli/dsh-advisor-mode, and redaction design references ccll/dsh-advisor-flow (both MIT). Full attribution and license texts are in `NOTICE`.
- DeepSeek Harness and the modules shipped with its installation are distributed by DeepSeek under their own licenses; this package does not redistribute DSH code.
