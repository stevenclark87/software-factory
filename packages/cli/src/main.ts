import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildImage } from '@factory/runner';
import { parseArgs } from './args.js';
import { factoryHome, guardRepoPath } from './guard.js';

// dist/ -> cli -> packages -> repo root -> Project_Repositories -> ROOT, then /factory.
const here = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_HOME = path.resolve(here, '../../../../../factory');

export async function main(argv: string[], env: NodeJS.ProcessEnv = process.env): Promise<number> {
  try {
    const args = parseArgs(argv);
    const clone = guardRepoPath(args.repo, factoryHome(env, DEFAULT_HOME));
    const result = await buildImage({ clone, ref: args.ref, rebuild: args.rebuild });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}
