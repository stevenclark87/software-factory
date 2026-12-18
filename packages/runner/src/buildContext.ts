import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);

export interface BuildContext {
  /** Full commit sha that `ref` resolved to. */
  commitSha: string;
  /** Committed manifest contents keyed by repo-relative path. */
  files: Record<string, string>;
}

const MANIFEST = [
  /^package\.json$/,
  /^package-lock\.json$/,
  /^apps\/[^/]+\/package\.json$/,
  /^infra\/package\.json$/,
  /^packages\/[^/]+\/package\.json$/,
];

async function git(clone: string, args: string[]): Promise<string> {
  const { stdout } = await execFileP('git', ['-C', clone, ...args], { maxBuffer: 256 * 1024 * 1024 });
  return stdout;
}

/** Reads manifests and the lockfile as committed at `ref`; working-tree edits are never seen. */
export async function collectBuildContext(opts: { clone: string; ref: string }): Promise<BuildContext> {
  const { clone, ref } = opts;
  const commitSha = (await git(clone, ['rev-parse', '--verify', `${ref}^{commit}`])).trim();
  const listing = await git(clone, ['ls-tree', '-r', '--name-only', '-z', commitSha]);
  const paths = listing.split('\0').filter((p) => p && MANIFEST.some((re) => re.test(p)));
  if (!paths.includes('package-lock.json')) throw new Error(`no committed package-lock.json at ${ref}`);
  const files: Record<string, string> = {};
  for (const p of paths.sort()) files[p] = await git(clone, ['show', `${commitSha}:${p}`]);
  return { commitSha, files };
}
