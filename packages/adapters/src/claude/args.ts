import { firstCallFloorUsd } from '@factory/schema';

export interface ClaudeArgsInput {
  model: string;
  maxTurns: number;
  maxBudgetUsd: number;
  /** Path of the factory settings file as seen inside the sandbox. */
  settingsPath: string;
  /** Memory snapshot; omitted when there is none. */
  appendSystemPrompt?: string | null;
}

/**
 * Flags for `claude`, unquoted (the runner's exec quotes each word). `-p` carries no prompt word: the prompt
 * arrives on stdin (see `buildClaudeCommand`), so no prompt text can be read as an option.
 */
export function buildClaudeArgs(i: ClaudeArgsInput): string[] {
  if (!Number.isInteger(i.maxTurns) || i.maxTurns <= 0) throw new Error(`maxTurns must be a positive integer: ${i.maxTurns}`);
  if (!Number.isFinite(i.maxBudgetUsd) || i.maxBudgetUsd <= 0) throw new Error(`maxBudgetUsd must be positive: ${i.maxBudgetUsd}`);
  const args = [
    '-p',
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
 * The argv for the runner's `exec`: a constant `sh -c` script that redirects the prompt file to claude's stdin.
 * The prompt file path and the flags are positional parameters, never spliced into the script text.
 */
export function buildClaudeCommand(args: string[], promptFile: string): string[] {
  return ['sh', '-c', 'prompt=$1; shift; exec claude "$@" < "$prompt"', 'sh', promptFile, ...args];
}

/**
 * Per-step `--max-budget-usd` (design doc, cost guardrails): the remaining ticket-run budget minus about one
 * call, because the check runs after each API call. Never below one first call (S1 F10: a cap under the first
 * call ends the step before it replies), and rounded down to cents so it never exceeds the remainder.
 */
// One floor for every model for now; it becomes per-model when a second model is used in a real profile.
export function stepBudgetUsd(remainingUsd: number, floorUsd: number = firstCallFloorUsd): number {
  const cents = Math.floor((remainingUsd - floorUsd) * 100 + 1e-9) / 100;
  return Math.max(floorUsd, cents);
}
