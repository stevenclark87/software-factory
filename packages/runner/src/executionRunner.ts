import type { Profile, RunKey, TicketJob } from '@factory/schema';

/**
 * Portable seam (CLAUDE.md): nothing here names Sandcastle or Docker. Slice 1 subset of the design doc's
 * ExecutionRunner. `runAgent` arrives with the ClaudeCodeAdapter (PR 5); the design doc's `keep` argument on
 * `closeSandbox` is fixed to 'branch' in slice 1.
 */

/** A read-only bind mount, declared when the sandbox is created. */
export interface SandboxMount {
  hostPath: string;
  sandboxPath: string;
}

export interface OpenSandboxOptions {
  runKey: RunKey;
  profile: Profile;
  imageTag: string;
  mounts: SandboxMount[];
}

export interface SandboxHandle {
  /** Provider id of the sandbox (the container name for LocalDockerRunner). */
  id: string;
  /** The ticket branch checked out in the worktree. */
  branch: string;
  /** Host path of the worktree, inside the clone. */
  worktreePath: string;
}

export interface ExecOptions {
  /** Extra non-secret env for this command. */
  env?: Record<string, string>;
  timeoutMs?: number;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ExecutionRunner {
  openSandbox(job: TicketJob, opts: OpenSandboxOptions): Promise<SandboxHandle>;
  exec(handle: SandboxHandle, cmd: string[], opts?: ExecOptions): Promise<ExecResult>;
  /** Keeps the branch in the clone, removes the sandbox and its run-scoped resources. Idempotent. */
  closeSandbox(handle: SandboxHandle): Promise<void>;
  // runAgent(handle, step, adapter): added in PR 5 with the ClaudeCodeAdapter.
}
