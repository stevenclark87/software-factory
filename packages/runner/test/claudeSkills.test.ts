import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listCommittedSkills } from '../src/claude/skills.js';

describe('listCommittedSkills', () => {
  let repo: string;
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim();
  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-skills-'));
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 't@example.invalid');
    git('config', 'user.name', 't');
    git('config', 'commit.gpgsign', 'false');
    // Skills live in .agents/skills; .claude/skills holds relative symlinks (design doc, skill pinning).
    for (const n of ['tdd', 'triage']) {
      fs.mkdirSync(path.join(repo, '.agents/skills', n), { recursive: true });
      fs.writeFileSync(path.join(repo, '.agents/skills', n, 'SKILL.md'), `# ${n}\n`);
    }
    fs.mkdirSync(path.join(repo, '.claude/skills'), { recursive: true });
    fs.symlinkSync('../../.agents/skills/tdd', path.join(repo, '.claude/skills/tdd'));
    fs.symlinkSync('../../.agents/skills/triage', path.join(repo, '.claude/skills/triage'));
    // Claude-only skill committed as a plain directory, and a stray file that is not a skill.
    fs.mkdirSync(path.join(repo, '.claude/skills/react'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude/skills/react/SKILL.md'), '# react\n');
    fs.writeFileSync(path.join(repo, '.claude/skills/README.md'), 'not a skill\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'skills');
    // An uncommitted skill must not count.
    fs.mkdirSync(path.join(repo, '.claude/skills/untracked'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.claude/skills/untracked/SKILL.md'), '# x\n');
  });
  afterAll(() => fs.rmSync(repo, { recursive: true, force: true }));

  it('returns the union of committed skill names from both locations, symlinks included', async () => {
    expect(await listCommittedSkills(repo, 'HEAD')).toEqual(['react', 'tdd', 'triage']);
  });
  it('returns an empty list when neither directory exists at the ref', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-noskills-'));
    execFileSync('git', ['-C', empty, 'init', '-q', '-b', 'main']);
    execFileSync('git', ['-C', empty, '-c', 'user.email=t@e.invalid', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'e']);
    expect(await listCommittedSkills(empty, 'HEAD')).toEqual([]);
    fs.rmSync(empty, { recursive: true, force: true });
  });
});
