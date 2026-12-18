import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkToken, tokenPathFor } from '../src/token.js';

let dir: string;
let clone: string;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tok-')));
  clone = path.join(dir, 'clone');
  fs.mkdirSync(clone);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function tokenFile(where: string, content: string, mode: number): string {
  const f = path.join(where, 'claude-oauth-token');
  fs.writeFileSync(f, content, { mode });
  fs.chmodSync(f, mode);
  return f;
}

describe('checkToken', () => {
  it('accepts a 0600 non-empty file outside the clone', () => {
    const f = tokenFile(dir, 'x\n', 0o600);
    expect(checkToken(f, clone)).toBe(f);
  });
  it('rejects the wrong mode', () => {
    expect(() => checkToken(tokenFile(dir, 'x', 0o644), clone)).toThrow(/0600/);
  });
  it('rejects a file inside the clone, including through a symlink', () => {
    expect(() => checkToken(tokenFile(clone, 'x', 0o600), clone)).toThrow(/inside the clone/);
    const link = path.join(dir, 'link');
    fs.symlinkSync(path.join(clone, 'claude-oauth-token'), link);
    expect(() => checkToken(link, clone)).toThrow(/inside the clone/);
  });
  it('rejects an empty file', () => {
    expect(() => checkToken(tokenFile(dir, '', 0o600), clone)).toThrow(/empty/);
  });
  it('does not put file content in errors', () => {
    try {
      checkToken(tokenFile(dir, 'SECRET-CONTENT', 0o644), clone);
    } catch (e) {
      expect(String(e)).not.toContain('SECRET-CONTENT');
    }
  });
  it('derives the path from FACTORY_HOME', () => {
    expect(tokenPathFor('/h')).toBe('/h/secrets/claude-oauth-token');
  });
});
