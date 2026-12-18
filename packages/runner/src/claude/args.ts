export interface ClaudeArgsInput {
  prompt: string;
  model: string;
  maxTurns: number;
  maxBudgetUsd: number;
  settingsPath: string;
  appendSystemPrompt?: string | null;
}

export function buildClaudeArgs(_i: ClaudeArgsInput): string[] {
  throw new Error('not implemented');
}

export function stepBudgetUsd(_remainingUsd: number, _floorUsd?: number): number {
  throw new Error('not implemented');
}
