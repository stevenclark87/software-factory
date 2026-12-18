import type { PermissionDenial, RunSummary } from '../harnessAdapter.js';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/**
 * Summarizes a Claude Code `--output-format stream-json` stream from its final `result` event (shapes: S1 F10
 * probe 4, F12). Non-JSON lines are skipped. A stream without a result event is an unfinished error.
 */
export function parseStreamJson(text: string): RunSummary {
  let result: Obj | null = null;
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const e: unknown = JSON.parse(line);
      if (isObj(e) && e.type === 'result') result = e;
    } catch {
      // partial or noisy line
    }
  }
  if (!result) {
    return {
      resultSeen: false, subtype: null, isError: true, numTurns: null, costUsdApiEquivalent: null,
      tokens: { input: 0, output: 0, cacheCreation: 0, cacheRead: 0 }, permissionDenials: [],
    };
  }
  const usage = isObj(result.usage) ? result.usage : {};
  const denials: PermissionDenial[] = Array.isArray(result.permission_denials)
    ? result.permission_denials.filter(isObj).map((d) => ({ toolName: String(d.tool_name ?? ''), toolInput: d.tool_input }))
    : [];
  return {
    resultSeen: true,
    subtype: typeof result.subtype === 'string' ? result.subtype : null,
    isError: result.is_error === true,
    numTurns: typeof result.num_turns === 'number' ? result.num_turns : null,
    costUsdApiEquivalent: typeof result.total_cost_usd === 'number' ? result.total_cost_usd : null,
    tokens: {
      input: num(usage.input_tokens),
      output: num(usage.output_tokens),
      cacheCreation: num(usage.cache_creation_input_tokens),
      cacheRead: num(usage.cache_read_input_tokens),
    },
    permissionDenials: denials,
  };
}
