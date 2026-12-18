import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/** FACTORY_HOME is required: the factory state directory (for example <Software_Factory_Test>/factory). */
export function factoryHome(env: NodeJS.ProcessEnv): string {
  const raw = env.FACTORY_HOME;
  if (!raw) {
    throw new Error(
      'FACTORY_HOME is not set. Set it to the factory state directory (for example <Software_Factory_Test>/factory).',
    );
  }
  try {
    const real = realpathSync(path.resolve(raw));
    if (statSync(real).isDirectory()) return real;
  } catch {
    // fall through
  }
  throw new Error(`FACTORY_HOME ${raw} does not exist or is not a directory.`);
}

/** Returns the realpath of `repo` if it is strictly inside `<home>/repos/`; throws otherwise. */
export function guardRepoPath(repo: string, home: string): string {
  const allowed = realpathSync(path.join(home, 'repos'));
  let real: string;
  try {
    real = realpathSync(path.resolve(repo));
  } catch {
    throw new Error(`--repo ${repo} does not exist; builds are only allowed from clones under ${allowed}`);
  }
  const rel = path.relative(allowed, real);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`refusing --repo ${repo}: builds are only allowed from clones under ${allowed}`);
  }
  return real;
}
