import { describe, expect, it } from 'vitest';
import { toReadOnlyMounts } from '../src/mounts.js';

describe('toReadOnlyMounts', () => {
  it('marks any number of mounts read-only', () => {
    const out = toReadOnlyMounts([
      { hostPath: '/a', sandboxPath: '/mnt/a' },
      { hostPath: '/b', sandboxPath: '/mnt/b' },
      { hostPath: '/c', sandboxPath: '/mnt/c' },
    ]);
    expect(out).toHaveLength(3);
    expect(out.every((m) => m.readonly === true)).toBe(true);
  });
  it('ignores a caller-supplied readonly:false', () => {
    const out = toReadOnlyMounts([{ hostPath: '/a', sandboxPath: '/mnt/a', readonly: false } as never]);
    expect(out[0]?.readonly).toBe(true);
  });
  it('rejects relative paths and returns an empty list for none', () => {
    expect(() => toReadOnlyMounts([{ hostPath: 'a', sandboxPath: '/x' }])).toThrow();
    expect(() => toReadOnlyMounts([{ hostPath: '/a', sandboxPath: 'x' }])).toThrow();
    expect(toReadOnlyMounts([])).toEqual([]);
  });
});
