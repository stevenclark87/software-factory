import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Profile, RunKey, TicketJob } from '@factory/schema';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildImage } from '../src/buildImage.js';
import type { SandboxHandle } from '../src/executionRunner.js';
import { LocalDockerRunner } from '../src/localDockerRunner.js';
import { networkName, proxyName } from '../src/names.js';
import { tokenPathFor } from '../src/token.js';
import { TokenScanner } from './tokenScan.js';

// Opt-in: Docker, network, FACTORY_HOME, the scratch clone at $FACTORY_HOME/repos/coach-stack and the real
// token file. One real (Haiku, max-turns 1) model call.
const home = process.env.FACTORY_HOME ?? '';
const clone = path.join(home, 'repos', 'coach-stack');
const sh = (cmd: string, args: string[]) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const dockerList = (args: string[]) => sh('docker', args).split('\n').filter(Boolean);

describe.skipIf(!process.env.FACTORY_DOCKER_TESTS)('LocalDockerRunner (docker)', () => {
  const runKey: RunKey = { workflowId: `runner-test-${process.pid}`, stepId: 'implement', attempt: 1 };
  const branch = `factory/runner-test-${process.pid}`;
  const net = networkName(runKey);
  const proxy = proxyName(runKey);
  const tokenFile = tokenPathFor(home);
  const roDir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-ro-'));
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-scan-'));
  const output: string[] = []; // everything the tests saw, scanned for the token at the end
  const runner = new LocalDockerRunner({ factoryHome: home, clone });
  let handle: SandboxHandle;
  let baseSha: string;
  let scanner: TokenScanner;
  let costUsd: number | null = null;

  const seen = (...s: string[]) => output.push(...s);
  const exec = async (cmd: string[], opts?: { env?: Record<string, string>; timeoutMs?: number }) => {
    const r = await runner.exec(handle, cmd, opts);
    seen(r.stdout, r.stderr);
    return r;
  };

  beforeAll(async () => {
    if (!home) throw new Error('set FACTORY_HOME to the factory state directory');
    fs.writeFileSync(path.join(roDir, 'config.json'), '{}\n');
    sh('git', ['-C', clone, 'fetch', '-q', 'origin']);
    baseSha = sh('git', ['-C', clone, 'rev-parse', 'origin/factory-pilot']).trim();
    const built = await buildImage({ clone, ref: 'origin/factory-pilot' });
    const profile: Profile = {
      id: 'runner-test',
      agent: { harness: 'claude-code', model: 'claude-haiku-5-5' },
      image: built.tag,
      skills: ['none'],
      env: { COACH_STACK_MEMORY_RUN: '1' },
      tools: { allow: [], deny: [] },
      network: { egress: [] },
      checks: [],
      limits: { stepTimeoutMinutes: null, maxTurnsPerStep: null, ticketRunMaxTokens: null, ticketRunMaxCostUsd: null },
    };
    const job: TicketJob = {
      source: { kind: 'fixture', dir: roDir },
      issue: null,
      title: 'runner test',
      profileId: profile.id,
      size: 's',
      baseBranch: 'factory-pilot',
      baseSha,
      branch,
      services: [],
    };
    handle = await runner.openSandbox(job, {
      runKey,
      profile,
      imageTag: built.tag,
      mounts: [{ hostPath: roDir, sandboxPath: '/mnt/ro' }],
    });
    scanner = new TokenScanner(tokenFile);
  }, 1_800_000);

  afterAll(async () => {
    await runner.dispose();
    // Leave the scratch clone as found.
    try {
      sh('git', ['-C', clone, 'worktree', 'prune']);
      sh('git', ['-C', clone, 'branch', '-D', branch]);
    } catch {
      // branch already gone
    }
    fs.rmSync(roDir, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it('(a) cannot resolve an external host', async () => {
    const r = await exec(['getent', 'hosts', 'registry.npmjs.org'], { timeoutMs: 30_000 });
    expect(r.exitCode).not.toBe(0);
    expect(r.stdout.trim()).toBe('');
  });

  it('(b) reaches the proxy over HTTP', async () => {
    const r = await exec(
      ['node', '-e', `fetch('http://${proxy}:8080/').then(r=>console.log('status='+r.status),e=>{console.log('ERR '+e.cause?.code);process.exit(1)})`],
      { timeoutMs: 60_000 },
    );
    expect(r.stdout).toMatch(/status=\d{3}/);
  });

  it('(c) cannot write to a read-only mount', async () => {
    const r = await exec(['sh', '-c', 'touch /mnt/ro/x 2>&1']);
    expect(r.exitCode).not.toBe(0);
    expect(r.stdout + r.stderr).toContain('Read-only file system');
    const read = await exec(['cat', '/mnt/ro/config.json']);
    expect(read.stdout.trim()).toBe('{}');
  });

  it('(d) exec returns exit code and output, env and quoting survive', async () => {
    const ok = await exec(['sh', '-c', 'echo out; echo err >&2; exit 3']);
    expect(ok).toMatchObject({ exitCode: 3, stdout: 'out\n', stderr: 'err\n' });
    const env = await exec(['sh', '-c', 'echo "$FOO|$COACH_STACK_MEMORY_RUN"'], { env: { FOO: "a b'c" } });
    expect(env.stdout.trim()).toBe("a b'c|1");
    const to = await exec(['sleep', '30'], { timeoutMs: 1000 });
    expect(to.exitCode).not.toBe(0);
  }, 120_000);

  it('(f) makes one real model call through the proxy', async () => {
    const r = await exec(
      ['claude', '-p', 'Reply with the single word OK.', '--model', 'claude-haiku-5-5', '--max-turns', '1', '--output-format', 'json'],
      { timeoutMs: 180_000 },
    );
    const j = JSON.parse(r.stdout) as { subtype?: string; total_cost_usd?: number };
    costUsd = j.total_cost_usd ?? null;
    console.log(`model call: subtype=${j.subtype} total_cost_usd=${costUsd}`);
    expect(j.subtype).toBe('success');
  }, 240_000);

  it('(g) token scan: zero matches across inspect, env, run dirs, diff and test output', async () => {
    const inspectSbx = sh('docker', ['inspect', handle.id]);
    const inspectProxy = sh('docker', ['inspect', proxy]);
    const proxyLogs = sh('docker', ['logs', proxy]);
    const containerEnv = (await exec(['env'])).stdout;
    // The proxy holds the token only as a file: prove that the file is there, then do not read it.
    const proxyEnv = sh('docker', ['exec', proxy, 'env']);
    scanner.scan('docker inspect (sandbox, proxy)', [inspectSbx, inspectProxy]);
    scanner.scan('sandbox env', [containerEnv]);
    scanner.scan('proxy env and logs', [proxyEnv, proxyLogs]);
    scanner.scanDir('run dir (.sandcastle)', path.join(clone, '.sandcastle'));
    scanner.scanDir('read-only mount dir', roDir);
    scanner.scanGitDiff('worktree diff vs base', handle.worktreePath, baseSha);
    scanner.scanDir('worktree files', handle.worktreePath);
    scanner.scan('test output', output);
    console.log('token scan (counts only):', JSON.stringify(scanner.result), 'total=' + scanner.total());
    const rows = Object.entries(scanner.result).map(([k, v]) => `${k}:${v.full + v.prefix24 + v.suffix24}`);
    expect(rows.filter((r) => !r.endsWith(':0'))).toEqual([]);
    expect(scanner.total()).toBe(0);
    const mode = sh('docker', ['exec', proxy, 'stat', '-c', '%a', '/run/factory/token']).trim();
    expect(mode).toBe('600');
    // Sandbox is on the internal network only.
    const nets = Object.keys((JSON.parse(inspectSbx) as Array<{ NetworkSettings: { Networks: object } }>)[0]!.NetworkSettings.Networks);
    expect(nets).toEqual([net]);
  }, 120_000);

  it('(e) closeSandbox keeps the branch and removes container, proxy and network; is idempotent', async () => {
    await runner.closeSandbox(handle);
    await runner.closeSandbox(handle);
    const branches = sh('git', ['-C', clone, 'branch', '--list', branch]);
    expect(branches).toContain(branch);
    expect(dockerList(['ps', '-a', '--format', '{{.Names}}'])).not.toEqual(expect.arrayContaining([handle.id]));
    expect(dockerList(['ps', '-a', '--format', '{{.Names}}'])).not.toContain(proxy);
    expect(dockerList(['network', 'ls', '--format', '{{.Name}}'])).not.toContain(net);
  }, 120_000);

  it('(h) a failed openSandbox leaves no container or network behind', async () => {
    const key: RunKey = { workflowId: `runner-fail-${process.pid}`, stepId: 'implement', attempt: 1 };
    const failBranch = `factory/runner-fail-${process.pid}`;
    const profile = { id: 'x', env: {} } as unknown as Profile;
    const job = { branch: failBranch, baseSha, baseBranch: 'factory-pilot' } as TicketJob;
    await expect(
      runner.openSandbox(job, { runKey: key, profile, imageTag: 'factory/does-not-exist:0', mounts: [] }),
    ).rejects.toThrow();
    expect(dockerList(['ps', '-a', '--format', '{{.Names}}']).filter((n) => n.includes('runner-fail'))).toEqual([]);
    expect(dockerList(['network', 'ls', '--format', '{{.Name}}']).filter((n) => n.includes('runner-fail'))).toEqual([]);
    try {
      sh('git', ['-C', clone, 'worktree', 'prune']);
      sh('git', ['-C', clone, 'branch', '-D', failBranch]);
    } catch {
      // never created
    }
  }, 120_000);
});
