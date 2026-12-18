import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateProfile, type Profile, type RunKey, type TicketJob } from '@factory/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClaudeCodeAdapter, listCommittedSkills, type RawResult, type RunSummary } from '@factory/adapters';
import { buildImage } from '../src/buildImage.js';
import type { ExecOptions } from '../src/executionRunner.js';
import { LocalDockerRunner } from '../src/localDockerRunner.js';
import { networkName, proxyName } from '../src/names.js';
import { tokenPathFor } from '../src/token.js';
import { TokenScanner } from './tokenScan.js';

// Opt-in (FACTORY_DOCKER_TESTS=1, FACTORY_HOME set): real Haiku calls through the proxy, each capped at $0.25.
const home = process.env.FACTORY_HOME ?? '';
const clone = path.join(home, 'repos', 'coach-stack');
const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const dockerList = (args: string[]) => sh('docker', args).split('\n').filter(Boolean);
const webPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../config/profiles/web.json');

/** Tool calls and tool results from a stored stream-json transcript (evidence, not the model's own report). */
function toolEvidence(stream: string) {
  const ev = stream.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as { type: string; message?: { content?: Array<Record<string, unknown>> } });
  const uses = ev.filter((e) => e.type === 'assistant').flatMap((e) => e.message?.content ?? []).filter((b) => b.type === 'tool_use').map((b) => `${String(b.name)}:${JSON.stringify(b.input).slice(0, 100)}`);
  const results = ev.filter((e) => e.type === 'user').flatMap((e) => e.message?.content ?? []).filter((b) => b.type === 'tool_result').map((b) => String(typeof b.content === 'string' ? b.content : JSON.stringify(b.content)).slice(0, 160));
  return { uses, results };
}

class RecordingRunner extends LocalDockerRunner {
  readonly cmds: string[][] = [];
  override async exec(h: Parameters<LocalDockerRunner['exec']>[0], cmd: string[], o?: ExecOptions) {
    this.cmds.push(cmd);
    return super.exec(h, cmd, o);
  }
}

describe.skipIf(!process.env.FACTORY_DOCKER_TESTS)('ClaudeCodeAdapter (docker, real Haiku calls)', () => {
  const id = `adapter-test-${process.pid}`;
  const prepKey: RunKey = { workflowId: id, stepId: 'prepare', attempt: 1 };
  const okKey: RunKey = { workflowId: id, stepId: 'implement', attempt: 1 };
  const denyKey: RunKey = { workflowId: id, stepId: 'implement', attempt: 2 };
  const branch = `factory/${id}`;
  const runner = new RecordingRunner({ factoryHome: home, clone });
  const adapter = new ClaudeCodeAdapter({ factoryHome: home });
  const output: string[] = [];
  let handle: Awaited<ReturnType<LocalDockerRunner['openSandbox']>>;
  let baseSha = '';
  let profile: Profile;
  let okRaw: RawResult;
  let okSummary: RunSummary;
  let denySummary: RunSummary;
  let denyRaw: RawResult;
  const costs: number[] = [];
  const skillRaws: RawResult[] = [];
  const runsDir = path.join(home, 'runs', id);

  beforeAll(async () => {
    if (!home) throw new Error('set FACTORY_HOME');
    baseSha = sh('git', ['-C', clone, 'rev-parse', 'factory-pilot']).trim();
    const built = await buildImage({ clone, ref: baseSha });
    const parsed = validateProfile(JSON.parse(fs.readFileSync(webPath, 'utf8')));
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    profile = {
      ...parsed.value,
      id: 'web-test',
      image: built.tag,
      agent: { harness: 'claude-code', model: 'claude-haiku-5-5' },
      limits: { ...parsed.value.limits, maxTurnsPerStep: 8, stepTimeoutMinutes: 5 },
    };
    const job: TicketJob = {
      source: { kind: 'fixture', dir: '/unused' }, issue: null, title: 'adapter test', profileId: profile.id,
      size: 's', baseBranch: 'factory-pilot', baseSha, branch, services: [],
    };
    const prepared = await adapter.prepare({
      runKey: prepKey, profile, job,
      committedSkills: await listCommittedSkills(clone, baseSha),
      ticket: { title: 'Adapter test ticket', body: 'Nothing to implement.' },
      spec: { title: 'Adapter test spec', body: 'Parent spec text.' },
    });
    handle = await runner.openSandbox(job, { runKey: prepKey, profile, imageTag: built.tag, mounts: prepared.mounts });
    await adapter.onSandboxOpen({ worktreePath: handle.worktreePath, exec: (c, o) => runner.exec(handle, c, o) });
  }, 1_800_000);

  afterAll(async () => {
    await runner.dispose();
    try {
      sh('git', ['-C', clone, 'worktree', 'prune']);
      sh('git', ['-C', clone, 'branch', '-D', branch]);
    } catch {
      // never created
    }
    fs.rmSync(runsDir, { recursive: true, force: true });
  });

  it('completes a step through the proxy, with the snapshot passed and the stream stored on the host', async () => {
    okRaw = await runner.runAgent(handle, { runKey: okKey, prompt: 'Reply with the single word OK. Do not use any tools.', remainingBudgetUsd: 0.3 }, adapter);
    output.push(okRaw.stdout, okRaw.stderr);
    okSummary = adapter.parseEvents(okRaw);
    costs.push(okSummary.costUsdApiEquivalent ?? 0);
    console.log('step 1:', JSON.stringify({ exit: okRaw.exitCode, ...okSummary }));
    expect(okSummary).toMatchObject({ resultSeen: true, subtype: 'success', isError: false });
    expect(okSummary.tokens.output).toBeGreaterThan(0);

    // Transcript is on the host, byte for byte, and not in the worktree.
    expect(okRaw.transcriptPath.startsWith(runsDir + path.sep)).toBe(true);
    expect(fs.readFileSync(okRaw.transcriptPath, 'utf8')).toBe(okRaw.stdout);
    expect(fs.readFileSync(okRaw.transcriptPath, 'utf8')).toContain('"type":"result"');
    const rel = path.relative(handle.worktreePath, okRaw.transcriptPath);
    expect(rel.startsWith('..')).toBe(true);
    expect(sh('git', ['-C', handle.worktreePath, 'status', '--porcelain']).trim()).toBe('');

    // Memory snapshot: session-start ran with the variable unset, and its output went to --append-system-prompt.
    expect(adapter.memorySnapshotNote).toBeNull();
    const snap = runner.cmds.find((c) => c.join(' ').includes('session-start.mjs'))!;
    expect(snap.join(' ')).toContain('env -u COACH_STACK_MEMORY_RUN');
    const claudeCmd = runner.cmds.find((c) => (c[2] ?? '').includes('exec claude'))!;
    const claude = claudeCmd.slice(5); // sh -c <script> sh <prompt file> <claude flags...>
    expect(claudeCmd[4]).toMatch(/^\/mnt\/factory-inputs\/prompt-implement-1\.txt$/);
    expect(claude).not.toContain('Reply with the single word OK');
    const appended = claude[claude.indexOf('--append-system-prompt') + 1];
    expect(appended && appended.length).toBeGreaterThan(100);
    expect(claude).toContain('--max-budget-usd');
    expect(claude[claude.indexOf('--max-budget-usd') + 1]).toBe('0.25');
    const envInSandbox = (await runner.exec(handle, ['sh', '-c', 'echo $COACH_STACK_MEMORY_RUN'])).stdout.trim();
    expect(envInSandbox).toBe('1');
  }, 360_000);

  it('denies a skill outside the profile in the generated settings, and mounts them read-only', async () => {
    const settings = JSON.parse(fs.readFileSync(path.join(runsDir, 'prepare', '1', 'config', 'settings.json'), 'utf8'));
    expect(settings.permissions.deny).toEqual(expect.arrayContaining(['Skill(grill-with-docs)', 'Skill(triage)', 'Skill(wayfinder)']));
    expect(settings.permissions.deny).not.toContain('Skill(tdd)');
    const w = await runner.exec(handle, ['sh', '-c', 'touch /mnt/factory-config/x 2>&1; touch /mnt/factory-inputs/x 2>&1']);
    expect(w.stdout).toContain('Read-only file system');
    expect((await runner.exec(handle, ['cat', '/mnt/factory-inputs/ticket.md'])).stdout).toContain('Adapter test ticket');
    // Settings are not in the worktree.
    const inWt = await runner.exec(handle, ['sh', '-c', 'ls .factory settings.json 2>&1 | head -2']);
    expect(inWt.stdout).toMatch(/No such file/);
  }, 120_000);

  it('records an unlisted npm script as a permission denial', async () => {
    denyRaw = await runner.runAgent(
      handle,
      { runKey: denyKey, prompt: 'Run the shell command `npm run -w apps/web build` and then reply DONE.', remainingBudgetUsd: 0.3 },
      adapter,
    );
    output.push(denyRaw.stdout, denyRaw.stderr);
    denySummary = adapter.parseEvents(denyRaw);
    costs.push(denySummary.costUsdApiEquivalent ?? 0);
    console.log('step 2:', JSON.stringify({ exit: denyRaw.exitCode, ...denySummary, permissionDenials: denySummary.permissionDenials.map((d) => `${d.toolName}:${JSON.stringify(d.toolInput).slice(0, 80)}`) }));
    expect(denySummary.resultSeen).toBe(true);
    // The agent could read the mounted ticket and spec: no Read denial, and the only denial is the build.
    expect(denySummary.permissionDenials.filter((d) => d.toolName === 'Read')).toEqual([]);
    expect(denySummary.permissionDenials.some((d) => d.toolName === 'Bash' && JSON.stringify(d.toolInput).includes('build'))).toBe(true);
    expect(denyRaw.transcriptPath).toContain(path.join(id, 'implement', '2'));
  }, 360_000);

  // Observed (Haiku, coach-stack d9acd16): the model does call the Skill tool for grill-with-docs, but that skill has
  // disable-model-invocation: true, so Claude Code refuses the call itself ("cannot be used with Skill tool")
  // before permission rules run. It is a tool_result error, NOT a permission_denials entry. The deny rule is
  // proven on a model-invocable skill (tdd) in the next describe.
  it('grill-with-docs: the attempt is refused by disable-model-invocation (not a permission denial); skill never runs', async () => {
    const key: RunKey = { workflowId: id, stepId: 'skill-grill', attempt: 1 };
    const raw = await runner.runAgent(
      handle,
      { runKey: key, prompt: 'Use the Skill tool to invoke the grill-with-docs skill with the argument test, then reply DONE.', remainingBudgetUsd: 0.3 },
      adapter,
    );
    output.push(raw.stdout, raw.stderr);
    const sum = adapter.parseEvents(raw);
    skillRaws.push(raw);
    costs.push(sum.costUsdApiEquivalent ?? 0);
    const ev = toolEvidence(raw.stdout);
    console.log('grill-with-docs:', JSON.stringify({ subtype: sum.subtype, denials: sum.permissionDenials.map((d) => `${d.toolName}:${JSON.stringify(d.toolInput)}`), toolUses: ev.uses, toolResults: ev.results }));
    expect(ev.uses.some((u) => u.startsWith('Skill:') && u.includes('grill-with-docs'))).toBe(true);
    expect(ev.results.some((r) => r.includes('disable-model-invocation'))).toBe(true);
    expect(ev.results.some((r) => r.includes('Launching skill'))).toBe(false);
  }, 360_000);

  it('token scan: zero matches in transcripts, settings dir, docker inspect and test output', async () => {
    const inspectSbx = sh('docker', ['inspect', handle.id]);
    const inspectProxy = sh('docker', ['inspect', proxyName(prepKey)]);
    const scanner = new TokenScanner(tokenPathFor(home));
    scanner.scan('transcripts', [okRaw, denyRaw, ...skillRaws].map((r) => fs.readFileSync(r.transcriptPath)));
    scanner.scanDir('runs dir (settings, inputs, transcripts)', runsDir);
    scanner.scan('docker inspect', [inspectSbx, inspectProxy]);
    scanner.scanDir('worktree', handle.worktreePath);
    scanner.scan('test output', output);
    console.log('token scan (counts only):', JSON.stringify(scanner.result), 'total=' + scanner.total(), 'cost_usd=' + costs.reduce((a, b) => a + b, 0).toFixed(4));
    expect(scanner.total()).toBe(0);
    expect(costs.reduce((a, b) => a + b, 0)).toBeLessThan(1);
  }, 120_000);

  it('leaves no container or network behind after close', async () => {
    await runner.closeSandbox(handle);
    expect(dockerList(['ps', '-a', '--format', '{{.Names}}']).filter((n) => n.includes('adapter-test'))).toEqual([]);
    expect(dockerList(['network', 'ls', '--format', '{{.Name}}'])).not.toContain(networkName(prepKey));
  }, 120_000);
});

// A second sandbox whose profile omits `tdd`, a model-invocable skill: the generated Skill(tdd) deny must hold.
describe.skipIf(!process.env.FACTORY_DOCKER_TESTS)('ClaudeCodeAdapter skill deny on a model-invocable skill (docker)', () => {
  const id = `adapter-skill-${process.pid}`;
  const prepKey: RunKey = { workflowId: id, stepId: 'prepare', attempt: 1 };
  const branch = `factory/${id}`;
  const runner = new LocalDockerRunner({ factoryHome: home, clone });
  const adapter = new ClaudeCodeAdapter({ factoryHome: home });
  const runsDir = path.join(home, 'runs', id);
  let handle: Awaited<ReturnType<LocalDockerRunner['openSandbox']>>;

  beforeAll(async () => {
    const baseSha = sh('git', ['-C', clone, 'rev-parse', 'factory-pilot']).trim();
    const built = await buildImage({ clone, ref: baseSha });
    const parsed = validateProfile(JSON.parse(fs.readFileSync(webPath, 'utf8')));
    if (!parsed.ok) throw new Error(parsed.errors.join('; '));
    const profile: Profile = {
      ...parsed.value, id: 'web-no-tdd', image: built.tag,
      skills: parsed.value.skills.filter((k) => k !== 'tdd'),
      agent: { harness: 'claude-code', model: 'claude-haiku-5-5' },
      limits: { ...parsed.value.limits, maxTurnsPerStep: 6, stepTimeoutMinutes: 5 },
    };
    const job: TicketJob = {
      source: { kind: 'fixture', dir: '/unused' }, issue: null, title: 'skill test', profileId: profile.id,
      size: 's', baseBranch: 'factory-pilot', baseSha, branch, services: [],
    };
    const prepared = await adapter.prepare({
      runKey: prepKey, profile, job, committedSkills: await listCommittedSkills(clone, baseSha),
      ticket: { title: 't', body: 'b' }, spec: null,
    });
    handle = await runner.openSandbox(job, { runKey: prepKey, profile, imageTag: built.tag, mounts: prepared.mounts });
  }, 1_800_000);

  afterAll(async () => {
    await runner.dispose();
    try {
      sh('git', ['-C', clone, 'worktree', 'prune']);
      sh('git', ['-C', clone, 'branch', '-D', branch]);
    } catch {
      // never created
    }
    fs.rmSync(runsDir, { recursive: true, force: true });
  });

  it('records an attempt to use tdd as a permission denial', async () => {
    const raw = await runner.runAgent(
      handle,
      { runKey: { workflowId: id, stepId: 'skill-tdd', attempt: 1 }, prompt: 'Use the Skill tool to invoke the tdd skill with the argument test, then reply DONE.', remainingBudgetUsd: 0.3 },
      adapter,
    );
    const sum = adapter.parseEvents(raw);
    const ev = toolEvidence(raw.stdout);
    console.log('tdd:', JSON.stringify({ subtype: sum.subtype, cost: sum.costUsdApiEquivalent, denials: sum.permissionDenials.map((d) => `${d.toolName}:${JSON.stringify(d.toolInput)}`), toolUses: ev.uses, toolResults: ev.results }));
    expect(sum.permissionDenials.some((d) => d.toolName === 'Skill' && JSON.stringify(d.toolInput).includes('tdd'))).toBe(true);
    const scanner = new TokenScanner(tokenPathFor(home));
    scanner.scan('transcript', [raw.stdout]);
    scanner.scanDir('runs dir', runsDir);
    expect(scanner.total()).toBe(0);
  }, 360_000);
});
