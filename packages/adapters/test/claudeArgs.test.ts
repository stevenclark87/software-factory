import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { buildClaudeArgs, stepBudgetUsd } from '../src/claude/args.js';

// Same single-quote scheme as the runner's exec layer (the adapters package cannot import the runner).
const buildExecCommand = (cmd: string[]): string => cmd.map((w) => `'${w.replace(/'/g, `'\\''`)}'`).join(' ');

const base = {
  prompt: 'Implement the ticket.',
  model: 'claude-opus-5-5',
  maxTurns: 30,
  maxBudgetUsd: 1.75,
  settingsPath: '/mnt/factory-config/settings.json',
};
const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1];

describe('buildClaudeArgs', () => {
  const a = buildClaudeArgs(base);
  it('is a print-mode stream-json run with the verbose flag', () => {
    expect(a[0]).toBe('-p');
    expect(a[1]).toBe(base.prompt);
    expect(after(a, '--output-format')).toBe('stream-json');
    expect(a).toContain('--verbose');
  });
  it('passes model, turns and budget as separate numeric-safe words', () => {
    expect(after(a, '--model')).toBe('claude-opus-5-5');
    expect(after(a, '--max-turns')).toBe('30');
    expect(after(a, '--max-budget-usd')).toBe('1.75');
  });
  it('uses project setting sources, the factory settings file and an explicit non-bypass mode', () => {
    expect(after(a, '--setting-sources')).toBe('project');
    expect(after(a, '--settings')).toBe('/mnt/factory-config/settings.json');
    expect(after(a, '--permission-mode')).toBe('default');
    expect(a.join(' ')).not.toMatch(/dangerously|bypass/i);
  });
  it('adds --append-system-prompt only when there is a snapshot', () => {
    expect(a).not.toContain('--append-system-prompt');
    const b = buildClaudeArgs({ ...base, appendSystemPrompt: 'memory text' });
    expect(after(b, '--append-system-prompt')).toBe('memory text');
    expect(buildClaudeArgs({ ...base, appendSystemPrompt: null })).not.toContain('--append-system-prompt');
  });
  it.each([
    [{ maxTurns: 0 }],
    [{ maxTurns: 2.5 }],
    [{ maxTurns: Number.NaN }],
    [{ maxBudgetUsd: 0 }],
    [{ maxBudgetUsd: -1 }],
    [{ maxBudgetUsd: Number.POSITIVE_INFINITY }],
  ])('rejects invalid limit %j', (bad) => {
    expect(() => buildClaudeArgs({ ...base, ...bad })).toThrow();
  });
  it('rejects a prompt that would parse as a flag', () => {
    expect(() => buildClaudeArgs({ ...base, prompt: '--model x' })).toThrow(/prompt/);
  });
  it('survives the exec quoting layer byte for byte (spaces, quotes, newlines, $ and backticks)', () => {
    const nasty = "it's a \"test\"\n$(touch /tmp/pwned) `id` $HOME; echo hi";
    const args = buildClaudeArgs({ ...base, prompt: nasty, appendSystemPrompt: "snap 'shot'\nline2 $X" });
    const cmd = buildExecCommand(['node', '-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', '--', ...args]);
    const out = execFileSync('sh', ['-c', cmd], { encoding: 'utf8' });
    expect(JSON.parse(out)).toEqual(args);
  });
});

describe('stepBudgetUsd', () => {
  it('is the remaining ticket budget minus about one first call', () => {
    expect(stepBudgetUsd(2)).toBe(1.75);
  });
  it('never drops below one first call once the step may start', () => {
    expect(stepBudgetUsd(0.3)).toBe(0.25);
    expect(stepBudgetUsd(0.25)).toBe(0.25);
  });
  it('honours a custom floor and rounds to cents', () => {
    expect(stepBudgetUsd(1.0, 0.1)).toBe(0.9);
    expect(stepBudgetUsd(1.23456, 0.1)).toBe(1.13);
  });
  it('rounds down so it never exceeds the remaining budget', () => {
    expect(stepBudgetUsd(0.999, 0.25)).toBe(0.74);
  });
});
