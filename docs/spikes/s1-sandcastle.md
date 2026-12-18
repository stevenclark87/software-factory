# S1: Sandcastle smoke test

- Date: 2026-11-20. Spike owner: S1 agent. Plan: `docs/plan/phase-1.md` (Spikes, S1). Design: `docs/design/factory-design.md`.
- Worktree and branch: `software-factory-s1` on `spike/s1-sandcastle` (not pushed).
- Artifacts: `docs/spikes/s1-sandcastle/` (Dockerfile, `build-image.sh`, spike harness scripts, pinned `package.json` and lockfile).
- Target: a scratch clone of coach-stack at `Software_Factory_Test/factory/repos/coach-stack` (moved from `~/factory/` on 2026-11-23) (branch `factory-pilot`, HEAD `116af4f`). coach-stack's working tree was not touched.
- Pre-flight skills commit: not on factory-pilot when this ran (HEAD `116af4f`; no commit adds `.agents/skills/`, `.claude/skills/` symlinks or `skills-lock.json` changes). The scratch clone therefore uses the skills already tracked at HEAD (`.claude/skills/*` regular files, plus two symlinks `knock-cli` and `notification-best-practices`). Re-run the `--setting-sources` probe after the pre-flight commit lands.

## Decisions at a glance

| Required result | Decision | Slice consequence |
| --- | --- | --- |
| Egress case | **Sandcastle can choose the container network.** `docker({ network })` attaches the container only to the named network. Verified: `docker inspect` lists only the internal network, and an external fetch fails with `EAI_AGAIN`. | Slice 1b attaches the sandbox to the internal network directly. The move-and-disconnect fallback is not needed. The proxy must still be the only route out, so it is dual-homed (internal network plus bridge). F4 tested this with a trivial call. |
| Read-only mount | **Supported.** `docker({ mounts: [{ hostPath, sandboxPath, readonly: true }] })`. Reads work; writes fail with `Read-only file system`. | Slice 1 puts the ticket and spec files outside the worktree. The `.factory/` fallback and its diff check are not needed. |
| `--max-budget-usd` in print mode | **Works in Claude Code 2.1.311** (`error_max_budget_usd`, exit 1). **Sandcastle's `claudeCode()` cannot pass it**, nor `--max-turns` or `--setting-sources`. Passing them needs a custom `AgentProvider` that wraps `claudeCode()` and appends flags (verified in `capped-run-probe.mjs`). The check runs after each API call, so one call can overshoot the budget. | Slice 1b sets `--max-budget-usd` per step, with `--max-turns` as a backstop, through the wrapper. Each step's budget must cover the worst-case first call (see Budget section). |
| Baseline run numbers | One real `run()` on a scratch branch (Opus 5.5, confirmed from the transcript; trivial task, see F1): **$0.1801**, **3 API calls**, **14.0 s agent time**, **43.8 s wall including 21.6 s sandbox setup**. Tokens are in the table below. | Baseline for slice 1b defaults. It is a trivial task, so it is a floor, not a ticket-run estimate. Take the tracer-bullet run as the second baseline. |

Other decisions, with the plan consequence:

- **Model auth reaches the container through env at run start**, not through files or the host home. The host's Claude Code uses a managed `apiKeyHelper` that mints a gateway token. The container gets a token passed through `docker({ env })`. Consequence: slice 1 keeps the design's "API key injected at run start, scoped to the run" rule. Token lifetime for long runs is unresolved (see Unresolved).
- **`COACH_STACK_MEMORY_RUN=1` stops the memory hooks** that matter (SessionStart snapshot and the capture hooks). It does not stop the `UserPromptSubmit` skill-instructions hook. Consequence: keep the env in the profile, as the design already does.
- **`--setting-sources local` drops `CLAUDE.md` and project skills.** `--setting-sources project` keeps both. Consequence: a profile that needs `CLAUDE.md` or `.claude/skills` must not use a local-only source list. Because Sandcastle does not expose this flag, it goes through the same wrapper.
- **`exec` runs `sh -c` in the container**, not on the host. Commits made inside the sandbox land on the host clone's branch. Consequence: `ExecutionRunner` can rely on `exec` for checks and on `result.commits` for commit collection.

## Pinned versions

| Component | Pin | Evidence |
| --- | --- | --- |
| Sandcastle | `@ai-hero/sandcastle@0.14.0` (npm `latest`; GitHub tag `v0.14.0`, published 2026-11-02) | `npm view @ai-hero/sandcastle dist-tags` returns `latest: 0.14.0`. Repo `github.com/mattpocock/sandcastle` (MIT). The npm `v1-next` prerelease line is not used. |
| Claude Code (image, rev 3) | Native installer, version `2.1.311`, binary sha256 pinned per arch in the Dockerfile (amd64 `86dc1fcc…`, arm64 `2e2496c9…`). Same version as npm `@anthropic-ai/claude-code@2.1.311` (npm `stable` tag; published 2026-10-26) | `npm view @anthropic-ai/claude-code dist-tags` returns `stable: 2.1.311`. `latest` is 2.1.329, published 2026-11-19, which is under two weeks old, so it was not chosen. |
| AWS CDK CLI | `aws-cdk@2.1111.0` | Matches `infra/package.json` in coach-stack. |
| Base image | `node:20-bookworm-slim` (Node 20.20.2, npm 10.8.2, git 2.39.5) | `docker run` output in the image. |
| Sandcastle source checked | `dist/` of 0.14.0 and `docs/guide/*.md` at tag `v0.14.0` | Read via `npm pack` and `gh api`. |

Sandcastle is a TypeScript library. It does not ship a Docker image. Its `docker()` provider runs a user-built image. The provider checks for the image and its UID (`checkImageUid`). It does not build the image unless asked (`sandcastle docker build-image`).

## Method

- Docker Desktop was not running at start. It was started with `open -a Docker` and was up within 10 s. No permissions or settings were changed.
- Sandcastle source and docs: `npm pack @ai-hero/sandcastle@0.14.0` (unpacked into a scratch dir, not executed by hand), and `gh api repos/mattpocock/sandcastle/contents/docs/guide/*.md` (read-only). Relevant files: `dist/sandboxes/docker.d.ts`, `chunk-GCLEXPXG.js` (docker lifecycle), `chunk-H2PEFS4W.js` (`claudeCode()` print command), `chunk-7N7AMUYA.js` (exec). Guide pages: `sandbox-providers.md`, `branch-strategies.md`, `agent-providers.md`, `hooks.md`, `run.md`.
- Harness: `docs/spikes/s1-sandcastle/` with `@ai-hero/sandcastle` pinned to 0.14.0. Every probe is a script in that folder. Each one was run against the scratch clone, and the commands and results are quoted below.

## Results

### 1. Model auth: how it reaches the container

Host mechanism (names only, no values):

- Managed settings at `/Library/Application Support/ClaudeCode/managed-settings.json` set `apiKeyHelper` to `ug auth-token --host <workspace> --profile <profile>`. The Unity Gateway CLI mints the token. Managed `env` sets `CLAUDE_CODE_USE_GATEWAY=1`, `ANTHROPIC_BASE_URL` (a Databricks workspace gateway), `ANTHROPIC_CUSTOM_HEADERS`, `CLAUDE_CODE_API_KEY_HELPER_TTL_MS=900000`, and the model names.
- The host shell has no `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN`. The helper is the source of the token. A macOS keychain item for Claude Code also exists, but it was not used.
- Sandcastle's `docker()` forwards only the env it is given. It does not forward `process.env` (checked in the source; the probe printed no `ANTHROPIC_*` variables inside the container).

What the probes do: the host's helper output is read at run start and passed as `ANTHROPIC_AUTH_TOKEN`, with `CLAUDE_CODE_USE_GATEWAY`, `ANTHROPIC_BASE_URL` and `ANTHROPIC_CUSTOM_HEADERS`, through `docker({ env })`. Inside the container, `claude -p` authenticated and returned `OK` (`model-probe.mjs`, case 1). No token value was written to any file, log or transcript. A scan of the spike folder, the scratch clone's `.sandcastle` logs and the captured transcripts found no match.

Consequences: the helper cache TTL is 15 minutes. Whether the gateway token expires on that schedule was not tested. Runs longer than that need a refresh path (see Unresolved). `docker run -e` puts the token in the docker CLI's argument list for the duration of the call, and it is visible to anyone with `docker inspect` while the container exists. Both are acceptable for a laptop spike, not for slice 1 as written.

### 2. `exec`

Verified in `probe.mjs` and `model-probe.mjs`:

- Runs `docker exec <container> sh -c "<command>"`. The default cwd is the worktree, mounted at `/home/agent/workspace` in the container.
- Returns `{ stdout, stderr, exitCode }`. A non-zero exit is returned, not thrown.
- `sudo: true` runs as `0:0`. Not exercised, because the image has no sudo binary.
- `exec` only sees the container's env: `S1_PROBE` (passed via `docker({ env })`) appeared, and nothing else did.

### 3. Commits and branches come back to the host clone

- `branchStrategy: { type: "branch", branch }` creates a git worktree at `<clone>/.sandcastle/worktrees/<slug>` on the named branch. The repo's `.git` is mounted into the container. The files that control git behaviour are mounted read-only (`.git/config`, `.git/hooks`, `.git/info`, the worktree's `.git` file).
- The agent committed inside the container (`git add` and `git commit` in `/home/agent/workspace`). The commit appears on the host branch `spike/s1-smoke` as `a782d00`, and `RunResult.commits` lists it. The commit author came from `GIT_AUTHOR_*` and `GIT_COMMITTER_*` env vars on the agent. The container has no global git identity. Sandcastle does not copy one in for `docker()`.
- After a clean run the worktree directory is removed and the branch is kept (`worktree list` after the probe showed only the main worktree; `git branch --list spike/*` kept `spike/s1-probe`).
- Sandcastle's `result.stdout` is the agent's summarized text, not the raw stream. The raw stream-json events are in the log only on error paths.

### 4. First Dockerfile and build

File: `docs/spikes/s1-sandcastle/Dockerfile`. Script: `docs/spikes/s1-sandcastle/build-image.sh <clone>`. The script builds from a temp context containing only the committed `package.json`, `package-lock.json` and workspace manifests (`apps/*`, `infra`, `packages/*`), and tags `factory/coach-stack-node20:<rev>-<sha256(lockfile)[0:12]>`.

Contents: `node:20-bookworm-slim`, git, `@anthropic-ai/claude-code@2.1.311` and `aws-cdk@2.1111.0` installed globally, and an npm cache baked with `npm ci --ignore-scripts` (`npm_config_cache=/opt/npm-cache`, then `node_modules` removed). `USER 1000:1000`, `CMD sleep infinity`.

Two revisions:

- **Rev 1** (`factory/coach-stack-node20:1-2a0ca7eeaa5e`): cold build **28 s**. Size **1,279,694,100 bytes (1.28 GB)**. Missing `/home/agent` for uid 1000, so Claude Code could not write `~/.claude.json` (see Other findings).
- **Rev 2** (`factory/coach-stack-node20:2-2a0ca7eeaa5e`, the tag used for all later probes): adds `RUN mkdir -p /home/agent && chown 1000:1000 /home/agent`. Size **1,279,707,007 bytes**. Rebuild with cache: **1 s**.

Cache size inside the image: `/opt/npm-cache` is **154 MB**. Most of the rest is the Node base image and the global CDK and Claude Code installs.

Image checks (`docker run --rm <tag> ...`): `node v20.20.2`, `npm 10.8.2`, `git 2.39.5`, `claude 2.1.311 (Claude Code)`, `cdk 2.1111.0`, `uid=1000(node)`.

Claude Code 2.1.311 declares `engines.node >=22.0.0`. npm printed `EBADENGINE` during the image build. It ran on Node 20.20.2 anyway (`claude -p` completed in the baseline). Risk: a later Claude Code release may refuse Node 20. See Other findings.

### 5. How baked dependencies reach the mounted worktree

- Within a sandbox, `npm ci --offline --no-audit --no-fund` runs in the worktree as an `onSandboxReady` hook. The probe ran it with the container on `--network none` (checked manually with `docker run --network none`): `added 717 packages in 20s`, exit 0, 437 entries in `node_modules`, `tsc` loads.
- Within the spike's `run()` and probes, the same hook took **21.6 s** of setup time. The trust hook is a second hook in the same list.
- `node_modules` lands in the bind-mounted worktree on the host. It is gitignored in coach-stack. Nothing extra is needed to share it.
- Scripts ran (default `npm ci` includes install scripts, and `esbuild` and `tsc` worked). Only the image build used `--ignore-scripts`.

Result: `npm ci --offline` works on sandbox open. The lockfile hash in the tag changes when the lockfile changes, as the design requires.

### 6. `COACH_STACK_MEMORY_RUN=1`

Verified in the container with the scratch clone's scripts (`model-probe.mjs` cases 6a to 6c, and `hook-probe.mjs`):

- `scripts/memory/session-start.mjs` without the env: **3,499 bytes** of hook output (the OKF snapshot). With `COACH_STACK_MEMORY_RUN=1`: **0 bytes**.
- `scripts/memory/capture.mjs stop` with the env: exits 0 at once. In the baseline transcript the Stop hook summary shows `capture.mjs stop` ran for 43 ms.
- Model self-report, `model-probe.mjs` case 5 with the env, asked whether the "Project knowledge (OKF bundle" heading is in context: answered `no`. Case 3 without the env answered `no` as well, so this check is inconclusive. The hook output size is the stronger evidence.
- The hook scripts import `js-yaml`, which is a root dev dependency. Without `npm ci` they fail with `ERR_MODULE_NOT_FOUND`. Claude Code keeps going, but the memory is not written. The `onSandboxReady` install order matters.
- Not stopped by the env: the `UserPromptSubmit` skill-instructions hook (`.claude/hooks/skill-instructions-hook.sh`). It prints "Proceeding without skills" in print mode.

Result: the env stops the memory snapshot and the capture hooks. Keep it in the profile.

### 7. `--setting-sources`

`model-probe.mjs` case 3 and 4, `hook-probe.mjs` C and D. Each question was answered by Haiku 5.5 with yes or no. Haiku's self-report is the only evidence here, so the results are indicative:

| Source list | CLAUDE.md (coach-stack) | Project skill (`react`) | Memory heading |
| --- | --- | --- | --- |
| default (`user,project,local`) | yes | yes | no (case 3; see section 6) |
| `--setting-sources local` | **no** | **no** | no |
| `--setting-sources project` | yes | yes | no |

Result: `local` drops `CLAUDE.md` and `.claude/skills`. `project` keeps both. Sandcastle does not expose this flag, so the wrapper is needed. Not tested: whether `local` also drops the project's hooks and permissions. The memory hooks live in `.claude/settings.json`, so they would also be dropped. That is an inference, not a measurement.

### 8. Egress case

`egress-probe.mjs`, with `docker network create --internal s1-egress-test`:

- `container networks: s1-egress-test`. Only the named network was attached.
- External fetch: `blocked EAI_AGAIN`, exit 0.
- In the default bridge network the same fetch to the npm registry returned 200 (`probe.mjs`), so the difference is the network choice.

Result: Sandcastle lets us choose the container's network. Slice 1b does not need the move-and-reconnect fallback. The model API is only reachable through the dual-homed proxy, which F4 and F9 later built and tested.

### 9. Read-only mount

`probe.mjs`, with `mounts: [{ hostPath, sandboxPath: "/mnt/ticket", readonly: true }]`:

- `cat /mnt/ticket/ticket.md` returned the fixture.
- `touch /mnt/ticket/x` returned `Read-only file system`.

Result: supported. The fixture is a harmless file under `Software_Factory_Test/factory/spike-s1/ro-fixture/`, not in any repo.

### 10. `--max-budget-usd` in print mode

Claude Code 2.1.311 `--help`: "Maximum dollar amount to spend on API calls (only works with --print)".

- `model-probe.mjs` case 2, `--max-budget-usd 0.0001` with Haiku: `"subtype":"error_max_budget_usd","is_error":true`, exit 1. Cost reported `$0.00032`.
- `capped-run-probe.mjs`, the same flag passed through `run()` by a custom `AgentProvider` (`buildPrintCommand` appends `--max-turns 1 --max-budget-usd 0.0001`): the log shows `error_max_budget_usd` with `Reached maximum budget ($0.0001)`, and Sandcastle rejects with `claude-code-capped exited with code 1`. The flags reached the CLI.
- `--max-turns` is accepted in print mode (all probes used it).

Budget behaviour: the check runs after each API call. The first call of a fresh session writes about 17k to 31k cache-creation tokens, so the budget is exceeded by at most one call's cost. Haiku first call: $0.0023 measured. Opus first call: not measured; the baseline total ($0.18 over 3 calls) suggests a few cents per first call, but this is an estimate.

### 11. Baseline run (`baseline-run.mjs`)

One real `run()` on branch `spike/s1-smoke`, model `system.ai.claude-opus-5-5`, one iteration, a trivial task (read the read-only fixture, write one line to `s1-smoke/notes.txt`, commit it). The agent made two Bash tool calls and committed `a782d00`.

| Metric | Value | Source |
| --- | --- | --- |
| Total cost | **$0.1801** | `cost-state.totalCostUSD` in the captured session transcript |
| API calls | 3 | session transcript |
| Input / output tokens | 6 / 686 (+52 thinking) | `cost-state.modelUsage` |
| Cache creation / read tokens | 30,856 / 60,378 | assistant `usage` sums |
| Agent time | 14.0 s total (13.0 s in API) | `cost-state` `totalDuration`, `totalAPIDuration` |
| Run wall time | 43.8 s, of which 21.6 s sandbox setup (install and trust hooks) | `run()` timing and log |

Where the numbers come from: `RunResult` does not carry cost. The cost and token numbers are read from the captured session transcript under `~/.claude/projects/...` (Sandcastle's default `captureSessions`). The factory's cost accounting should read that file (or the stream-json log on error paths) rather than `RunResult`.

## Other findings

1. **Sandcastle's `claudeCode()` is missing the flags the design needs.** It passes `--dangerously-skip-permissions` by default, or `--permission-mode` if `permissionMode` is set. It has no `--max-turns`, `--max-budget-usd`, `--setting-sources`, `--allowedTools` or `--disallowedTools`. The design's `tools.allow`/`deny` cannot be enforced through `run()` options alone. The wrapper in `capped-run-probe.mjs` is the working pattern. It should live behind `ExecutionRunner` and be pinned with the Sandcastle version.
2. **Workspace trust gates project settings.** Without trust, Claude Code logs `Ignoring 7 permissions.allow entries from .claude/settings.json: this workspace has not been trusted`. The message points at `projects["/home/agent/workspace"].hasTrustDialogAccepted` in `~/.claude.json`. Sandcastle creates `/home/agent` as root, so the write fails until the image pre-creates the directory for uid 1000 (rev 2). The trust hook in the probes writes that flag at sandbox open. The warning no longer appeared in the rev 2 runs. Decision (follow-up): factory permissions do not depend on trust. Slice 1 verifies that generated settings and `--allowedTools`/`--disallowedTools` apply without it (F3). The sandbox-local trust write is not used.
3. **Node 20 vs Claude Code's engines field.** Decision (follow-up): Claude Code is now installed with the native installer, so the engines field no longer applies (rev 3, see F5). Claude Code 2.1.311 declares `node >=22.0.0`. It ran on Node 20.20.2 here. The design pins Node 20. If a later Claude Code pin needs Node 22, the image changes with it.
4. **Git identity is absent in the container** (`git config --global user.name` is empty). Commits need `GIT_AUTHOR_*` and `GIT_COMMITTER_*` on the agent, or an explicit identity in the factory's commit step.
5. **Only explicit env reaches the container.** This is good for secret hygiene. It also means every needed variable (gateway URL, headers, token, `COACH_STACK_MEMORY_RUN`) has to be listed in the profile or the runner.
6. **Image size is 1.28 GB.** The baked cache is 154 MB. The design does not set a size target. A slimmer base would have to be measured.
7. **Skill and memory hook lines.** The `UserPromptSubmit` skill hook prints "Proceeding without skills" in print mode. In the baseline the agent said it had no skills, even though the tracked `.claude/skills` were present in the clone. This shows that trust and settings sources decide what the agent sees, and the skills check (S2 and 7a) should confirm it under the final settings.

## Follow-ups (second pass, 2026-11-20)

Decisions are recorded in `docs/adr/0003-sandbox-decisions-from-s1.md`. Pre-flight pin used: coach-stack `factory-pilot` at `53f68b2`. The scratch clone was reset to it.

### F1. Baseline model confirmed: Opus 5.5

Evidence from the captured transcript of the baseline run (`~/.claude/projects/-Users-sclark-factory-repos-coach-stack/9e360e7a-*.jsonl`): every `assistant` event has `message.model` = `system.ai.claude-opus-5-5`; every `api-request` event has `params.model` = the same; `cost-state.modelUsage` has that single key. The gateway served Opus. The stream-json `init` event was not captured for this run, so the assistant `message.model` field is the evidence.

Consequence: the $0.18 baseline is an Opus run, but the task was trivial (2 tool calls, 686 output tokens). It is **not representative of a ticket**. Slice 1b limit defaults come from the tracer-bullet run and M1 on the profile's model (`claude-opus-5-5`), not from this run.

### F2. `--setting-sources` rerun (Haiku, `--max-turns 1`, trust not accepted)

Evidence is the stream-json `system`/`init` event, its `hook_started` events, the session transcript's `attachment` events and stderr. Not the model's answers. Script: `docs/spikes/s1-sandcastle/setting-sources-probe.mjs`.

| Case | `init.skills` | `init.agents` | CLAUDE.md loaded (transcript `instructions` attachment) | Hooks run | stderr "Ignoring 7 permissions.allow" |
| --- | --- | --- | --- | --- | --- |
| default | 46 names, including project skills (`react`, `tdd`, `add-screen`, ...) | includes project agents (`backend-engineer`, ...) | yes: `/home/agent/workspace/CLAUDE.md` | `SessionStart:startup`, `UserPromptSubmit` | yes |
| `--setting-sources project` | same as default | same as default | yes, same path | same as default | yes |
| `--setting-sources local` | 16 names, no project skills (`deep-research`, `dataviz`, ...) | builtin only (`claude`, `Explore`, `general-purpose`, `Plan`, `statusline-setup`) | **no** (no `instructions` attachment) | **none** | no (project settings not read) |

Findings: `project` keeps CLAUDE.md, project skills, project agents and the project hooks. `local` drops all four, and also the project permissions (the allow entries are not read at all). The `init` event's `memory_paths` only names the auto-memory directory, so CLAUDE.md is evidenced by the `instructions` attachment, not by the init event. Not tested: a user-level source, and whether a `local` run still enforces a deny rule from another source.

### F3. Factory permissions apply without workspace trust

Script: `docs/spikes/s1-sandcastle/permission-probe.mjs`. `--permission-mode default`, trust not accepted, Haiku, `--max-turns 3`, `curl --version` requested.

- A, `--disallowedTools 'Bash(curl *)'`: `tool_result` with `is_error: true` and "Permission to use Bash with command curl --version has been denied."; `result.permission_denials` lists the call.
- B, `--settings` file with `permissions.deny: ["Bash(curl *)"]`: the same denial.

Decision: permissions come from the generated settings and `--allowedTools`/`--disallowedTools`, not from trust. The wrapper must replace Sandcastle's default `--dangerously-skip-permissions` with an explicit `--permission-mode`.

### F4. Credential-injecting proxy works (dual-homed proxy, internal-only sandbox)

Scripts: `docs/spikes/s1-sandcastle/proxy-probe.mjs` with `credential-proxy/proxy.mjs`. Image rev 3.

- Network `s1-internal` (`--internal`). Proxy container (`node:20-bookworm-slim`, `proxy.mjs` mounted read-only) attached to `s1-internal`, then `bridge` (`docker network connect`). `docker inspect` on the proxy lists `bridge s1-internal`.
- The real token was written into the proxy's own file `/run/s1/token` by `docker exec -i` over stdin, with umask 077. It was not in any environment variable or command argument. The upstream base URL and the gateway headers are proxy env (not secret).
- The sandbox: `docker({ network: "s1-internal", env: { ANTHROPIC_BASE_URL: "http://s1-proxy:8080", ANTHROPIC_AUTH_TOKEN: <dummy> } })`. Gateway mode is off (see below).
- `docker inspect` on the sandbox lists only `s1-internal`. External fetch: `blocked EAI_AGAIN`.
- `claude -p` (Haiku, one turn) through the proxy: `subtype: success`, `result: "OK"`, cost `$0.0025`. Proxy log: `POST /v1/messages?beta=true -> 200`.
- `docker inspect` on the sandbox: its env contains the dummy value and does **not** contain the real token. The proxy's inspect also does not contain it.

Gateway mode (`CLAUDE_CODE_USE_GATEWAY=1`) refused the plain-HTTP proxy URL ("Gateway URL must use https://"). With gateway mode off, Claude Code uses the http proxy URL and works. The proxy is on a private network, so the sandbox-to-proxy hop is not public. TLS to the proxy is an alternative if a reviewer wants it.

Result: **the proxy approach works for a trivial run.** Slice 1b uses it. It does not remove the refresh problem, it moves it: the proxy's token is minted on the host (15-minute helper TTL), so the worker must rewrite the proxy's token file before it expires. That refresh is not tested beyond the single call. The allowlist itself is not built (slice 1b).

### F5. Native installer, rebuild as rev 3

- `Dockerfile` (rev 3): Claude Code installed with `https://claude.ai/install.sh` run with `HOME=/opt/claude` and the pinned version `2.1.311`. The binary's sha256 is checked against the pinned checksum for the architecture (`CLAUDE_CODE_SHA256_AMD64` `86dc1fcc...`, `CLAUDE_CODE_SHA256_ARM64` `2e2496c9...`), taken from `https://downloads.claude.ai/claude-code-releases/2.1.311/manifest.json`. `DISABLE_AUTOUPDATER=1`. The manifest's `manifestSignatureEnforcement` reads `flag`, so the pinned sha256 in the Dockerfile is the control.
- Node stays 20.20.2. Claude Code no longer comes from npm, so there is no `EBADENGINE` warning.
- Build: **29 s** (layers cached except the Claude Code install), image **1,281,206,262 bytes**. Build-time `sha256sum -c` passed. In the image: `claude --version` 2.1.311, `cdk` 2.1111.0, `git` 2.39.5, uid 1000. A bare `claude -p` with no credential prints "Not logged in", as expected; the authenticated run through the proxy used this image.
- Tag: `factory/coach-stack-node20:3-2a0ca7eeaa5e`.
- To bump Claude Code: change the version and both checksums from the new release's manifest, then rebuild. A mismatch fails the build.

### F6. Status of earlier items

- Node engines field: resolved by the native installer (F5). The Node 20 end-of-life upgrade is a separate coach-stack ticket.
- Workspace trust: not relied on; permissions verified without it (F3).
- Budget: the step limit is the remaining ticket budget minus about one call. It is a one-call overshoot limit, not a hard cap.
- Model: Opus 5.5 confirmed (F1).

### F7. How the credential reaches HTTPS traffic (round 3, subscription credential)

Answer, from the proxy code and the probes:

- The sandbox speaks **plain HTTP** to the proxy. `ANTHROPIC_BASE_URL=http://<proxy>:8080` on the internal Docker network. The recorder logged the request as a plain `POST /v1/messages?beta=true` request line, which only a non-CONNECT HTTP request produces. The sandbox sets no `HTTPS_PROXY`, so there is no CONNECT tunnel.
- The proxy opens its **own TLS connection upstream** (`https.request` to the upstream host, system CA store). There is no TLS interception, and no CA in the sandbox.
- Correction to the round-1 note: gateway mode refused the `http://` base URL. OAuth mode has no gateway flag, and Claude Code accepted the `http://` base URL in the dummy-token run.
- Not injectable through this path: any request Claude Code sends to a host other than `ANTHROPIC_BASE_URL`. The internal network gives those hosts no route (DNS `EAI_AGAIN`, tested in S1 round 1). With `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` the telemetry, updater and feedback calls are off. The dummy-token run reached the base URL only. Unverified: OAuth profile lookups and token refresh, which need a successful response or a real token. The real-token run decides this.

### F8. Dummy-token request log (`CLAUDE_CODE_OAUTH_TOKEN` dummy, no real credential in the sandbox)

Script: `docs/spikes/s1-sandcastle/oauth-dummy-probe.mjs`, recorder: `docs/spikes/s1-sandcastle/credential-proxy/recording-proxy.mjs` (answers 401, forwards nothing). Image rev 3, internal network only, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`, and no `ANTHROPIC_AUTH_TOKEN` or `ANTHROPIC_API_KEY` in the sandbox environment (checked in the sandbox: count 0).

- Paths: `POST /v1/messages?beta=true`, twice (one retry after the 401). No other path reached the recorder.
- Auth-related headers:
  - `authorization: Bearer dummy-s1-oauth-not-a-credential` (OAuth mode sends the `CLAUDE_CODE_OAUTH_TOKEN` value as a Bearer).
  - `x-api-key`: absent.
  - `anthropic-beta`: `oauth-2025-04-20,interleaved-thinking-2025-05-14,context-management-2025-06-27,claude-code-20250219,per-turn-control-2026-07-01,mid-conversation-tool-changes-2026-07-01,thinking-token-count-2026-05-13,advanced-tool-use-2025-11-20,effort-2025-11-24,extended-cache-ttl-2025-04-11`.
  - `anthropic-version: 2023-06-01`; `anthropic-dangerous-direct-browser-access: true`.
- Other header names: accept, content-type, user-agent, x-claude-code-session-id, x-stainless-arch, x-stainless-lang, x-stainless-os, x-stainless-package-version, x-stainless-retry-count, x-stainless-runtime, x-stainless-runtime-version, x-stainless-timeout, x-app, connection, host, accept-encoding, content-length.
- No gateway header (`x-databricks-*`) is sent in this mode.
- Debug stderr: only the untrusted-workspace warning, and no DNS or connection error naming a host. This is an inference from absence, since `--debug` printed no host lines in `-p` JSON mode.

Consequence: the proxy must replace `authorization`, drop `x-api-key`, and keep `anthropic-beta`. Nothing else needs replacing. The OAuth proxy mode was unit-tested against a local self-signed upstream on the host (the upstream saw `Bearer <test value>`, `anthropic-beta` kept, `x-api-key` absent, status 200). That test used `NODE_TLS_REJECT_UNAUTHORIZED=0` for the local upstream only.

### F9. Long run (>15 minutes): host-spaced, passed

Two attempts. The first (one sleep inside one turn, 2026-11-23 19:35) stopped at its first Bash call: the agent's Bash tool blocked a standalone `sleep 60`, so 0 of 17 calls ran. That was a test-design failure, not a credential failure. Its output is in `factory/spike-s1/long-run/`.

The second, the one that counts (2026-11-23, 19:38 to 20:00): `docs/spikes/s1-sandcastle/long-run-spaced-test.mjs`. The host waits between calls with `setTimeout`, so the agent never sleeps. All four calls ran in ONE sandbox, which stayed up for the whole test. The OAuth-mode proxy and the internal network stayed up too. The token came from a 0600 file outside the repo, and it was never printed.

| Call | Scheduled (min from call 1) | Started (UTC) | Kind | Subtype | Model | Output tokens | Cache create / read | API-equivalent cost | Upstream statuses | 401/403 | Sandbox stderr errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 0 | 19:38:33.7 | fresh | success | claude-haiku-5-5 | 39 | 17348 / 13741 | $0.00363 | 200 | 0 | 0 |
| 2 | 8 | 19:46:33.8 | fresh | success | claude-haiku-5-5 | 5 | 17348 / 13741 | $0.00361 | 200 | 0 | 0 |
| 3 | 16 | 19:54:33.8 | **resume of call 1** | success | claude-haiku-5-5 | 5 | 565 / 31089 | $0.00405 | 200 | 0 | 0 |
| 4 | 20 | 19:58:33.8 | fresh | success | claude-haiku-5-5 | 6 | 17349 / 13741 | $0.00361 | 200 | 0 | 0 |

- Every call returned its expected word (ONE, TWO, THREE, FOUR). Calls 3 and 4 were past 15 minutes, and all of them succeeded.
- Call 3 resumed call 1's `session_id` (`ee6791a7-…`). The cache-read count (31089) and the small cache write (565) show the earlier context was loaded. Resume works in a container that stays up. It did not need a new sandbox.
- Cost figures are API-equivalent (ADR 0004), not spend.

Proxy log (`factory/spike-s1/long-run/proxy-requests.log`, saved before cleanup): four lines, all `oauth POST /v1/messages?beta=true host=api.anthropic.com -> 200`. Distinct hosts: one (`api.anthropic.com`). Distinct paths: one (`/v1/messages?beta=true`). No 401, 403, or upstream error. The log records paths, hosts and statuses only, with no header values.

Other hosts: none visible. The proxy log shows only the upstream host. The sandbox stderr of each call had zero DNS, connection or auth error lines. That is absence of evidence from the logs, not a network trace. A bearer-token call to a non-base host would fail on the internal network and show as a stderr error. None did.

Token scan (counts only, comparing against the file's contents inside a script): the long-run output dir (15 files) had 0 matches for the full token, the first 24 characters, or the last 24 characters. The worktree (82 files) had 0 matches.

Result: the one-year setup-token and the OAuth-mode proxy kept working for more than 15 minutes, and a resumed session worked at t=16. The >15-minute TODO is closed.

### F10. Slice 1 pre-work at 8f9c82e

Pin and setup:

- coach-stack pin: `factory-pilot` at `8f9c82e` (`origin/factory-pilot`). The scratch clone was detached at `8f9c82e`. Its local `factory-pilot` branch was `53f68b2`, a different commit with the same message. The F1 to F9 follow-ups ran against `53f68b2`. Local `factory-pilot` was then reset to `origin/factory-pilot` (`8f9c82e`) for these probes. Whether `53f68b2` already contains the 7a skills commit was not checked.
- Image: `factory/coach-stack-node20:3-2a0ca7eeaa5e`, not rebuilt. The pin's `package-lock.json` hashes to `2a0ca7eeaa5e`, the same as the rev 3 tag.
- Models: `claude-haiku-5-5` and `claude-opus-5-5`, called directly over OAuth through the credential proxy (MODE=oauth, dummy `CLAUDE_CODE_OAUTH_TOKEN` in the sandbox, `--internal` network). Trust was never accepted. No `hasTrustDialogAccepted` write was used.
- Scripts: `docs/spikes/s1-sandcastle/slice1-lib.mjs`, `slice1-sandbox-probes.mjs` (probes 1, 2, 5 and the first probe 3 attempt), `slice1-opus-probe.mjs` (probe 3 retry), `slice1-stdout-probe.mjs` (probe 4), `slice1-token-scan.mjs`. Raw output is in `factory/spike-s1/slice1/` (outside the repo).

Results:

| # | Probe | Result | Evidence |
| --- | --- | --- | --- |
| 1 | `--setting-sources project` at the pin | Passes. CLAUDE.md, the project skills, the project agents and the SessionStart hook all load. `local` drops all four. | `sandbox-probes/p1-project.jsonl` init: 47 skills, all 31 `.claude/skills` entries present, none missing, plus 16 user or plugin skills. 15 agents, including the project's. Transcript `instructions` attachment names CLAUDE.md. `hook_started`/`hook_response` for `SessionStart:startup`. `p1-local.jsonl`: 17 skills (1 of the 31), 5 built-in agents, no `instructions` attachment, no hooks. |
| 2 | coach-stack settings with an untrusted workspace | Factory deny and factory allow apply. Coach-stack `ask` and `deny` still apply. Coach-stack `defaultMode` and its `allow` list do not. See below. | `sandbox-probes/p2-*.jsonl`, `permission_denials`, `tool_result` events. |
| 3 | Opus over OAuth, one call | Passes on the retry. The first attempt, with a $0.10 cap, hit `error_max_budget_usd` before replying. The retry with a $0.50 cap succeeded. | `p3-opus.json` (first attempt): model call made, `total_cost_usd` 0.2456, `terminal_reason` `budget_exhausted`. `opus-probe/summary.json` (retry): `subtype` success, `result` OK, served `claude-opus-5-5`, `total_cost_usd` 0.1426, cache creation 17,490, cache read 12,961, output 4. |
| 4 | Sandcastle `result.stdout` format | Summarized text, not raw stream-json. §3 is right. | `stdout-probe/summary.json`: `stdout` is `DONE` (4 bytes). The tee'd raw stream has 8 JSON lines (`system:hook_started`, `hook_response`, `init`, `assistant`, `rate_limit_event`, `user`, `result:success`). Cost and tokens must come from the `result` event, not `RunResult`. |
| 5 | Memory snapshot unwrap | Passes. With the variable unset, the envelope is `hookSpecificOutput` with `hookEventName` SessionStart. With the variable set, no snapshot is emitted. | `sandbox-probes/p5-session-start-unset.json`: 3,499 bytes of stdout. `hookSpecificOutput.additionalContext` is 3,403 bytes. `p5-session-start-set.json`: 0 bytes. `p5-claude-set` run: SessionStart hook ran with `output_bytes` 0. |

Probe 2, answer by answer. Evidence is from `permission_denials` and `tool_result` events, and `init.permissionMode`. The model's own report was not used.

- (a) `defaultMode`. The project's `defaultMode: acceptEdits` did not apply. With `--setting-sources project` and no mode flag, `init.permissionMode` is `default` (`p2a-project-noflag`). With `--permission-mode acceptEdits` it is `acceptEdits` (`p2-alt-acceptedits-edit`). Untrusted-workspace status is the likely cause, but a trusted run was not made, so the cause is inferred.
- (b) `ask: Edit(*)`. The project `ask` rule blocks an edit in print mode. In the control run (project sources only), a Bash redirect into the worktree returned "needs approval", and a Write call returned "haven't granted it yet". Two denials, and the run ended with `error_max_turns`. Under the factory settings the same Bash-redirect edit succeeded, with no denials and the file present (`p2-factory-edit`). So factory `allow` overrode the project `ask` for that path. Caveat: the model used Bash. With `--allowedTools Edit Write` (`p2-alt-flags-edit`), the Write tool succeeded and the Bash redirect still needed approval. The Edit and Write tools under the factory settings file were not tested on their own.
- (c) `curl` and `.env`. Denied under the factory settings. `curl --version` returned "Permission to use Bash with command curl --version has been denied", and `Read` of `.env` returned "File is in a directory that is denied by your permission settings" (`p2-factory-curl`, `p2-factory-env`). The control run denied both as well, so coach-stack's own deny rules are honoured without trust. The two checks cannot separate the factory layer from coach-stack's. A factory-only marker, `Bash(hostname)`, is not in coach-stack's settings. It was denied under the factory settings (`p2-factory-host`) and allowed in the control (`p2-control-host`, 0 denials). So the factory deny layer applies.
- (d) Edit inside the worktree. Succeeds under the factory settings (`p2-factory-edit`: exit 0, `hello` printed, file present in `ls`). The factory settings file was mounted read-only (`touch` failed with "Read-only file system").

Coach-stack and factory settings: both apply. Coach-stack's settings did not override the factory's in any tested case. The factory's deny applied, and the factory's allow beat coach-stack's `ask` for the edit. But coach-stack's `deny` and `ask` are not removed either. `--setting-sources project` keeps them, and `--setting-sources local` would drop CLAUDE.md and the skills (F2). So the effective permissions are the union of coach-stack's project rules and the factory rules. The factory cannot remove a coach-stack `deny` or `ask`. The untrusted-workspace warning, "Ignoring 7 permissions.allow entries", is the coach-stack `allow` list. Those seven entries are ignored, and the `defaultMode` is ignored. Factory permissions must therefore come from the factory settings and `--allowedTools`, not from coach-stack's `allow` list. This is a finding for the design and for `ClaudeCodeAdapter.prepare`.

Other notes:

- Probe 2 `error_max_turns` on the control edit and the alternative flags edit: the two-turn limit was too small for the model's retry. Those cases are read for their denials, not for pass or fail.
- Probe 4, first attempt: Sandcastle rejected the run because `COACH_STACK_MEMORY_RUN` was set on both the agent provider and the sandbox. The agent-side key was removed and the probe was re-run once.
- Budget: a first Opus call costs about $0.14 to $0.25 in the measured runs (S1 had estimated "a few cents"). The first attempt at $0.10 was exhausted on the first call. Per-step budgets must cover a first call.
- The S1 Unresolved item about the pre-flight skills commit is closed: probe 1 ran at 8f9c82e, with the skills present.
- Token scan (counts only, by `slice1-token-scan.mjs`, full token, first 24 and last 24 characters): 0 matches across the probe output tree, the worktree and the diff against `origin/main`. Re-run after the doc commits, with the count recorded in the handback.

### F11. Edit, Write and rm under factory settings; per-skill deny (8f9c82e and 658b812)

Pin and setup: the same image, proxy and untrusted workspace as F10. Haiku, `--max-turns 3`,
`--setting-sources project --settings <factory settings> --permission-mode default`. Bash was disallowed for the
Write and Edit cases so the model had to use those tools. Script: `slice1-edit-skill-probes.mjs`. Raw output:
`factory/spike-s1/slice1/edit-skill-probes/` (8f9c82e), `edit-skill-probes-658b812/` and `skill-probes-tdd/`
(8f9c82e). Results come from `permission_denials` and from the file system after each run.

Probe 6, Edit, Write and rm:

| coach-stack commit | Settings | Write tool | Edit tool | `rm` (Bash) | `git push` | `.env` read |
| --- | --- | --- | --- | --- | --- | --- |
| `8f9c82e` | project only (control) | denied | denied | denied | | |
| `8f9c82e` | factory | **works** | **denied** ("haven't granted it yet") | **denied** | | |
| `8f9c82e` + shared `ask` reduced to `git push` (in the sandbox only) | factory | works | works | works | denied | denied |
| `658b812` (that change, committed) | factory | works | works | works | denied | denied |

- At `8f9c82e`, coach-stack's shared `ask: ["Edit(*)", "Bash(rm *)"]` beats the factory's `allow: Edit(./**)` and
  `Bash(rm slice1-*)`. In print mode an `ask` is a denial. The factory `Write(./**)` allow did win, because no
  `ask` names Write. This corrects F10 (b): the Bash-redirect edit there succeeded only because no rule asked for it.
- coach-stack `658b812` moves `Edit(*)` and `Bash(rm *)` to `.claude/settings.local.json` (gitignored, so it applies
  only to interactive sessions on the machine that has it). The `git push` ask and the `.env` and `curl` denies stay
  in the shared file. Factory Edit, Write and rm then work, and push and `.env` are still blocked.
- Without the factory settings, the untrusted workspace denies all three: coach-stack's `allow` list is ignored, so
  only the factory supplies allows.
- Design rule: a target repo's shared Claude settings contain only restrictions that should also bind factory agents.

Probe 7, per-skill deny:

- `grill-with-docs`, `triage`, `wayfinder`, `setup-matt-pocock-skills`, `to-spec`, `to-tickets`, `implement` and
  `improve-codebase-architecture` have `disable-model-invocation: true` at `8f9c82e`. The Skill tool refuses them
  ("cannot be used with Skill tool due to disable-model-invocation"), with or without a deny rule.
- `Skill(<name>)` works as a permission rule. With `tdd` (model-invocable): no rule, the Skill tool launches it;
  `deny: ["Skill(tdd)"]` in the factory settings, or `--disallowedTools 'Skill(tdd)'`, gives a `permission_denials`
  entry and "Skill execution blocked by permission rules".
- Two gaps. A prompt that starts with `/tdd` still loads the skill under the deny rule, because a slash command in the
  prompt is expanded before any tool call. And a `Skill` deny does not stop `Read` of the skill's `SKILL.md`.
- `grill-with-docs` at `8f9c82e` only says to call the Skill tool for `grilling` and `domain-modeling`. Neither skill is
  installed in coach-stack (`.agents/skills/`, `.claude/skills/`, `skills-lock.json`), so `grill-with-docs` cannot
  work as committed. Fixed in coach-stack `334533c`, which installs both from `mattpocock/skills` and re-pins
  `skills-lock.json`. `domain-modeling` defaults to `docs/adr/`; S2 records whether the repo's
  `docs/architecture/adrs/` config wins.

Token scan: 0 matches (full, first 24, last 24 characters) across `factory/spike-s1/slice1/` and the worktree.

### F12. Tool allow rules for the web profile (coach-stack 334533c)

Question: does the web profile need explicit allow rules for Glob, Grep and Skill, and do its exact script rules work?
Setup as F10 and F11: image `factory/coach-stack-node20:3-2a0ca7eeaa5e`, proxy, untrusted workspace, Haiku,
`--max-turns 3`, `--setting-sources project --permission-mode default`, factory settings built from the `tools`
block of `config/profiles/web.json` and mounted read-only. "Explicit" adds `Glob`, `Grep` and `Skill(tdd)` to the
allow list. Script: `slice1-tool-allow-probe.mjs`. Raw output: `factory/spike-s1/slice1/tool-allow-probe/`
(`summary.json` plus one `.jsonl` per case). Evidence is `permission_denials` and `tool_result` events.

| Case | No explicit allow | Explicit allow |
| --- | --- | --- |
| Glob `*.md` | No denial. Glob is not offered in the session (tool search found no match); the model used `find` through Bash, which ran | No denial. "No such tool available: Glob"; the model fell back to `find` |
| Grep a word in README.md | No denial. "No such tool available: Grep"; fell back to `grep` through Bash, which ran | Same |
| Skill `tdd` | Ran ("Launching skill: tdd"), no denial | Same |
| `npm run -w apps/web lint` (listed) | Ran, no denial (the script exited 1 on lint errors in coach-stack, not on permissions) | n/a |
| `npm run -w apps/web build` (not listed, control) | Denied: "This command requires approval"; recorded in `permission_denials` | n/a |

Findings:
- Glob and Grep are absent in this headless sandbox, so an allow rule changes nothing. Skill needs no allow rule. None of the three is added to web.json.
- Read-only shell commands such as `find` and `grep` run without an allow rule, so search still works.
- An unlisted npm script is denied and shows up in `permission_denials`, so exact script rules work and the tracer can report them.
- coach-stack has no typecheck script at this pin, so the profile allows only `test` and `lint` for `apps/web`. The root `lint` and `test` run every workspace and are left out.

## Unresolved

- **Token refresh for the proxy.** The proxy holds a host-minted token (15-minute helper TTL). Runs longer than that need the worker to rewrite the proxy token file before it expires. Tested for 20 minutes with four host-spaced calls, one resumed (F9).
- **Allowlist and dual-homed hardening.** The dual-homed proxy works for one trivial call (F4). The allowlisting proxy, the TLS question, and whether the proxy blocks other egress are slice 1b work.
- **`--setting-sources local` and a deny rule from another source.** Hooks, skills, agents and CLAUDE.md dropped in F2; whether `local` still enforces a deny rule from another source was not tested.
- **Context inventory relied on Haiku's self-report.** Yes or no answers are a weak check. The memory hook output size (3,499 bytes versus 0) is the stronger evidence for section 6.
- **Budget overshoot size on Opus.** The first-call overshoot was measured on Haiku ($0.0023) and estimated for Opus. A per-step budget should be set from measured first-call costs on the profile's model.
- **Performance on macOS bind mounts.** `npm ci` on a bind-mounted worktree took 20 s; a large repo or heavier tests were not measured.
- **Pre-flight skills commit.** Closed: F10 probe 1 re-ran the skills check at `8f9c82e`.

## Commands run (summary)

```
docker info                                                    # daemon up after `open -a Docker`
npm view @ai-hero/sandcastle dist-tags ; npm pack @ai-hero/sandcastle@0.14.0
gh api repos/mattpocock/sandcastle/contents/docs/guide/<page>.md
git -C <root>/software-factory worktree add ../software-factory-s1 -b spike/s1-sandcastle
git clone --branch factory-pilot <root>/coach-stack <Software_Factory_Test>/factory/repos/coach-stack
docs/spikes/s1-sandcastle/build-image.sh <Software_Factory_Test>/factory/repos/coach-stack          # rev 1, then rev 2
node probe.mjs ... ; node model-probe.mjs ... ; node hook-probe.mjs ...        # token from `ug auth-token`, set in-process only
node egress-probe.mjs ... (with docker network create --internal)
node capped-run-probe.mjs ... 0.0001 ; node baseline-run.mjs ...
```

Scratch branches created in the scratch clone (not pushed): `spike/s1-probe`, `spike/s1-model-probe`, `spike/s1-egress-test`, `spike/s1-capped`, `spike/s1-smoke`.
