import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildImage } from '../src/buildImage.js';

// Opt-in: needs Docker, network, and FACTORY_HOME set explicitly; the clone is $FACTORY_HOME/repos/coach-stack.
describe.skipIf(!process.env.FACTORY_DOCKER_TESTS)('buildImage (docker)', () => {
  it('builds and checks the image at origin/factory-pilot', async () => {
    const home = process.env.FACTORY_HOME;
    if (!home) throw new Error('set FACTORY_HOME to the factory state directory');
    const clone = path.join(home, 'repos', 'coach-stack');
    const r = await buildImage({ clone, ref: 'origin/factory-pilot' });
    console.log(JSON.stringify(r, null, 2));
    expect(r.tag).toMatch(/^factory\/coach-stack-node20:3-[0-9a-f]{12}-[0-9a-f]{12}$/);
    expect(r.imageId).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(r.checks.claude).toContain('2.1.311');
    expect(r.checks.cdk).toContain('2.1111.0');
    expect(r.checks.uid).toBe('1000');
  }, 1_800_000);
});
