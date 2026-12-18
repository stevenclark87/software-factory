import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { collectBuildContext } from './buildContext.js';
import { imageTag } from './imageTag.js';

const execFileP = promisify(execFile);

export const DEFAULT_IMAGE_REV = '3';
export const DOCKERFILE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../image/Dockerfile');

export interface BuildImageOptions {
  /** Path to the coach-stack clone (caller guards it). */
  clone: string;
  ref: string;
  repoName?: string;
  imageRev?: string;
  rebuild?: boolean;
  dockerfilePath?: string;
}

export interface BuildImageResult {
  tag: string;
  imageId: string;
  commitSha: string;
  buildSeconds: number;
  sizeBytes: number;
  checks: Record<string, string>;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function docker(args: string[]): Promise<string> {
  const { stdout } = await execFileP('docker', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
}

async function imageExists(tag: string): Promise<boolean> {
  try {
    await docker(['image', 'inspect', tag, '--format', '{{.Id}}']);
    return true;
  } catch {
    return false;
  }
}

function pinned(dockerfile: string, name: string): string {
  const m = new RegExp(`^ARG ${name}=(\\S+)`, 'm').exec(dockerfile);
  if (!m?.[1]) throw new Error(`Dockerfile has no pin for ${name}`);
  return m[1];
}

/** Runs the in-image checks against the Dockerfile's pins. Throws on any mismatch. */
export async function runBuildChecks(tag: string, dockerfile: string): Promise<Record<string, string>> {
  const run = async (cmd: string[]) => (await docker(['run', '--rm', tag, ...cmd])).trim();
  const checks: Record<string, string> = {};

  checks.claude = await run(['claude', '--version']);
  const wantClaude = pinned(dockerfile, 'CLAUDE_CODE_VERSION');
  if (!checks.claude.includes(wantClaude)) throw new Error(`claude --version "${checks.claude}" lacks ${wantClaude}`);

  checks.cdk = await run(['cdk', '--version']);
  const wantCdk = pinned(dockerfile, 'AWS_CDK_VERSION');
  if (!checks.cdk.includes(wantCdk)) throw new Error(`cdk --version "${checks.cdk}" lacks ${wantCdk}`);

  checks.uid = await run(['id', '-u']);
  if (checks.uid !== '1000') throw new Error(`id -u is ${checks.uid}, expected 1000`);

  // The build already fails on a sha mismatch; re-verify the installed binary against the pin.
  const arch = await run(['uname', '-m']);
  const want = pinned(dockerfile, arch === 'aarch64' ? 'CLAUDE_CODE_SHA256_ARM64' : 'CLAUDE_CODE_SHA256_AMD64');
  const out = await run(['sh', '-c', 'sha256sum "$(readlink -f /opt/claude/.local/bin/claude)"']);
  checks.installerSha256 = out.split(/\s+/)[0] ?? '';
  if (checks.installerSha256 !== want) throw new Error(`claude binary sha256 ${checks.installerSha256} != pinned ${want}`);
  return checks;
}

export async function buildImage(opts: BuildImageOptions): Promise<BuildImageResult> {
  const { clone, ref, repoName = 'coach-stack', imageRev = DEFAULT_IMAGE_REV, rebuild = false } = opts;
  const dockerfile = await readFile(opts.dockerfilePath ?? DOCKERFILE_PATH, 'utf8');
  const ctx = await collectBuildContext({ clone, ref });
  const tag = imageTag({
    repoName,
    imageRev,
    lockfileSha256: sha256(ctx.files['package-lock.json'] ?? ''),
    dockerfileSha256: sha256(dockerfile),
  });

  const start = Date.now();
  if (rebuild || !(await imageExists(tag))) {
    const dir = await mkdtemp(path.join(tmpdir(), 'factory-image-'));
    try {
      await writeFile(path.join(dir, 'Dockerfile'), dockerfile);
      for (const [rel, content] of Object.entries(ctx.files)) {
        const dest = path.join(dir, 'deps', rel);
        await mkdir(path.dirname(dest), { recursive: true });
        await writeFile(dest, content);
      }
      await docker(['build', '-t', tag, dir]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  const buildSeconds = Math.round((Date.now() - start) / 1000);

  const checks = await runBuildChecks(tag, dockerfile);
  const info = JSON.parse(await docker(['image', 'inspect', tag])) as Array<{ Id: string; Size: number }>;
  const first = info[0];
  if (!first) throw new Error(`docker image inspect returned nothing for ${tag}`);
  return { tag, imageId: first.Id, commitSha: ctx.commitSha, buildSeconds, sizeBytes: first.Size, checks };
}
