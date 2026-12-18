import type { Profile, RunKey, TicketJob } from '@factory/schema';

/**
 * Structural twins of `@factory/runner`'s `ExecOptions`, `ExecResult` and `SandboxMount`. Adapters must not import
 * the runner (it may only depend on `@factory/schema`), so the shapes are declared here; TypeScript matches them
 * structurally, so a runner's `exec` and mounts plug in unchanged.
 */
export interface ExecOptions {
  env?: Record<string, string>;
  timeoutMs?: number;
}
export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}
export interface SandboxMount {
  hostPath: string;
  sandboxPath: string;
}

/**
 * Portable seam (CLAUDE.md): nothing here names Claude, Sandcastle or Docker. Slice 1 subset of the design doc's
 * `HarnessAdapter`. Deviations from the design-doc signature, all deliberate:
 *
 * - `prepare` takes no sandbox. Bind mounts are declared when the sandbox is created, so everything that must be
 *   mounted (settings, ticket and spec files) is produced host-side BEFORE `openSandbox` and returned as
 *   `mounts`. Steps that need a live sandbox (the memory snapshot) are `onSandboxOpen`, called right after open.
 * - An adapter instance serves one sandbox (one ticket run); it holds what `prepare` produced.
 * - `parseEvents` returns a typed `RunSummary` instead of `FactoryEvent[]`; `FactoryEvent` is slice 1b.
 * - `extractOutput` is not in slice 1 (no schema-validated step output yet).
 */

export interface AgentStep {
  /** Run key of this step attempt; names the transcript on the host. */
  runKey: RunKey;
  /** The task. Must not start with `/` (a slash command bypasses skill denies, S1 F11). */
  prompt: string;
  /** Ticket-run budget still unspent when the step starts, in API-equivalent USD. */
  remainingBudgetUsd: number;
}

export interface RawResult {
  exitCode: number;
  /** The harness's full event stream, as emitted. */
  stdout: string;
  stderr: string;
  timedOut: boolean;
  /** Host path of the stored transcript. Never inside the worktree. */
  transcriptPath: string;
}

/** The slice of a running sandbox an adapter may use. */
export interface SandboxExec {
  /** Host path of the worktree; the adapter refuses to write host artifacts inside it. */
  worktreePath: string;
  exec(cmd: string[], opts?: ExecOptions): Promise<ExecResult>;
}

export interface PrepareInput {
  runKey: RunKey;
  profile: Profile;
  job: TicketJob;
  /** Names of the skills committed in the target repo at the job's base (see `listCommittedSkills`). */
  committedSkills: string[];
  ticket: { title: string; body: string };
  /** The parent spec; null for a hand-written ticket without one. */
  spec: { title: string; body: string } | null;
}

export interface PreparedHarness {
  /** Pass these to `ExecutionRunner.openSandbox`; they are all read-only and outside the worktree. */
  mounts: SandboxMount[];
}

export interface PermissionDenial {
  toolName: string;
  toolInput: unknown;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheCreation: number;
  cacheRead: number;
}

/** Normalized outcome of one agent step (stand-in for slice 1b's FactoryEvent stream). */
export interface RunSummary {
  /** False when the stream had no final result event (crash, timeout). */
  resultSeen: boolean;
  subtype: string | null;
  isError: boolean;
  numTurns: number | null;
  /** API-equivalent dollars, not billed spend (ADR 0004). */
  costUsdApiEquivalent: number | null;
  tokens: TokenUsage;
  /** Every denial is a finding (S1 F12). */
  permissionDenials: PermissionDenial[];
}

export interface HarnessAdapter {
  prepare(input: PrepareInput): Promise<PreparedHarness>;
  /** Right after `openSandbox`: harness-specific session setup (memory snapshot). Idempotent. */
  onSandboxOpen(sandbox: SandboxExec): Promise<void>;
  run(sandbox: SandboxExec, step: AgentStep): Promise<RawResult>;
  parseEvents(raw: RawResult): RunSummary;
}

export type StepRefusalCode = 'slash-prompt' | 'budget-below-floor' | 'not-runnable' | 'bad-prompt' | 'not-prepared';

/** Thrown before any model call; the workflow escalates on it instead of retrying. */
export class StepRefusedError extends Error {
  constructor(
    readonly code: StepRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'StepRefusedError';
  }
}
