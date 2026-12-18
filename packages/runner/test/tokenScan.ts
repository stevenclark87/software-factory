import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Ported from docs/spikes/s1-sandcastle/slice1-token-scan.mjs. Looks for the full token, its first 24 and its
 * last 24 characters. Returns match COUNTS only: neither the token nor any fragment leaves this module.
 */
export interface ScanRow {
  blobs: number;
  full: number;
  prefix24: number;
  suffix24: number;
}

export type ScanResult = Record<string, ScanRow>;

function countIn(buf: Buffer, needle: Buffer): number {
  if (needle.length === 0) return 0;
  let n = 0;
  for (let i = buf.indexOf(needle); i !== -1; i = buf.indexOf(needle, i + needle.length)) n++;
  return n;
}

export function* walk(dir: string): Generator<string> {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules') continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) yield* walk(p);
    else if (ent.isFile()) yield p;
  }
}

export class TokenScanner {
  private readonly needles: { full: Buffer; prefix24: Buffer; suffix24: Buffer };
  readonly result: ScanResult = {};

  constructor(tokenFile: string) {
    const token = fs.readFileSync(tokenFile, 'utf8').trim();
    if (!token) throw new Error('token file is empty');
    this.needles = {
      full: Buffer.from(token),
      prefix24: Buffer.from(token.slice(0, 24)),
      suffix24: Buffer.from(token.slice(-24)),
    };
  }

  scan(label: string, blobs: Array<string | Buffer>): void {
    const row: ScanRow = { blobs: blobs.length, full: 0, prefix24: 0, suffix24: 0 };
    for (const b of blobs) {
      const buf = typeof b === 'string' ? Buffer.from(b) : b;
      row.full += countIn(buf, this.needles.full);
      row.prefix24 += countIn(buf, this.needles.prefix24);
      row.suffix24 += countIn(buf, this.needles.suffix24);
    }
    this.result[label] = row;
  }

  scanDir(label: string, dir: string): void {
    this.scan(label, [...walk(dir)].map((f) => fs.readFileSync(f)));
  }

  scanGitDiff(label: string, worktree: string, baseRef: string): void {
    this.scan(label, [execFileSync('git', ['-C', worktree, 'diff', baseRef], { maxBuffer: 1 << 28 })]);
  }

  total(): number {
    return Object.values(this.result).reduce((n, r) => n + r.full + r.prefix24 + r.suffix24, 0);
  }
}
