import { firstCallFloorUsd } from '@factory/schema';

export interface ClaudeArgsInput {
  prompt: string;
  model: string;
  maxTurns: number;
  maxBudgetUsd: number;
  /** Path of the factory settings file as seen inside the sandbox. */
  settingsPath: string;
  /** Memory snapshot; omitted when there is none. */
  appendSystemPrompt?: string | null;
}

/**
 * argv for `claude`, unquoted (the runner's exec quotes each word). The prompt is the word after `-p`, so a
 * prompt starting with `-` is refused rather than parsed as a flag.
 */
export function buildClaudeArgs(i: ClaudeArgsInput): string[] {
  if (!Number.isInteger(i.maxTurns) || i.maxTurns <= 0) throw new Error(`maxTurns must be a positive integer: ${i.maxTurns}`);
  if (!Number.isFinite(i.maxBudgetUsd) || i.maxBudgetUsd <= 0) throw new Error(`maxBudgetUsd must be positive: ${i.maxBudgetUsd}`);
  if (i.prompt.trimStart().startsWith('-')) throw new Error('prompt must not start with "-"');
  const args = [
    '-p', i.prompt,
    '--output-format', 'stream-json', '--verbose',
    '--model', i.model,
    '--max-turns', String(i.maxTurns),
    '--max-budget-usd', String(i.maxBudgetUsd),
    '--setting-sources', 'project',
    '--settings', i.settingsPath,
    '--permission-mode', 'default',
  ];
  if (i.appendSystemPrompt) args.push('--append-system-prompt', i.appendSystemPrompt);
  return args;
}

/**
 * Per-step `--max-budget-usd` (design doc, cost guardrails): the remaining ticket-run budget minus about one
 * call, because the check runs after each API call. Never below one first call (S1 F10: a cap under the first
 * call ends the step before it replies), and rounded down to cents so it never exceeds the remainder.
 */
export function stepBudgetUsd(remainingUsd: number, floorUsd: number = firstCallFloorUsd): number {
  const cents = Math.floor((remainingUsd - floorUsd) * 100 + 1e-9) / 100;
  return Math.max(floorUsd, cents);
}
