import { describe, expect, it } from 'vitest';
import { parseStreamJson } from '../src/claude/stream.js';

const line = (o: unknown) => JSON.stringify(o);
const init = { type: 'system', subtype: 'init', model: 'claude-haiku-5-5', permissionMode: 'default' };
const assistant = { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } };
const result = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  num_turns: 3,
  total_cost_usd: 0.0425,
  usage: { input_tokens: 12, output_tokens: 34, cache_creation_input_tokens: 5, cache_read_input_tokens: 6 },
  permission_denials: [],
};

describe('parseStreamJson', () => {
  it('summarizes the final result event', () => {
    const s = parseStreamJson([line(init), line(assistant), line(result)].join('\n') + '\n');
    expect(s).toEqual({
      resultSeen: true,
      subtype: 'success',
      isError: false,
      numTurns: 3,
      costUsdApiEquivalent: 0.0425,
      tokens: { input: 12, output: 34, cacheCreation: 5, cacheRead: 6 },
      permissionDenials: [],
    });
  });

  it('surfaces every permission denial with tool name and input', () => {
    const denials = [
      { tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'npm run -w apps/web build' } },
      { tool_name: 'Skill', tool_use_id: 't2', tool_input: { skill: 'tdd' } },
    ];
    const s = parseStreamJson(line({ ...result, subtype: 'error_max_turns', is_error: true, permission_denials: denials }));
    expect(s.subtype).toBe('error_max_turns');
    expect(s.isError).toBe(true);
    expect(s.permissionDenials).toEqual([
      { toolName: 'Bash', toolInput: { command: 'npm run -w apps/web build' } },
      { toolName: 'Skill', toolInput: { skill: 'tdd' } },
    ]);
  });

  it('reports budget exhaustion as an error subtype', () => {
    const s = parseStreamJson(line({ ...result, subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.2456 }));
    expect(s).toMatchObject({ subtype: 'error_max_budget_usd', isError: true, costUsdApiEquivalent: 0.2456 });
  });

  it('skips non-JSON lines and uses the last result event', () => {
    const s = parseStreamJson(['warning: noise', line(result), '{broken', line({ ...result, num_turns: 9 })].join('\n'));
    expect(s.numTurns).toBe(9);
  });

  it('marks a stream with no result event as an unfinished error', () => {
    const s = parseStreamJson([line(init), line(assistant)].join('\n'));
    expect(s).toMatchObject({ resultSeen: false, subtype: null, isError: true, numTurns: null, costUsdApiEquivalent: null });
    expect(s.tokens).toEqual({ input: 0, output: 0, cacheCreation: 0, cacheRead: 0 });
    expect(s.permissionDenials).toEqual([]);
  });

  it('tolerates a result with missing usage and denials', () => {
    const s = parseStreamJson(line({ type: 'result', subtype: 'success', is_error: false }));
    expect(s.resultSeen).toBe(true);
    expect(s.tokens.output).toBe(0);
    expect(s.permissionDenials).toEqual([]);
  });
});
