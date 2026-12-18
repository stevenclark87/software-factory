import { createHash } from 'node:crypto';
import { runKeyId, type RunKey } from '@factory/schema';

const MAX = 63;

/**
 * Docker-safe name stem for a run key: `factory-<slug>-<hash8>`, slug limited so that the longest suffix
 * (`-proxy`, `-sbx`) still fits in 63 characters. The hash keeps distinct keys distinct after sanitizing
 * and truncation.
 */
function stem(key: RunKey, suffixLen: number): string {
  const id = runKeyId(key);
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 8);
  const slug = id
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '');
  const room = MAX - 'factory-'.length - 1 - hash.length - suffixLen;
  const cut = slug.slice(0, room).replace(/[-.]+$/, '');
  return `factory-${cut ? `${cut}-` : ''}${hash}`;
}

const SUFFIX_ROOM = 6; // '-proxy' is the longest suffix

export const networkName = (key: RunKey): string => `${stem(key, SUFFIX_ROOM)}-net`;
export const proxyName = (key: RunKey): string => `${stem(key, SUFFIX_ROOM)}-proxy`;
