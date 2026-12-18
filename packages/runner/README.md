# @factory/runner

Sandbox image, `ExecutionRunner` and the `HarnessAdapter` seam with `ClaudeCodeAdapter` for the factory.

- `image/Dockerfile`: Node 20, git, CDK CLI 2.1111.0, Claude Code 2.1.311 (native installer, per-arch sha256), baked npm cache. Derived from the S1 spike rev 3.
- `imageTag(...)`: `factory/<repo>-node20:<rev>-<lock12>-<docker12>`; hashes the committed lockfile and the Dockerfile.
- `collectBuildContext({clone, ref})`: reads manifests at a commit via `git ls-tree`/`git show`, so working-tree edits never leak in.
- `buildImage(...)`: builds if the tag is missing (or `rebuild`), always runs the in-image checks, returns `{tag, imageId, commitSha, buildSeconds, sizeBytes, checks}`.

## ExecutionRunner (slice 1 subset)

- `ExecutionRunner`: `openSandbox(job, {runKey, profile, imageTag, mounts})` returns `{id, branch, worktreePath}`; `exec(handle, argv, {env?, timeoutMs?})` returns `{exitCode, stdout, stderr}`; `closeSandbox(handle)` keeps the branch, removes everything else, and is idempotent. No Sandcastle types in the signatures; only `localDockerRunner.ts` imports `@ai-hero/sandcastle` (pinned 0.14.0).
- `LocalDockerRunner({factoryHome, clone})`, per run: an `--internal` network and a credential proxy named from the run key (`factory-<slug>-<hash8>-net|-proxy`, at most 63 chars); the proxy (`node:20-bookworm-slim` running `proxy/proxy.mjs`, MODE=oauth) is dual-homed (internal, then `docker network connect bridge`); the sandbox is on the internal network only. `dispose()` removes everything still open; a failed `openSandbox` cleans up after itself.
- Token: read by the host from `$FACTORY_HOME/secrets/claude-oauth-token` (checked: mode 0600, outside the clone, non-empty) and piped over `docker exec -i` into a 0600 file in the proxy. The sandbox env gets `ANTHROPIC_BASE_URL=http://<proxy>:8080`, a dummy `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` and `profile.env` (factory keys win). No git identity from the factory; the worker commits (PR 6).
- Mounts are all read-only. `onSandboxReady` runs `npm ci --offline --no-audit --no-fund` (5 minute timeout). The clone's `.sandcastle/` is added to `.git/info/exclude`.
- `exec` runs the argv through the sandbox shell with each word quoted; `timeoutMs` uses in-container `timeout` (exit 124 on expiry).
- The proxy forwards any path to `https://api.anthropic.com`; the allowlist and path restriction are slice 1b.

Docker tests are opt-in (they need the token file, the clone, and make one Haiku call, about $0.004):
`FACTORY_HOME=<Software_Factory_Test>/factory FACTORY_DOCKER_TESTS=1 npm test`. Runner tests: `localDockerRunner.docker.test.ts` covers DNS isolation, proxy reachability, read-only mounts, exec, branch kept and cleanup, one real model call, and a token scan (`test/tokenScan.ts`, counts only).

Image Docker test is opt-in: `FACTORY_HOME=<Software_Factory_Test>/factory FACTORY_DOCKER_TESTS=1 npm test` (clone is `$FACTORY_HOME/repos/coach-stack`).

## HarnessAdapter and ClaudeCodeAdapter (slice 1)

- `HarnessAdapter` (`src/harnessAdapter.ts`, portable): `prepare(input)` runs host-side BEFORE `openSandbox` and returns the read-only `mounts` (mounts are fixed at sandbox creation); `onSandboxOpen(sandbox)` takes the memory snapshot; `run(sandbox, step)`; `parseEvents(raw)` returns a `RunSummary` (slice 1b swaps in `FactoryEvent[]`). One adapter instance per sandbox. `ExecutionRunner.runAgent(handle, step, adapter)` just hands the adapter an exec function.
- `ClaudeCodeAdapter` and its helpers (`src/claude/`) are the only Claude-specific code. `prepare` writes `$FACTORY_HOME/runs/<workflowId>/<stepId>/<attempt>/{config/settings.json,inputs/ticket.md,inputs/spec.md}` and mounts them read-only at `/mnt/factory-config` and `/mnt/factory-inputs`. Settings: profile allow/deny, baseline `.env`/`curl` denies, a `Skill(<name>)` deny for every committed skill not in the profile (`listCommittedSkills` reads git's tree at the base sha), a `Read(//mnt/factory-inputs/**)` allow, `defaultMode: default`, bypass disabled.
- `run` refuses (`StepRefusedError`, code `slash-prompt`, `budget-below-floor`, `not-runnable`, `bad-prompt`, `not-prepared`) before any model call. Otherwise it runs `claude -p ... --output-format stream-json --verbose --model --max-turns --max-budget-usd --setting-sources project --settings --permission-mode default [--append-system-prompt <snapshot>]` under the step timeout. Step budget = remaining ticket budget minus the first-call floor, never below the floor, floored to cents.
- The stream-json stdout is stored at `$FACTORY_HOME/runs/<step run key>/transcript.jsonl` (host, never in the worktree; the adapter refuses if the worktree contains it). `permission_denials` come back in `RunSummary.permissionDenials`.
- Docker test `test/claudeCodeAdapter.docker.test.ts` (opt-in, same env as above) makes two Haiku calls (about $0.01 total).
