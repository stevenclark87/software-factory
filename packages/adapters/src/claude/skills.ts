import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const SKILL_DIRS = ['.claude/skills', '.agents/skills'];

/**
 * Names of the skills committed at `ref`: the entries (directories or relative symlinks) under
 * `.claude/skills/` and `.agents/skills/`, from git's tree, so uncommitted files never count and symlinks
 * need no following. Plain files (a README) are not skills.
 */
export async function listCommittedSkills(repo: string, ref: string): Promise<string[]> {
  const names = new Set<string>();
  for (const dir of SKILL_DIRS) {
    let out = '';
    try {
      ({ stdout: out } = await execFileP('git', ['-C', repo, 'ls-tree', '-z', ref, `${dir}/`]));
    } catch {
      continue;
    }
    for (const rec of out.split('\0').filter(Boolean)) {
      const [meta, file] = rec.split('\t');
      const mode = meta!.split(' ')[0];
      // 040000 tree (a directory) or 120000 (a symlink to one); 100644 is a plain file.
      if (mode === '040000' || mode === '120000') names.add(file!.slice(dir.length + 1));
    }
  }
  return [...names].sort();
}
