import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateProfile, type Profile, type RunKey, type TicketJob } from '@factory/schema';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClaudeCodeAdapter } from '../src/claude/adapter.js';
import { StepRefusedError, type ExecOptions, type ExecResult, type PrepareInput, type SandboxExec } from '../src/harnessAdapter.js';

const webPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../config/profiles/web.json');
const parsed = validateProfile(JSON.parse(fs.readFileSync(webPath, 'utf8')));
if (!parsed.ok) throw new Error(parsed.errors.join('; '));
const web: Profile = parsed.value;

const prepKey: RunKey = { workflowId: 'wf-1', stepId: 'prepare', attempt: 1 };
const stepKey: RunKey = { workflowId: 'wf-1', stepId: 'implement', attempt: 2 };
const job: TicketJob = {
  source: { kind: 'fixture', dir: '/x' },
  issue: null,
  title: 't',
  profileId: 'web',
  size: 's',
  baseBranch: 'factory-pilot',
  baseSha: 'abc',
  branch: 'factory/t',
  services: [],
};
const committed = [...web.skills, 'grill-with-docs', 'triage'];

const ENVELOPE = JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'SNAPSHOT TEXT' } });
const RESULT_STREAM =
  JSON.stringify({ type: 'system', subtype: 'init' }) + '\n' +
  JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, num_turns: 2, total_cost_usd: 0.01,
    usage: { input_tokens: 1, output_tokens: 2, cache_creation_input_tokens: 3, cache_read_input_tokens: 4 },
    permission_denials: [{ tool_name: 'Bash', tool_use_id: 'x', tool_input: { command: 'npm run -w apps/web build' } }],
  }) + '\n';

interface Call { cmd: string[]; opts?: ExecOptions }
function fakeSandbox(worktreePath: string, handler: (c: Call) => Partial<ExecResult> = () => ({})) {
  const calls: Call[] = [];
  const sb: SandboxExec = {
    worktreePath,
    async exec(cmd, opts) {
      calls.push({ cmd, opts });
      const isSnap = cmd.join(' ').includes('session-start.mjs');
      const base: ExecResult = isSnap
        ? { exitCode: 0, stdout: ENVELOPE, stderr: '' }
        : { exitCode: 0, stdout: RESULT_STREAM, stderr: '' };
      return { ...base, ...handler({ cmd, opts }) };
    },
  };
  return { sb, calls, claude: () => calls.filter((c) => c.cmd[0] === 'sh' && (c.cmd[2] ?? '').includes('exec claude')).map((c) => ({ ...c, cmd: ['claude', ...c.cmd.slice(5)], promptFile: c.cmd[4]! })) };
}

describe('ClaudeCodeAdapter', () => {
  let home: string;
  let worktree: string;
  let adapter: ClaudeCodeAdapter;
  const input = (over: Partial<PrepareInput> = {}): PrepareInput => ({
    runKey: prepKey, profile: web, job, committedSkills: committed,
    ticket: { title: 'Add a button', body: 'Make it blue.' },
    spec: { title: 'Parent spec', body: 'Everything is blue.' },
    ...over,
  });
  const step = (over = {}) => ({ runKey: stepKey, prompt: 'Implement the ticket.', remainingBudgetUsd: 2, ...over });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-home-'));
    worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-wt-'));
    adapter = new ClaudeCodeAdapter({ factoryHome: home });
  });
  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(worktree, { recursive: true, force: true });
  });

  describe('prepare', () => {
    it('writes settings and ticket files under FACTORY_HOME/runs/<run key>, and mounts them', async () => {
      const p = await adapter.prepare(input());
      expect(p.mounts.length).toBeGreaterThanOrEqual(2);
      const runDir = path.join(home, 'runs', 'wf-1', 'prepare', '1');
      for (const m of p.mounts) {
        expect(path.isAbsolute(m.hostPath)).toBe(true);
        expect(m.hostPath.startsWith(runDir + path.sep)).toBe(true);
        expect(m.sandboxPath.startsWith('/mnt/')).toBe(true);
        expect(fs.existsSync(m.hostPath)).toBe(true);
      }
      const settingsMount = p.mounts.find((m) => fs.existsSync(path.join(m.hostPath, 'settings.json')))!;
      const settings = JSON.parse(fs.readFileSync(path.join(settingsMount.hostPath, 'settings.json'), 'utf8'));
      expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Skill(grill-with-docs)', 'Skill(triage)']));
      // The agent must be able to read the mounted ticket and spec (absolute-path rule syntax: leading //).
      expect(settings.permissions.allow).toEqual([...web.tools.allow, 'Read(//mnt/factory-inputs/**)']);
      // Mounted paths get Read and nothing else; the config mount gets no allow rule at all.
      const mountRules = (settings.permissions.allow as string[]).filter((r) => r.includes('/mnt/'));
      expect(mountRules).toEqual(['Read(//mnt/factory-inputs/**)']);
      expect((settings.permissions.allow as string[]).filter((r) => r.includes('factory-config'))).toEqual([]);
      expect((settings.permissions.allow as string[]).filter((r) => /^(Edit|Write|Bash|MultiEdit)\(.*factory-/.test(r))).toEqual([]);
      const inputsMount = p.mounts.find((m) => fs.existsSync(path.join(m.hostPath, 'ticket.md')))!;
      expect(fs.readFileSync(path.join(inputsMount.hostPath, 'ticket.md'), 'utf8')).toContain('Make it blue.');
      expect(fs.readFileSync(path.join(inputsMount.hostPath, 'spec.md'), 'utf8')).toContain('Everything is blue.');
    });

    it('writes no spec file when the ticket has no parent spec', async () => {
      const p = await adapter.prepare(input({ spec: null }));
      const inputsMount = p.mounts.find((m) => fs.existsSync(path.join(m.hostPath, 'ticket.md')))!;
      expect(fs.existsSync(path.join(inputsMount.hostPath, 'spec.md'))).toBe(false);
    });

    it('refuses a profile that is not runnable (null limit)', async () => {
      const bad = { ...web, limits: { ...web.limits, maxTurnsPerStep: null } };
      await expect(adapter.prepare(input({ profile: bad }))).rejects.toMatchObject({ code: 'not-runnable' });
    });

    it('refuses a profile skill that is not committed', async () => {
      await expect(adapter.prepare(input({ committedSkills: ['tdd'] }))).rejects.toThrow(/not committed/);
    });

    it('rejects run keys that would escape FACTORY_HOME/runs', async () => {
      await expect(adapter.prepare(input({ runKey: { workflowId: '../..', stepId: 'a', attempt: 1 } }))).rejects.toThrow();
    });
  });

  describe('run', () => {
    it('opens with the memory snapshot: session-start runs with the variable unset and is unwrapped', async () => {
      await adapter.prepare(input());
      const { sb, calls, claude } = fakeSandbox(worktree);
      await adapter.run(sb, step());
      const snap = calls[0]!;
      const line = snap.cmd.join(' ');
      expect(line).toContain('env -u COACH_STACK_MEMORY_RUN');
      expect(line).toContain('scripts/memory/session-start.mjs');
      expect(claude()).toHaveLength(1);
      const args = claude()[0]!.cmd;
      expect(args[args.indexOf('--append-system-prompt') + 1]).toBe('SNAPSHOT TEXT');
    });

    it('takes the snapshot once per sandbox, whether via onSandboxOpen or the first run', async () => {
      await adapter.prepare(input());
      const { sb, calls } = fakeSandbox(worktree);
      await adapter.onSandboxOpen(sb);
      await adapter.run(sb, step());
      await adapter.run(sb, step({ runKey: { ...stepKey, attempt: 3 } }));
      expect(calls.filter((c) => c.cmd.join(' ').includes('session-start.mjs'))).toHaveLength(1);
    });

    it('runs without a snapshot, and says why, when the script fails or is missing', async () => {
      await adapter.prepare(input());
      const { sb, claude } = fakeSandbox(worktree, (c) =>
        c.cmd.join(' ').includes('session-start.mjs')
          ? { exitCode: 1, stdout: '', stderr: "Cannot find module 'scripts/memory/session-start.mjs'" }
          : {},
      );
      await adapter.run(sb, step());
      expect(claude()[0]!.cmd).not.toContain('--append-system-prompt');
      expect(adapter.memorySnapshotNote).toMatch(/session-start/);
    });

    it('builds the claude command from the profile, and points the agent at the mounted ticket and spec', async () => {
      await adapter.prepare(input());
      const { sb, claude } = fakeSandbox(worktree);
      await adapter.run(sb, step());
      const { cmd, opts } = claude()[0]!;
      const val = (f: string) => cmd[cmd.indexOf(f) + 1];
      expect(cmd[1]).toBe('-p');
      // The prompt is not in argv at all: it is a host-written file read on stdin.
      expect(cmd.join('\n')).not.toContain('Implement the ticket');
      const [{ promptFile }] = claude() as unknown as [{ promptFile: string }];
      expect(promptFile).toBe('/mnt/factory-inputs/prompt-implement-2.txt');
      const text = fs.readFileSync(path.join(home, 'runs', 'wf-1', 'prepare', '1', 'inputs', 'prompt-implement-2.txt'), 'utf8');
      expect(text).toMatch(/^Implement the ticket\./);
      expect(text).toContain('/mnt/factory-inputs/ticket.md');
      expect(text).toContain('/mnt/factory-inputs/spec.md');
      expect(val('--model')).toBe('claude-opus-5-5');
      expect(val('--max-turns')).toBe('30');
      expect(val('--max-budget-usd')).toBe('1.75');
      expect(val('--settings')).toBe('/mnt/factory-config/settings.json');
      expect(val('--setting-sources')).toBe('project');
      expect(val('--output-format')).toBe('stream-json');
      expect(opts?.timeoutMs).toBe(10 * 60_000);
    });

    it('stores the full stream on the host under runs/<step run key>, outside the worktree', async () => {
      await adapter.prepare(input());
      const { sb } = fakeSandbox(worktree);
      const raw = await adapter.run(sb, step());
      expect(raw.transcriptPath).toBe(path.join(home, 'runs', 'wf-1', 'implement', '2', 'transcript.jsonl'));
      expect(fs.readFileSync(raw.transcriptPath, 'utf8')).toBe(RESULT_STREAM);
      const rel = path.relative(worktree, raw.transcriptPath);
      expect(rel.startsWith('..') || path.isAbsolute(rel)).toBe(true);
    });

    it('refuses to store a transcript when the worktree contains FACTORY_HOME/runs', async () => {
      await adapter.prepare(input());
      const { sb } = fakeSandbox(home);
      await expect(adapter.run(sb, step())).rejects.toThrow(/worktree/);
    });

    it('flags a step timeout (exit 124)', async () => {
      await adapter.prepare(input());
      const { sb } = fakeSandbox(worktree, (c) => ((c.cmd[2] ?? '').includes('exec claude') ? { exitCode: 124, stdout: '' } : {}));
      const raw = await adapter.run(sb, step());
      expect(raw.timedOut).toBe(true);
      expect(adapter.parseEvents(raw)).toMatchObject({ resultSeen: false, isError: true });
    });

    it.each(['/tdd do it', '  /grill-with-docs', '\n/triage'])('refuses a slash prompt %j before any exec', async (prompt) => {
      await adapter.prepare(input());
      const { sb, calls } = fakeSandbox(worktree);
      await expect(adapter.run(sb, step({ prompt }))).rejects.toMatchObject({ name: 'StepRefusedError', code: 'slash-prompt' });
      expect(calls).toHaveLength(0);
    });

    it('refuses when the remaining budget is below the first-call floor', async () => {
      await adapter.prepare(input());
      const { sb, calls } = fakeSandbox(worktree);
      const err = await adapter.run(sb, step({ remainingBudgetUsd: 0.2 })).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(StepRefusedError);
      expect((err as StepRefusedError).code).toBe('budget-below-floor');
      expect(calls).toHaveLength(0);
    });

    it('lets a step start exactly at the floor', async () => {
      await adapter.prepare(input());
      const { sb, claude } = fakeSandbox(worktree);
      await adapter.run(sb, step({ remainingBudgetUsd: 0.25 }));
      expect(claude()[0]!.cmd[claude()[0]!.cmd.indexOf('--max-budget-usd') + 1]).toBe('0.25');
    });

    it('refuses a prompt that is empty', async () => {
      await adapter.prepare(input());
      const { sb } = fakeSandbox(worktree);
      await expect(adapter.run(sb, step({ prompt: '  ' }))).rejects.toMatchObject({ code: 'bad-prompt' });
    });

    it('refuses to run before prepare', async () => {
      const { sb } = fakeSandbox(worktree);
      await expect(adapter.run(sb, step())).rejects.toMatchObject({ code: 'not-prepared' });
    });
  });

  describe('parseEvents', () => {
    it('summarizes the stored stream, including permission denials', async () => {
      await adapter.prepare(input());
      const { sb } = fakeSandbox(worktree);
      const s = adapter.parseEvents(await adapter.run(sb, step()));
      expect(s).toMatchObject({
        subtype: 'success', isError: false, numTurns: 2, costUsdApiEquivalent: 0.01,
        tokens: { input: 1, output: 2, cacheCreation: 3, cacheRead: 4 },
      });
      expect(s.permissionDenials).toEqual([{ toolName: 'Bash', toolInput: { command: 'npm run -w apps/web build' } }]);
    });
  });
});
