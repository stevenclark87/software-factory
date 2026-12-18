import { describe, expect, it } from 'vitest';
import { unwrapSessionStart } from '../src/claude/sessionStart.js';

const envelope = (ctx: unknown) =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: ctx } });

describe('unwrapSessionStart', () => {
  it('returns additionalContext from the hookSpecificOutput envelope (S1 F10 probe 5 shape)', () => {
    const ctx = '# Project memory\n- item with "quotes" and unicode ✓';
    expect(unwrapSessionStart(envelope(ctx) + '\n')).toEqual({ snapshot: ctx, note: null });
  });
  it('reports no snapshot for empty output (variable still set, or nothing to say)', () => {
    const r = unwrapSessionStart('');
    expect(r.snapshot).toBeNull();
    expect(r.note).toMatch(/empty/i);
  });
  it('reports no snapshot for non-JSON output', () => {
    const r = unwrapSessionStart('Error: something broke');
    expect(r.snapshot).toBeNull();
    expect(r.note).toMatch(/not valid JSON/i);
  });
  it('reports no snapshot when the envelope lacks additionalContext', () => {
    expect(unwrapSessionStart(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart' } })).snapshot).toBeNull();
    expect(unwrapSessionStart(envelope(42)).snapshot).toBeNull();
    expect(unwrapSessionStart(envelope('   ')).snapshot).toBeNull();
    expect(unwrapSessionStart('[]').snapshot).toBeNull();
  });
});
