import { describe, expect, it } from 'vitest';
import { networkName, proxyName } from '../src/names.js';

const key = { workflowId: 'ticket/42 Add: feature!', stepId: 'implement', attempt: 1 };

describe('run-scoped names', () => {
  it('are docker-safe and at most 63 characters', () => {
    for (const n of [networkName(key), proxyName(key)]) {
      expect(n).toMatch(/^[a-z0-9][a-z0-9_.-]*$/);
      expect(n.length).toBeLessThanOrEqual(63);
    }
  });
  it('stay within 63 for very long keys and remain distinct', () => {
    const a = { workflowId: 'w'.repeat(200) + 'A', stepId: 's', attempt: 1 };
    const b = { workflowId: 'w'.repeat(200) + 'B', stepId: 's', attempt: 1 };
    expect(proxyName(a).length).toBeLessThanOrEqual(63);
    expect(networkName(a)).not.toBe(networkName(b));
  });
  it('are deterministic, differ by attempt, and differ between network and proxy', () => {
    expect(networkName(key)).toBe(networkName({ ...key }));
    expect(networkName(key)).not.toBe(networkName({ ...key, attempt: 2 }));
    expect(networkName(key)).not.toBe(proxyName(key));
  });
  it('sanitizes keys that collide after slugging', () => {
    expect(networkName({ ...key, workflowId: 'a/b' })).not.toBe(networkName({ ...key, workflowId: 'a-b' }));
  });
});
