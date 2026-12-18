import path from 'node:path';
import type { SandboxMount } from './executionRunner.js';

/** What the provider receives: every mount is read-only, whatever the caller passed. */
export interface ReadOnlyMount {
  hostPath: string;
  sandboxPath: string;
  readonly: true;
}

export function toReadOnlyMounts(mounts: readonly SandboxMount[]): ReadOnlyMount[] {
  return mounts.map((m) => {
    if (!path.isAbsolute(m.hostPath)) throw new Error(`mount hostPath must be absolute: ${m.hostPath}`);
    if (!path.posix.isAbsolute(m.sandboxPath)) throw new Error(`mount sandboxPath must be absolute: ${m.sandboxPath}`);
    return { hostPath: m.hostPath, sandboxPath: m.sandboxPath, readonly: true };
  });
}
