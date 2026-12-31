[简体中文](README.md) | English

# dsh-advisor-seat (Advisor Seat)

> An **on-demand advisor** for DeepSeek Harness: at key decision points, the main model calls `consult_advisor` to hand the current session to any user-chosen, already-configured model (including its reasoning effort) for a one-shot review, and gets back a four-part second opinion. The advisor is a single model call, not a subagent: it has no tools, takes no actions, and cannot authorize anything.
>
> Compatibility: `engines.dsh: "^0.4.0-alpha.1 || ^0.4.1-alpha.1"`, covering 0.4.0 prereleases (including `0.4.0-rc.2`) and 0.4.1 prereleases (including `0.4.1-alpha.1`). **This build has been tested on both DSH 0.4.1-alpha.1 and DSH 0.4.0-rc.2**: 0.4.1-alpha.1 passed installation and full-flow verification in a real process; 0.4.0-rc.2 was installed and activated on the Desktop profile, and the user's own tests confirmed that it works as expected.

## 1. Installation

This repository ships built artifacts `lib/` and `client-dist/`; the directory itself is an installable DSH bundle.

- **Desktop**: open **Plugins → Add plugin** and select this directory.
- **Command line** (using the `dsh` CLI bundled with DSH):

  ```powershell
  dsh plugin --profile desktop add <this-directory>
  ```

  Replace `<this-directory>` with the absolute path; for the Web profile, replace `desktop` with the profile name.

After installation, the Host row and Client bundle must reload: **restart DSH**, or re-enable the plugin on the Plugins page; the status shown in Settings → Plugins is authoritative. The plugin is linked via `link:` to this directory, so **moving or deleting the directory breaks the plugin**; keep it in place.

**No `npm install` is needed at runtime**: the Host half imports only two modules shipped with DSH (`@deepseek-ai/dsh-tools`, `@deepseek-ai/schemastery`), declared in `peerDependencies`; the Client half only `require`s `react` / `react/jsx-runtime` (browser module-table baseline). The plugin does not modify the profile's `cordis.patch.yml`, credentials, or system-level dependencies.

## 2. Usage

### 2.1 Model menu "Advisor" row

An extra row appears at the bottom of the model/reasoning menu:

- `Advisor: not set` (off)
- `Advisor: <provider>/<model>` (on; shown as `<provider>/<model> @ <effort>` when an effective reasoning effort is present)

The dot on the right shows the on/off state. Clicking the row closes the model menu and opens the advisor picker. The picker groups by provider, expands each model's available reasoning efforts, and its first item is "No advisor (off)"; it supports search, `↑/↓`, `Enter`, `Esc`, and closing by clicking outside.

### 2.2 `/advisor` command

| Command | Behavior |
|---|---|
| `/advisor` | Open the advisor picker (the same card as the model-menu row) |
| `/advisor on` | Enable using the saved model; prompts you to choose one first if none was ever selected |
| `/advisor on <provider> <model> [effort]` | Enable using the given route and reasoning effort (the picker also goes through this) |
| `/advisor off` | Turn the advisor off and restore the team state per the rules below |
| `/advisor status` | Show on/off state, model, reasoning effort, team-sync state, this session's consultation count and total tokens |

### 2.3 Tool `consult_advisor`

- **No parameters**; when the main model calls it, the whole session transcript is forwarded automatically.
- Before sending, it: drops dangling tool-calls and orphan tool results, discards developer messages, quotes the active system prompt (folding `system/message` section deltas, compatible with the legacy whole-prompt form), trims to `maxTranscriptChars` with omission notes, and applies configured redaction.
- **Images**: when the advisor model declares image input support, images in the transcript are sent as `[image #n]` markers plus real image blocks; otherwise images are replaced with placeholders and the advisor is explicitly told it did not see them. `images: off` or `maxImages: 0` disables images entirely.
- Returns four-part advice: **Verdict** (conclusion first), **Requirements** (item-by-item check of user requirements), **Risks** (risks with actionable verification steps), and **Earlier advice** (follow-through on previous advice). The result returns to the main model as a **tool result** without interrupting the turn.
- Failure semantics distinguish timeout, user cancellation, context overflow, provider error, empty reply, and truncated output, each with readable text; calling while the advisor is off returns only a notice and makes no request.

### 2.4 Agent Mode (PTC) vs. Native tool mode

DSH 0.4.1 Web/Desktop/headless defaults to **Agent Mode (`ptc`)**: the model can directly call only `run_code`, and other tools are called through the TypeScript SDK generated in the prompt. This plugin registers `consult_advisor` via `ctx.tools.register(defineTool(...))`; under a PTC root it is exposed as `tools.consult_advisor`, and the policy section guides the model to call `tools.consult_advisor({})` inside `run_code`. In Native / Legacy tool mode, the same tool appears directly as `consult_advisor` in the tool list.

The plugin does not change the profile's tool registry settings or force a session mode; whether the model consults the advisor is decided by the model based on the task and policy.

## 3. Configuration

The `config` of the plugin row in `cordis.patch.yml`:

| Key | Default | Bounds | Description |
|---|---|---|---|
| `defaultEnabled` | `false` | boolean | Reserved; an advisor model must be chosen first, so new sessions still start off |
| `maxTranscriptChars` | `80000` | 2,000 – 2,000,000 | Character limit for conversation messages sent to the advisor |
| `maxOutputTokens` | `8000` | 64 – 64,000 | Output token cap for one advisor answer; **reasoning tokens count toward this cap too** |
| `timeoutMs` | `180000` | 5,000 – 1,800,000 | Wall-clock timeout for one advisor call (milliseconds) |
| `redaction` | `true` | boolean | Redact secrets from the text copy before sending |
| `usageJournal` | `true` | boolean | Write `$DSH_HOME/state/advisor-seat/<sessionId>.usage.jsonl` |
| `teamSync` | `true` | boolean | Enable Agent Teams when the advisor is enabled, and restore it when disabled |
| `images` | `auto` | `auto` / `off` | `auto`: forward images when the advisor model supports image input; `off`: never forward |
| `maxImages` | `12` | 0 – 64 | Maximum images forwarded per consultation; `0` means send no images |

Notes:

- `maxTranscriptChars` limits only conversation message text; the active system prompt is appended as reference material (also text-redacted) and does not count toward that character budget.
- `maxOutputTokens` defaults to 8000 rather than a smaller value: reasoning tokens from the effort level (especially high efforts) share this cap with the answer, and too small a cap can be exhausted before any answer is written.
- **Unknown config keys fail at load time**; out-of-range numbers and type errors also fail at activation and show up in the Plugins status.

## 4. Persistence and team semantics

- The advisor on/off state and model selection are persisted through the standard `command/run` + `command/done` events of the `/advisor` command itself; on restart or session resume, DSH log replay restores them. The plugin adds no session event types.
- The "team state before entering advisor mode" is stored in the sidecar file `$DSH_HOME/state/advisor-seat/<sessionId>.json`; usage records live in `<sessionId>.usage.jsonl` in the same directory.
- When enabling the advisor: if the team is currently off, record its state first, then try to enable the team; a save failure only warns and does not block enabling the advisor.
- When disabling the advisor: restore the team to off only if it was off before entering; if it was on before, keep it on; if the sidecar is missing, do not touch the team.
- **Manually disabling the team is never corrected by the plugin**; loading or restarting a session does not force the team state either.

## 5. Privacy, usage, and cost

- Each consultation records time, provider/model, reasoning effort, input/output/cache tokens, duration, outcome (`advice`/`empty`/`timeout`/`error`, etc.), transcript character count, redaction count, images sent, and whether output was truncated. `/advisor status` summarizes this session's count and tokens; when the provider does not return full usage, it shows `unknown` and does not estimate.
- Text redaction applies only to the copy sent to the advisor: `sk-…`, `ghp_/gho_/ghu_…`, `AKIA…`, `xoxb-…`, `Bearer …`, long hex (≥32), long base64-like strings (≥40), and values of `password=/token=/secret=/api_key=…`; key names, paths, and JSON structure are preserved. Disable with `redaction: false`.
- **The system prompt is sent to the advisor as reference material** (folded by section, text-redacted) so the advisor understands the current agent's constraints.
- **Images are not pixel-redacted**: when the advisor model supports vision and `images: auto`, images in the session are sent to the advisor provider you selected; if a screenshot contains sensitive information, turn `images` off or use a trusted provider.
- The plugin itself does not access the network or read/write credentials; advisor calls go through DSH's model service using your configured provider and consume that provider's quota. The plugin only counts usage; it **does not enforce a hard budget cap**.

## 6. Directory layout

```text
.
├─ package.json / package-lock.json   # bundle manifest, dependencies, and scripts
├─ cordis.patch.yml                   # inserts only this plugin's own Host row
├─ lib/                               # Host build output (ESM bundle + build-manifest.json)
├─ client-dist/                       # Web Client build output (classic script, __ModuleLoader__.load factory)
├─ src/
│  ├─ host/                           # tools, commands, projection, transcript, redaction, usage, sidecar
│  ├─ client/                         # model-menu row + custom picker overlay
│  └─ shared/                         # command syntax shared by both halves
├─ locale/{en,zh}.json                # plugin-manager display metadata
├─ icon.svg                           # original icon
├─ scripts/build.mjs                  # build Host + Client artifacts
├─ scripts/verify.mjs                 # artifact and module-contract self-check
├─ docs/
│  ├─ DESIGN.md                       # design and implementation notes (Chinese)
│  └─ DETAIL.md                       # plugin detail-page copy (Chinese)
├─ README.md / README.en.md / LICENSE / NOTICE
└─ .gitignore                         # ignores local files such as .cache/, node_modules/
```

`node_modules/` and `.cache/` exist only locally and are ignored by `.gitignore`; they are not uploaded with the repository.

## 7. Development and self-check

The repository already includes build artifacts; rebuild only after changing source code.

```powershell
# First-time build dependencies (esbuild, react); peerDependencies come from the DSH installation
npm install --legacy-peer-deps

# Rebuild lib/ and client-dist/
npm run build

# Artifact and module-contract self-check (manifest, client factory, slot registration, patch config keys, etc.)
npm run verify
```

Notes:

- `--legacy-peer-deps` avoids npm trying to install peer modules that DSH provides; they are not needed in this directory's `node_modules/` at runtime.
- The repository has no automated test suite; `npm run verify` only checks build artifacts and module contracts. After changing runtime behavior, it is recommended to create an isolated profile under a temporary `DSH_HOME`, install this directory, and verify the full lifecycle with a mock provider that needs no real credentials, to avoid affecting your real profile.
- Design details, extension points, and transcript/persistence trade-offs are in [docs/DESIGN.md](docs/DESIGN.md); plugin-manager copy is in [docs/DETAIL.md](docs/DETAIL.md).

## 8. Compatibility

- **Run target**: DSH `0.4.1-alpha.1` (Desktop / Web profile; Windows tested environment: Electron 44.11.5 / Node 24.22.3); the same build has also been tested on the Desktop profile of DSH `0.4.0-rc.2`.
- **Compatibility range**: `engines.dsh: "^0.4.0-alpha.1 || ^0.4.1-alpha.1"`. Both `0.4.1-alpha.1` and `0.4.0-rc.2` have been tested on a real installation; after upgrading to a higher 0.4.x prerelease, rebuild first and check `npm run verify` and behavior in a temporary profile.
- **Host dependencies**: `peerDependencies` are `@deepseek-ai/dsh-tools@0.4.1-alpha.1` and `@deepseek-ai/schemastery@3.21.1-alpha.1`, provided by the DSH installation directory; `lib/` does not bundle these modules. The `0.4.0-rc.2` installation actually provides `@deepseek-ai/dsh-tools@0.4.0-rc.2` and `@deepseek-ai/schemastery@3.21.0`: when `engines.dsh` is present, DSH decides compatibility by it and ignores peer versions; pnpm prints a peer-version warning on install, but it does not prevent modules from resolving by name from the installation directory and loading normally.
- **Client dependencies**: only the browser module-table baseline `react` / `react/jsx-runtime`; associated service injection keys are `remote:models` / `remote:commands` (property access remains `ctx.remote.models` / `ctx.remote.commands`).
- This package is `version: 0.2.3`, `private: true` (installed via directory link, not published as an npm package).
- Verified on a real 0.4.1-alpha.1 process: `dsh plugin add` installation, `run_code` calling `tools.consult_advisor({})` in the default Agent Mode, enable/disable commands, team sync, session restore, Web profile Host mounting, and client composite/bundle readback; the verification did not change the real `~/.dsh/profiles` contents or make real model requests.
- Verified on a real 0.4.0-rc.2 Desktop profile: `dsh-advisor-seat@0.2.3` takes effect live after installation (`application: applied`); the Host config entry and the `consult_advisor` tool/policy section mount normally; the `advisor-seat` entry in the Client `conversation.input.model.options` slot is active; the user's own tests confirmed the functionality works and meets requirements.

## 9. Known limitations

- The advisor is an **on-demand** tool: it makes a single model call; no proactive review, no automatic trigger per turn or every N steps.
- Whether the model calls the advisor is up to the model; the policy section gives triggering guidance, but the plugin cannot force a call.
- Advisor answer quality depends on the chosen model; the prompt asks for the four-part structure, but the plugin does not validate the reply structure.
- `maxTranscriptChars` is a character budget, not a token budget; the system prompt reference is appended separately and does not count toward it. Context overflow returns a readable failure notice and does not block the turn.
- Image capability relies on the provider-declared `inputModalities`; unknown or undeclared `image` is treated as no image. Images are limited only by count, not trimmed by bytes/visual tokens, and not pixel-redacted.
- The picker flattens "model × reasoning effort" into single-level rows; models with many efforts occupy multiple rows.
- The custom picker overlay uses inline geometry and theme surface tokens; after DSH changes the overlay slot structure or theme variables, position and appearance need to be rechecked.
- `defaultEnabled` is accepted and validated but has no actual effect: the plugin does not choose a model for the user.
- Usage shows `unknown` when the provider returns no usage, with no estimation; there is no hard budget cap, no consultation history panel, and the advisor is not an independent subagent and does not auto-retry.
- DSH 0.4.x is still alpha; the plugin relies on the public extension points of that version; after upgrading DSH, if loading or UI issues appear, rebuild first and check `npm run verify`.

## 10. Roadmap

- Per-session cumulative token/cost budget; reject calls over the limit.
- Consultation history panel: browse each transcript summary and advice.
- Optional proactive review mode (every turn or every N steps).
- Advisor as an independent subagent.
- Manual override for providers that support images but do not declare it (e.g., `images: force`).

## 11. License and attribution

- This package is licensed under MIT; see [LICENSE](LICENSE). Third-party attribution and copyright notices are in [NOTICE](NOTICE).
- This package initially drew on **MiniMax Code**'s advisor implementation approach (advisor call shape, configuration, transcript serialization, image handling, and the four-part answer structure), and was then independently implemented on DSH's public extension points without copying its source code. MiniMax Code is released under the MIT License, copyright MiniMax Code:
  - Repository: <https://github.com/MiniMax-AI/minimax-code>
  - License: <https://github.com/MiniMax-AI/minimax-code/blob/main/LICENSE>
  - Docs: <https://code.minimax.io/docs/code/agents/advisor>
- Other design references:
  - fromluli/dsh-advisor-mode (MIT, Copyright (c) 2026 imnairo) — Host wiring and state projection patterns: <https://github.com/fromluli/dsh-advisor-mode>
  - ccll/dsh-advisor-flow (MIT, Copyright (c) 2026 ccll) — redaction and privacy-level ideas: <https://github.com/ccll/dsh-advisor-flow>
- If code from the MIT projects above is reused or adapted later, their original copyright notice and MIT permission notice must be retained; [NOTICE](NOTICE) contains the attribution and license texts for each project.
- DeepSeek Harness and the modules distributed with it are distributed by DeepSeek under their own license; this package does not redistribute DSH code.
