import { realpathSync } from 'node:fs';
import path from 'node:path';

/** ROOT/factory, assuming this repo sits at ROOT/Project_Repositories/<name>; override with FACTORY_HOME. */
export function factoryHome(env: NodeJS.ProcessEnv, defaultHome: string): string {
  return env.FACTORY_HOME ? path.resolve(env.FACTORY_HOME) : defaultHome;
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
