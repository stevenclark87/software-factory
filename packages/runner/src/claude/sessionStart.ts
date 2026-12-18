export interface Snapshot {
  snapshot: string | null;
  /** Why there is no snapshot, or a warning; null when all is well. */
  note: string | null;
}

export function unwrapSessionStart(_stdout: string): Snapshot {
  throw new Error('not implemented');
}
