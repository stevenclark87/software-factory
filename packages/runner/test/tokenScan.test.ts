import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TokenScanner } from './tokenScan.js';

describe('TokenScanner', () => {
  it('counts full, prefix and suffix matches and nothing else', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scan-'));
    const f = path.join(dir, 't');
    const tok = 'sk-fake-' + 'a'.repeat(20) + 'MIDDLE' + 'z'.repeat(20) + '-end';
    fs.writeFileSync(f, tok + '\n');
    const s = new TokenScanner(f);
    s.scan('hit', [`x ${tok} y`, 'nothing here']);
    s.scan('clean', ['nothing here']);
    expect(s.result.hit).toEqual({ blobs: 2, full: 1, prefix24: 1, suffix24: 1 });
    expect(s.result.clean?.full).toBe(0);
    expect(s.total()).toBe(3);
    fs.rmSync(dir, { recursive: true });
  });
});
