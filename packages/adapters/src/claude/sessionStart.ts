export interface Snapshot {
  snapshot: string | null;
  /** Why there is no snapshot; null when there is one. */
  note: string | null;
}

/**
 * The memory snapshot is `hookSpecificOutput.additionalContext` inside the JSON envelope that coach-stack's
 * `scripts/memory/session-start.mjs` prints (S1 F10 probe 5). Anything else yields no snapshot and a note.
 */
export function unwrapSessionStart(stdout: string): Snapshot {
  if (!stdout.trim()) return { snapshot: null, note: 'session-start output was empty' };
  let j: unknown;
  try {
    j = JSON.parse(stdout);
  } catch {
    return { snapshot: null, note: 'session-start output was not valid JSON' };
  }
  const hso = typeof j === 'object' && j !== null ? (j as { hookSpecificOutput?: unknown }).hookSpecificOutput : undefined;
  const ctx = typeof hso === 'object' && hso !== null ? (hso as { additionalContext?: unknown }).additionalContext : undefined;
  if (typeof ctx !== 'string' || !ctx.trim()) return { snapshot: null, note: 'session-start output had no additionalContext' };
  return { snapshot: ctx, note: null };
}
