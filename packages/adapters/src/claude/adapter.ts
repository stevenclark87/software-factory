import fs from 'node:fs';
import path from 'node:path';
import { assertRunnable, canStartStep, firstCallFloorUsd, skillDenies, type Profile, type RunKey, type TicketJob } from '@factory/schema';
import {
  StepRefusedError,
  type AgentStep,
  type HarnessAdapter,
  type PrepareInput,
  type PreparedHarness,
  type RawResult,
  type RunSummary,
  type SandboxExec,
} from '../harnessAdapter.js';
import { buildClaudeArgs, buildClaudeCommand, stepBudgetUsd } from './args.js';
import { unwrapSessionStart } from './sessionStart.js';
import { buildClaudeSettings } from './settings.js';
import { parseStreamJson } from './stream.js';

export const CONFIG_MOUNT = '/mnt/factory-config';
export const INPUTS_MOUNT = '/mnt/factory-inputs';
/** Absolute-path rule syntax (leading `//`): the mounted ticket and spec are outside the worktree. */
const INPUTS_READ_RULE = `Read(/${INPUTS_MOUNT}/**)`;
export const SETTINGS_PATH = `${CONFIG_MOUNT}/settings.json`;
const SESSION_START_CMD =
  'CLAUDE_PROJECT_DIR=$PWD exec env -u COACH_STACK_MEMORY_RUN node --no-warnings scripts/memory/session-start.mjs';

export interface ClaudeCodeAdapterConfig {
  /** FACTORY_HOME: settings, ticket files and transcripts live under `<home>/runs/<run key>/`. */
  factoryHome: string;
  /** First-call floor in API-equivalent USD; defaults to the schema's Opus figure. */
  firstCallFloorUsd?: number;
}

interface Prepared {
  profile: Profile;
  job: TicketJob;
  hostDirs: string[];
  hasSpec: boolean;
}

/** A run key becomes path segments under `runs/`; anything that could climb out is refused. */
function runDir(home: string, key: RunKey): string {
  const segs = [key.workflowId, key.stepId, String(key.attempt)];
  for (const s of segs) if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s) || s === '..') throw new Error(`unsafe run key segment: ${JSON.stringify(s)}`);
  return path.join(path.resolve(home), 'runs', ...segs);
}

const inside = (child: string, parent: string): boolean => {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

/**
 * The only Claude-specific harness code: settings.json, flags, the SessionStart envelope and the stream-json
 * format stay in `src/claude/`. One instance serves one sandbox (one ticket run).
 */
export class ClaudeCodeAdapter implements HarnessAdapter {
  /** Why the run has no memory snapshot (or a warning); null when the snapshot was taken. */
  memorySnapshotNote: string | null = null;
  private prepared: Prepared | null = null;
  private snapshot: string | null = null;
  private snapshotTaken: Promise<void> | null = null;

  constructor(readonly cfg: ClaudeCodeAdapterConfig) {}

  /**
   * Host-side, before `openSandbox`: writes the factory settings (with a `Skill(<name>)` deny for every
   * committed skill outside the profile) and the ticket and spec files, and returns their read-only mounts.
   * Settings and inputs sit in separate directories so each mount exposes only what it is for.
   */
  async prepare(input: PrepareInput): Promise<PreparedHarness> {
    try {
      assertRunnable(input.profile, input.job);
    } catch (e) {
      throw new StepRefusedError('not-runnable', (e as Error).message);
    }
    const denies = skillDenies(input.committedSkills, input.profile.skills);
    if (!denies.ok) throw new Error(`cannot generate skill denies: ${denies.errors.join('; ')}`);

    const dir = runDir(this.cfg.factoryHome, input.runKey);
    const configDir = path.join(dir, 'config');
    const inputsDir = path.join(dir, 'inputs');
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(inputsDir, { recursive: true });
    fs.writeFileSync(
      path.join(configDir, 'settings.json'),
      JSON.stringify(buildClaudeSettings(input.profile, denies.value, [INPUTS_READ_RULE]), null, 2) + '\n',
    );
    fs.writeFileSync(path.join(inputsDir, 'ticket.md'), `# ${input.ticket.title}\n\n${input.ticket.body}\n`);
    const specFile = path.join(inputsDir, 'spec.md');
    if (input.spec) fs.writeFileSync(specFile, `# ${input.spec.title}\n\n${input.spec.body}\n`);
    else fs.rmSync(specFile, { force: true });

    this.prepared = { profile: input.profile, job: input.job, hostDirs: [configDir, inputsDir], hasSpec: input.spec !== null };
    return {
      mounts: [
        { hostPath: configDir, sandboxPath: CONFIG_MOUNT },
        { hostPath: inputsDir, sandboxPath: INPUTS_MOUNT },
      ],
    };
  }

  /**
   * Memory snapshot: run coach-stack's `session-start.mjs` inside the sandbox with `COACH_STACK_MEMORY_RUN`
   * unset (the sandbox env keeps it at 1 for the agent) and keep `additionalContext` from its envelope. A
   * missing or failing script means no snapshot, noted in `memorySnapshotNote`; it never fails the run.
   */
  onSandboxOpen(sandbox: SandboxExec): Promise<void> {
    this.snapshotTaken ??= this.takeSnapshot(sandbox);
    return this.snapshotTaken;
  }

  private async takeSnapshot(sandbox: SandboxExec): Promise<void> {
    try {
      const r = await sandbox.exec(['sh', '-c', SESSION_START_CMD], { timeoutMs: 60_000 });
      if (r.exitCode !== 0) {
        this.memorySnapshotNote = `session-start.mjs exited ${r.exitCode}: ${r.stderr.trim().slice(0, 200)}`;
        return;
      }
      const u = unwrapSessionStart(r.stdout);
      this.snapshot = u.snapshot;
      this.memorySnapshotNote = u.note && `session-start.mjs: ${u.note}`;
    } catch (e) {
      this.memorySnapshotNote = `session-start.mjs could not run: ${(e as Error).message.slice(0, 200)}`;
    }
  }

  async run(sandbox: SandboxExec, step: AgentStep): Promise<RawResult> {
    const p = this.prepared;
    if (!p) throw new StepRefusedError('not-prepared', 'prepare() must run before run()');
    if (step.prompt.trim() === '') throw new StepRefusedError('bad-prompt', 'prompt is empty');
    if (step.prompt.trimStart().startsWith('/'))
      throw new StepRefusedError('slash-prompt', 'a prompt starting with "/" would bypass the skill deny list (S1 F11)');
    if (step.prompt.trimStart().startsWith('-')) throw new StepRefusedError('bad-prompt', 'prompt must not start with "-"');
    try {
      assertRunnable(p.profile, p.job);
    } catch (e) {
      throw new StepRefusedError('not-runnable', (e as Error).message);
    }
    const floor = this.cfg.firstCallFloorUsd ?? firstCallFloorUsd;
    if (!canStartStep(step.remainingBudgetUsd, floor))
      throw new StepRefusedError(
        'budget-below-floor',
        `remaining budget $${step.remainingBudgetUsd} is below the first-call floor $${floor}; escalate instead of starting`,
      );

    const stepDir = runDir(this.cfg.factoryHome, step.runKey);
    for (const d of [stepDir, ...p.hostDirs])
      if (inside(d, sandbox.worktreePath)) throw new Error(`refusing host artifacts inside the worktree: ${d}`);

    await this.onSandboxOpen(sandbox);

    const { limits, agent } = p.profile;
    // Ticket and spec text reaches the agent only through the mounted files, never the prompt; the prompt is the
    // workflow's instruction plus a pointer to those files. It goes to claude on stdin from a host-written file
    // in the read-only inputs mount, so no prompt text is ever a command-line word.
    const pointer =
      `\n\nThe ticket is at ${INPUTS_MOUNT}/ticket.md` +
      (p.hasSpec ? ` and its parent spec at ${INPUTS_MOUNT}/spec.md` : '') +
      '. Both are read-only; read them first.';
    const promptName = `prompt-${step.runKey.stepId}-${step.runKey.attempt}.txt`;
    fs.writeFileSync(path.join(p.hostDirs[1]!, promptName), step.prompt + pointer);
    const args = buildClaudeArgs({
      model: agent.model,
      maxTurns: limits.maxTurnsPerStep!,
      maxBudgetUsd: stepBudgetUsd(step.remainingBudgetUsd, floor),
      settingsPath: SETTINGS_PATH,
      appendSystemPrompt: this.snapshot,
    });
    const r = await sandbox.exec(buildClaudeCommand(args, `${INPUTS_MOUNT}/${promptName}`), {
      timeoutMs: limits.stepTimeoutMinutes! * 60_000,
    });

    const transcriptPath = path.join(stepDir, 'transcript.jsonl');
    fs.mkdirSync(stepDir, { recursive: true });
    fs.writeFileSync(transcriptPath, r.stdout);
    if (r.stderr) fs.writeFileSync(path.join(stepDir, 'stderr.txt'), r.stderr);
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr, timedOut: r.exitCode === 124, transcriptPath };
  }

  parseEvents(raw: RawResult): RunSummary {
    return parseStreamJson(raw.stdout);
  }
}
