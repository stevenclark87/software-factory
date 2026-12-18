# S2: `to-tickets` output

Status: done. Fixtures: `docs/spikes/s2-fixtures/`. Phase plan: `docs/plan/phase-1.md` (S2).

## What was tested

Intake issue #193 ("Add in-app Help center") on `stevenclark87/coach-stack`, run through `grill-with-docs`, `to-spec` and `to-tickets` in a separate Claude Code session on the `factory-pilot` branch.

| Commit | Date (CST) | What |
| --- | --- | --- |
| `334533c` | 2026-11-25 | `factory-pilot` head for grill and `to-spec` (skills installed) |
| `68b5f0f` | 2026-12-18 13:49 | `GLOSSARY.md` and ADR 0014, committed by the user. Landed after the spec (#195, created 13:38 CST) and before the tickets (13:58 CST onward) |

## Issues

| Role | Issue |
| --- | --- |
| Intake | #193, still open, unchanged. Closing it waits for the user's approval |
| Spec | #195, body opens "Supersedes #193" |
| Tickets | #196 to #205 (T0 to T9) |
| Follow-ups, standalone | #206 (feature-doc automation), #207 (automated seeding; needs a CI AWS auth decision) |

## How dependencies landed

Both mechanisms are native. No text references are needed.

- **Sub-issues.** `gh api repos/stevenclark87/coach-stack/issues/195/sub_issues` returns exactly #196 to #205 (10 issues). Each ticket's `parent_issue_url` is #195 (`195.sub_issues.json`). #206 and #207 are not sub-issues. #193 has no sub-issues (`193.sub_issues.json` is empty), and neither #193 nor #195 has a parent (`/parent` returns 404 for both).
- **Blocked-by.** `gh api repos/stevenclark87/coach-stack/issues/<n>/dependencies/blocked_by` works as is. Evidence: `<n>.blocked_by.json`.

| Ticket | Issue | Blocked by | Profile | Size |
| --- | --- | --- | --- | --- |
| T0 | #196 | none | fullstack | s |
| T1 | #197 | #196 | fullstack | l |
| T2 | #198 | #197 | fullstack | m |
| T3 | #199 | #197 | fullstack | m |
| T5 | #200 | #197 | web | s |
| T6 | #201 | #197 | web | s |
| T4 | #202 | #199 | fullstack | m |
| T7 | #203 | #199 | fullstack | m |
| T8 | #204 | #199 | fullstack | m |
| T9 | #205 | #198, #204 | fullstack | s |

All blocked-by sets match the expected graph. The tickets' bodies also open with `## Parent` and `#195`, which is redundant with the native link.

## Labels

Every ticket carries `factory-pilot`, exactly one `profile:*` and exactly one `size:*`. No ticket lacks `size:*`, so the `unsized` list is empty. #195 has no `profile:*` or `size:*`. #206 and #207 carry only `enhancement` and `factory-pilot`.

`ready-for-agent` does not exist. Neither `to-spec` nor `to-tickets` created or applied it, and no fixture mentions it. The factory must not wait for it. Readiness is: open, not `factory:*`-labelled, and every blocker closed.

`to-spec` copied #193's labels (`enhancement`, `api`, `frontend`, `factory-pilot`) onto #195.

## ADR path behaviour

`domain-modeling` wrote ADR 0014 to `docs/architecture/adrs/0014-help-content-as-platform-data.md`, the path coach-stack's config names. It did not use the skill's default `docs/adr/`. It also created `GLOSSARY.md`. Config wins over the skill default.

## Skill behaviour and corrections

- **Memory hooks failed at first.** `js-yaml` was missing because coach-stack's `node_modules` was not installed. The supervisor ran `npm ci` mid-session, so the grill started without the memory snapshot.
- **`grill-with-docs` proposed writing to GitHub.** It wanted to rewrite #193's body and create 5 sub-issues (1a, 1b, 2, 3, 4) under #193. The user declined.
- **`to-spec` asked where to publish.** Options were a new issue, replacing #193's body, or a local file. The user chose a new issue with "Supersedes #193".
- **`to-spec` adopted a testing-seam recommendation unasked.** It chose DynamoDB Local in CI without an answer from the user. The user had it split into its own ticket, T0, with unit tests as the per-ticket check.
- **The 5-way grill split became 10 tickets** in `to-tickets`. The user kept all 10.
- **T9 originally required seeding the AWS dev stack.** The sandbox never holds those credentials. The user changed it: the agent tests against DynamoDB Local with stubs, and seeding dev is a manual step after merge.
- **`to-tickets` left draft files** in coach-stack `.scratch/help-center/`, which is not gitignored.
- **Label copying.** `to-spec` copied the intake's labels onto the spec, including `api` and `frontend`.

## Human time

About 90 minutes in one session, covering `grill-with-docs`, `to-spec` and `to-tickets` (user estimate). It includes resolving #193's open questions and the corrections listed above.

## Recommendation: add an "Intake flow" to coach-stack

Do not edit the pinned skills. Add an "Intake flow" section to coach-stack `docs/agents/issue-tracker.md`:

1. The intake issue is input only.
2. `grill-with-docs` never writes to GitHub.
3. `to-spec` creates a new issue with "Supersedes #N".
4. `to-tickets` creates sub-issues of the spec, with native blocked-by links.
5. Close the intake issue with "Superseded by #spec".
6. Triage labels such as `ready-for-agent` are unused.

Also add `.scratch/` to coach-stack's `.gitignore`.

## M1 pick needs a decision

M1's "smallest ticket with no blockers" rule picks #196 (T0, size s, no blockers). T0 is a CI and DynamoDB Local change. Per-ticket sandbox checks cannot verify it in Phase 1, because the sandbox has no CI. Decide whether to pick #196 anyway, skip it, or pick by hand. The smallest other tickets are #200 and #201 (web, s), but both are blocked by #197 (T1, size l), so they are not eligible until T1 is done.

## Decision on ADR 0001 item 2

Native sub-issues and native blocking links both landed, so ADR 0001 item 2 holds and no new ADR is needed.
