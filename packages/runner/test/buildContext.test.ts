import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collectBuildContext } from '../src/buildContext.js';

let dir: string;
let head: string;
const git = (...a: string[]) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
const put = (rel: string, content: string) => {
  mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  writeFileSync(path.join(dir, rel), content);
};

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'factory-ctx-test-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  put('package.json', '{"name":"root"}');
  put('package-lock.json', '{"committed":true}');
  put('apps/web/package.json', '{"name":"web"}');
  put('infra/package.json', '{"name":"infra"}');
  put('packages/lib/package.json', '{"name":"lib"}');
  put('src/index.ts', 'not a manifest');
  put('apps/web/src/package.json', 'nested, not a manifest');
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  head = git('rev-parse', 'HEAD');
  // Uncommitted edits and an untracked manifest must not leak in.
  put('package-lock.json', '{"committed":false}');
  put('packages/new/package.json', '{"untracked":true}');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('collectBuildContext', () => {
  it('reads committed content, not working-tree content', async () => {
    const ctx = await collectBuildContext({ clone: dir, ref: 'main' });
    expect(ctx.commitSha).toBe(head);
    expect(ctx.files['package-lock.json']).toBe('{"committed":true}');
  });
  it('collects only manifests', async () => {
    const ctx = await collectBuildContext({ clone: dir, ref: head });
    expect(Object.keys(ctx.files)).toEqual([
      'apps/web/package.json',
      'infra/package.json',
      'package-lock.json',
      'package.json',
      'packages/lib/package.json',
    ]);
  });
  it('rejects an unknown ref', async () => {
    await expect(collectBuildContext({ clone: dir, ref: 'nope' })).rejects.toThrow();
  });
});
