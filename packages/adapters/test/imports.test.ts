import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const files = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));

// Dependency direction: schema <- adapters <- runner. Adapters stay portable and Sandcastle-free.
const FORBIDDEN = [/@factory\/runner/, /@ai-hero\/sandcastle/, /['"](?:\.\.\/)+(?:packages\/)?runner/];
const specifiers = (text: string): string[] =>
  [...text.matchAll(/(?:from|import|require\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);

describe('packages/adapters imports', () => {
  it('finds source files to scan', () => {
    expect(files(src).filter((f) => f.endsWith('.ts')).length).toBeGreaterThan(5);
  });
  it('never import @factory/runner, a relative path into runner, or Sandcastle', () => {
    const bad: string[] = [];
    for (const f of files(src).filter((f) => f.endsWith('.ts')))
      for (const spec of specifiers(fs.readFileSync(f, 'utf8')))
        if (FORBIDDEN.some((re) => re.test(`'${spec}'`))) bad.push(`${path.relative(src, f)} -> ${spec}`);
    expect(bad).toEqual([]);
  });
  it('catches a violation (self-check of the scanner)', () => {
    const s = specifiers("import x from '@factory/runner';\nimport y from '../../runner/src/a.js';\nimport z from '@ai-hero/sandcastle/sandboxes/docker';");
    expect(s.filter((x) => FORBIDDEN.some((re) => re.test(`'${x}'`)))).toHaveLength(3);
  });
});
