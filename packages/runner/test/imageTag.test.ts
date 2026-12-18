import { describe, expect, it } from 'vitest';
import { imageTag } from '../src/imageTag.js';

const base = {
  repoName: 'coach-stack',
  imageRev: '3',
  lockfileSha256: 'a'.repeat(64),
  dockerfileSha256: 'b'.repeat(64),
};

describe('imageTag', () => {
  it('formats repo, rev and 12-char hashes', () => {
    expect(imageTag(base)).toBe('factory/coach-stack-node20:3-aaaaaaaaaaaa-bbbbbbbbbbbb');
  });
  it('changes when the lockfile hash changes', () => {
    expect(imageTag({ ...base, lockfileSha256: 'c'.repeat(64) })).not.toBe(imageTag(base));
  });
  it('changes when the Dockerfile hash changes', () => {
    expect(imageTag({ ...base, dockerfileSha256: 'd'.repeat(64) })).not.toBe(imageTag(base));
  });
  it('rejects malformed input', () => {
    expect(() => imageTag({ ...base, repoName: 'Bad Name' })).toThrow();
    expect(() => imageTag({ ...base, lockfileSha256: 'xyz' })).toThrow();
  });
});
