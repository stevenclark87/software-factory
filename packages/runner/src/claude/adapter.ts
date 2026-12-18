import type { HarnessAdapter, PrepareInput, PreparedHarness, RawResult, RunSummary, AgentStep, SandboxExec } from '../harnessAdapter.js';

export interface ClaudeCodeAdapterConfig {
  factoryHome: string;
  /** First-call floor in API-equivalent USD; defaults to the schema's. */
  firstCallFloorUsd?: number;
}

export class ClaudeCodeAdapter implements HarnessAdapter {
  /** Why the run has no memory snapshot (or a warning); null when the snapshot was taken. */
  memorySnapshotNote: string | null = null;
  constructor(readonly cfg: ClaudeCodeAdapterConfig) {}
  prepare(_i: PrepareInput): Promise<PreparedHarness> {
    throw new Error('not implemented');
  }
  onSandboxOpen(_s: SandboxExec): Promise<void> {
    throw new Error('not implemented');
  }
  run(_s: SandboxExec, _step: AgentStep): Promise<RawResult> {
    throw new Error('not implemented');
  }
  parseEvents(_raw: RawResult): RunSummary {
    throw new Error('not implemented');
  }
}
