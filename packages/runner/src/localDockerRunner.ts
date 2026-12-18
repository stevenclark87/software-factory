import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createSandbox, type Sandbox } from '@ai-hero/sandcastle';
import { docker as dockerSandbox } from '@ai-hero/sandcastle/sandboxes/docker';
import type { TicketJob } from '@factory/schema';
import type {
  ExecOptions,
  ExecResult,
  ExecutionRunner,
  OpenSandboxOptions,
  SandboxHandle,
} from './executionRunner.js';
import type { AgentStep, HarnessAdapter, RawResult } from './harnessAdapter.js';
import { toReadOnlyMounts } from './mounts.js';
import { networkName, proxyName } from './names.js';
import { buildSandboxEnv } from './sandboxEnv.js';
import { checkToken, tokenPathFor } from './token.js';

const execFileP = promisify(execFile);

export const PROXY_IMAGE = 'node:20-bookworm-slim';
export const UPSTREAM_BASE_URL = 'https://api.anthropic.com';
export const INSTALL_HOOK = { command: 'npm ci --offline --no-audit --no-fund', timeoutMs: 300_000 };
export const PROXY_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../proxy');

export interface LocalDockerRunnerConfig {
  /** FACTORY_HOME. The token path is derived from it: `<home>/secrets/claude-oauth-token`. */
  factoryHome: string;
  /** The scratch clone the worktrees and branches live in. */
  clone: string;
  containerUid?: number;
  containerGid?: number;
}

interface RunResources {
  network: string;
  proxy: string;
  sandbox?: Sandbox;
  sandboxId?: string;
}

async function docker(args: string[]): Promise<string> {
  const { stdout } = await execFileP('docker', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

async function dockerQuiet(args: string[]): Promise<void> {
  try {
    await docker(args);
  } catch {
    // best effort: used for cleanup and for "does not exist yet" probes
  }
}

const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`;

/** Builds the shell line for `exec`: optional `timeout`, optional `env`, then the quoted argv. */
export function buildExecCommand(cmd: string[], opts: ExecOptions = {}): string {
  if (cmd.length === 0) throw new Error('exec: empty command');
  const parts: string[] = [];
  if (opts.timeoutMs !== undefined) parts.push('timeout', '-k', '5', `${Math.max(1, Math.ceil(opts.timeoutMs / 1000))}s`);
  const env = Object.entries(opts.env ?? {});
  if (env.length) {
    parts.push('env');
    for (const [k, v] of env) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`exec: invalid env name ${k}`);
      parts.push(shq(`${k}=${v}`));
    }
  }
  return [...parts, ...cmd.map(shq)].join(' ');
}

/**
 * ExecutionRunner over Docker + Sandcastle 0.14.0. Per run: an `--internal` network, a credential proxy
 * (dual-homed: internal + bridge) holding the token, and a sandbox on the internal network only.
 * Only this file imports Sandcastle.
 */
export class LocalDockerRunner implements ExecutionRunner {
  private readonly runs = new Map<string, RunResources>();

  constructor(private readonly cfg: LocalDockerRunnerConfig) {}

  async openSandbox(job: TicketJob, opts: OpenSandboxOptions): Promise<SandboxHandle> {
    const tokenPath = checkToken(tokenPathFor(this.cfg.factoryHome), this.cfg.clone);
    const res: RunResources = { network: networkName(opts.runKey), proxy: proxyName(opts.runKey) };
    // Stale resources of the same run key (a retry after a crash) are replaced.
    await this.removeRunResources(res);
    let registered = false;
    try {
      await docker(['network', 'create', '--internal', res.network]);
      await this.startProxy(res, tokenPath);

      this.excludeSandcastleDir();
      const sandbox = await createSandbox({
        branch: job.branch,
        baseBranch: job.baseSha,
        cwd: this.cfg.clone,
        sandbox: dockerSandbox({
          imageName: opts.imageTag,
          containerUid: this.cfg.containerUid ?? 1000,
          containerGid: this.cfg.containerGid ?? 1000,
          network: res.network,
          env: buildSandboxEnv(res.proxy, opts.profile.env),
          mounts: toReadOnlyMounts(opts.mounts),
        }),
        hooks: { sandbox: { onSandboxReady: [INSTALL_HOOK] } },
      });
      res.sandbox = sandbox;
      res.sandboxId = sandbox.sandboxId;
      const id = sandbox.sandboxId;
      if (!id) throw new Error('sandbox has no id');
      this.runs.set(id, res);
      registered = true;
      return { id, branch: sandbox.branch, worktreePath: sandbox.worktreePath };
    } finally {
      if (!registered) await this.removeRunResources(res);
    }
  }

  async exec(handle: SandboxHandle, cmd: string[], opts: ExecOptions = {}): Promise<ExecResult> {
    const res = this.runs.get(handle.id);
    if (!res?.sandbox) throw new Error(`sandbox ${handle.id} is not open`);
    const r = await res.sandbox.exec(buildExecCommand(cmd, opts));
    return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr };
  }

  async runAgent(handle: SandboxHandle, step: AgentStep, adapter: HarnessAdapter): Promise<RawResult> {
    return adapter.run(
      { worktreePath: handle.worktreePath, exec: (cmd, opts) => this.exec(handle, cmd, opts) },
      step,
    );
  }

  async closeSandbox(handle: SandboxHandle): Promise<void> {
    const res = this.runs.get(handle.id);
    this.runs.delete(handle.id);
    if (!res) {
      await dockerQuiet(['rm', '-f', handle.id]);
      return;
    }
    await this.removeRunResources(res);
  }

  /** Closes everything still open. Safe to call from `finally`, including after failures. */
  async dispose(): Promise<void> {
    const all = [...this.runs.values()];
    this.runs.clear();
    for (const res of all) await this.removeRunResources(res);
  }

  private async startProxy(res: RunResources, tokenPath: string): Promise<void> {
    await docker([
      'run', '-d', '--name', res.proxy, '--network', res.network,
      '-v', `${PROXY_DIR}:/app:ro`,
      '-e', 'MODE=oauth', '-e', `UPSTREAM_BASE_URL=${UPSTREAM_BASE_URL}`,
      PROXY_IMAGE, 'node', '/app/proxy.mjs',
    ]);
    await docker(['network', 'connect', 'bridge', res.proxy]);
    await pipeTokenInto(res.proxy, tokenPath);
    await waitForListening(res.proxy);
  }

  private async removeRunResources(res: RunResources): Promise<void> {
    // Sandcastle's close removes the container, the worktree (kept if dirty) and leaves the branch.
    if (res.sandbox) {
      try {
        await res.sandbox.close();
      } catch {
        // fall through to the forced removal below
      }
      res.sandbox = undefined;
    }
    if (res.sandboxId) await dockerQuiet(['rm', '-f', res.sandboxId]);
    await dockerQuiet(['rm', '-f', res.proxy]);
    await dockerQuiet(['network', 'rm', res.network]);
  }

  private excludeSandcastleDir(): void {
    // Sandcastle keeps worktrees in <clone>/.sandcastle; keep that out of `git status` without touching
    // tracked files.
    const rel = execFileSyncGit(this.cfg.clone, ['rev-parse', '--git-path', 'info/exclude']);
    const file = path.resolve(this.cfg.clone, rel);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (current.split('\n').includes('.sandcastle/')) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${current && !current.endsWith('\n') ? '\n' : ''}.sandcastle/\n`);
  }
}

function execFileSyncGit(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
}

/**
 * The only path the token takes: host file -> stdin of `docker exec` -> a 0600 file inside the proxy
 * container. Never argv, env, a log or a return value. (S1 F10, slice1-lib.mjs startProxy.)
 */
function pipeTokenInto(proxy: string, tokenPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'docker',
      ['exec', '-i', proxy, 'sh', '-c', 'umask 077; mkdir -p /run/factory && cat > /run/factory/token'],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let stderr = '';
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`token pipe failed (${code}): ${stderr.slice(0, 200)}`))));
    child.stdin.on('error', () => undefined);
    child.stdin.end(fs.readFileSync(tokenPath));
  });
}

async function waitForListening(proxy: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let logs = '';
    try {
      const { stdout, stderr } = await execFileP('docker', ['logs', proxy]);
      logs = stdout + stderr;
    } catch {
      // not ready
    }
    if (logs.includes('listening on 8080')) return;
    if (Date.now() > deadline) throw new Error(`proxy ${proxy} did not start listening`);
    await new Promise((r) => setTimeout(r, 200));
  }
}
