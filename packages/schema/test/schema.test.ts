import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  assertRunnable,
  canStartStep,
  firstCallFloorUsd,
  runKeyId,
  skillDenies,
  validateProfile,
  validateTicketJob,
  type Profile,
  type TicketJob,
} from '../src/index.js';

const profile = (over: Record<string, unknown> = {}): Profile =>
  ({
    id: 'web',
    agent: { harness: 'claude-code', model: 'm' },
    image: 'img',
    skills: ['a', 'b'],
    env: {},
    tools: { allow: [], deny: [] },
    network: { egress: [] },
    checks: [],
    limits: { stepTimeoutMinutes: 1, maxTurnsPerStep: 1, ticketRunMaxTokens: 1, ticketRunMaxCostUsd: 1 },
    ...over,
  }) as Profile;

const job = (over: Record<string, unknown> = {}): TicketJob =>
  ({
    source: { kind: 'fixture', dir: 'f' },
    issue: null,
    title: 't',
    profileId: 'web',
    size: 's',
    baseBranch: 'main',
    baseSha: 'abc',
    branch: 'b',
    services: [],
    ...over,
  }) as TicketJob;

const errs = (r: { ok: boolean; errors?: string[] }) => (r.ok ? [] : (r.errors ?? []));

describe('validateProfile', () => {
  it('accepts a valid profile', () => {
    const r = validateProfile(profile());
    expect(r.ok).toBe(true);
  });
  it('accepts null limits (unset) and optional effort', () => {
    const p = profile({ agent: { harness: 'claude-code', model: 'm', effort: 'high' }, limits: { stepTimeoutMinutes: null, maxTurnsPerStep: null, ticketRunMaxTokens: null, ticketRunMaxCostUsd: null } });
    expect(validateProfile(p).ok).toBe(true);
  });
  it('rejects non-objects', () => {
    expect(errs(validateProfile(null))).toEqual(['profile: must be an object']);
  });
  it('names missing fields by path', () => {
    const e = errs(validateProfile({}));
    for (const f of ['id', 'agent', 'image', 'skills', 'env', 'tools', 'network', 'checks', 'limits']) {
      expect(e.some((m) => m.startsWith(`${f}:`))).toBe(true);
    }
  });
  it('rejects a harness other than claude-code', () => {
    expect(errs(validateProfile(profile({ agent: { harness: 'codex', model: 'm' } })))).toContain(
      "agent.harness: must be 'claude-code'",
    );
  });
  it('rejects bad effort and empty model', () => {
    const e = errs(validateProfile(profile({ agent: { harness: 'claude-code', model: '', effort: 'max' } })));
    expect(e.some((m) => m.startsWith('agent.model:'))).toBe(true);
    expect(e.some((m) => m.startsWith('agent.effort:'))).toBe(true);
  });
  it('rejects empty skills', () => {
    expect(errs(validateProfile(profile({ skills: [] })))).toContain('skills: must not be empty');
  });
  it('rejects duplicate skills', () => {
    expect(errs(validateProfile(profile({ skills: ['a', 'b', 'a'] })))).toContain('skills[2]: duplicate skill "a"');
  });
  it('rejects non-positive and non-finite limits', () => {
    const limits = { stepTimeoutMinutes: 0, maxTurnsPerStep: -1, ticketRunMaxTokens: Number.NaN, ticketRunMaxCostUsd: 'x' };
    const e = errs(validateProfile(profile({ limits })));
    for (const k of Object.keys(limits)) expect(e.some((m) => m.startsWith(`limits.${k}:`))).toBe(true);
  });
  it('rejects wrong shapes for env, tools, network, checks', () => {
    const e = errs(
      validateProfile(profile({ env: { A: 1 }, tools: { allow: 'x', deny: [] }, network: {}, checks: [1] })),
    );
    expect(e.some((m) => m.startsWith('env.A:'))).toBe(true);
    expect(e.some((m) => m.startsWith('tools.allow:'))).toBe(true);
    expect(e.some((m) => m.startsWith('network.egress:'))).toBe(true);
    expect(e.some((m) => m.startsWith('checks[0]:'))).toBe(true);
  });
});

describe('config/profiles/web.json', () => {
  it('passes validateProfile', () => {
    const raw = JSON.parse(readFileSync(new URL('../../../config/profiles/web.json', import.meta.url), 'utf8'));
    const r = validateProfile(raw);
    expect(r).toMatchObject({ ok: true });
    expect(() => assertRunnable(raw, job())).not.toThrow();
  });
});

describe('web profile tools', () => {
  const web = JSON.parse(readFileSync(new URL('../../../config/profiles/web.json', import.meta.url), 'utf8')) as Profile;
  it('denies git write commands, push, curl and .env, in bare and argument forms', () => {
    const want = ['Read(./.env)', 'Read(**/.env)', 'Bash(curl *)', 'Bash(git push *)'];
    for (const g of ['commit', 'checkout', 'switch', 'reset', 'rebase']) want.push(`Bash(git ${g})`, `Bash(git ${g} *)`);
    for (const rule of want) expect(web.tools.deny).toContain(rule);
  });
  it('allows no npm run wildcard and no deploy, cdk or ddb scripts', () => {
    for (const rule of web.tools.allow) {
      expect(rule).not.toMatch(/npm run \*/);
      expect(rule).not.toMatch(/deploy|cdk|ddb/);
    }
  });
  it('allows its check command and the web lint script by exact name', () => {
    expect(web.tools.allow).toContain('Bash(npm run -w apps/web test)');
    expect(web.tools.allow).toContain('Bash(npm run -w apps/web lint)');
  });
});

describe('validateTicketJob', () => {
  it('accepts a valid job, with issue number or null', () => {
    expect(validateTicketJob(job()).ok).toBe(true);
    expect(validateTicketJob(job({ issue: 12, size: 'unsized' })).ok).toBe(true);
  });
  it('names bad fields by path', () => {
    const e = errs(
      validateTicketJob(job({ source: { kind: 'github', dir: 1 }, issue: 'x', title: '', size: 'xl', baseSha: '', services: 'no' })),
    );
    for (const f of ['source.kind', 'source.dir', 'issue', 'title', 'size', 'baseSha', 'services']) {
      expect(e.some((m) => m.startsWith(`${f}:`))).toBe(true);
    }
  });
  it('rejects non-objects', () => {
    expect(errs(validateTicketJob(3))).toEqual(['job: must be an object']);
  });
  it('validates service specs', () => {
    const svc = { name: 'db', image: 'pg', port: 5432, healthCheck: { command: 'x', intervalMs: 100, retries: 3 } };
    expect(validateTicketJob(job({ services: [svc] })).ok).toBe(true);
    const e = errs(validateTicketJob(job({ services: [{ ...svc, port: 0, healthCheck: { command: '', intervalMs: -1, retries: 1.5 } }] })));
    for (const f of ['services[0].port', 'services[0].healthCheck.command', 'services[0].healthCheck.intervalMs', 'services[0].healthCheck.retries']) {
      expect(e.some((m) => m.startsWith(`${f}:`))).toBe(true);
    }
  });
});

describe('assertRunnable', () => {
  it('passes a runnable pair', () => {
    expect(() => assertRunnable(profile(), job())).not.toThrow();
  });
  it('lists every null limit', () => {
    const p = profile({ limits: { stepTimeoutMinutes: null, maxTurnsPerStep: 1, ticketRunMaxTokens: null, ticketRunMaxCostUsd: 1 } });
    expect(() => assertRunnable(p, job())).toThrow(/limits\.stepTimeoutMinutes.*limits\.ticketRunMaxTokens/s);
    try {
      assertRunnable(p, job());
    } catch (e) {
      expect(String(e)).not.toContain('maxTurnsPerStep');
    }
  });
  it('refuses services until slice 6', () => {
    const svc = { name: 'db', image: 'pg', port: 1, healthCheck: { command: 'x', intervalMs: 1, retries: 1 } };
    expect(() => assertRunnable(profile(), job({ services: [svc] }))).toThrow(/services not implemented until slice 6/);
  });
  it('refuses a profile id mismatch', () => {
    expect(() => assertRunnable(profile(), job({ profileId: 'other' }))).toThrow(/profileId/);
  });
});

describe('skillDenies', () => {
  it('denies committed skills not in the profile, sorted', () => {
    expect(skillDenies(['zod', 'react', 'tdd'], ['tdd'])).toEqual({ ok: true, value: ['Skill(react)', 'Skill(zod)'] });
  });
  it('returns no denies when all are used', () => {
    expect(skillDenies(['a'], ['a'])).toEqual({ ok: true, value: [] });
  });
  it('errors when a profile skill is not committed', () => {
    const r = skillDenies(['a'], ['a', 'ghost', 'nope']);
    expect(r).toEqual({
      ok: false,
      errors: ['skills: "ghost" is not committed', 'skills: "nope" is not committed'],
    });
  });
});

describe('cost floor', () => {
  it('is 0.25', () => expect(firstCallFloorUsd).toBe(0.25));
  it('canStartStep compares remaining to the floor', () => {
    expect(canStartStep(0.25)).toBe(true);
    expect(canStartStep(0.24)).toBe(false);
    expect(canStartStep(1, 2)).toBe(false);
  });
});

describe('runKeyId', () => {
  it('is stable and joins the parts', () => {
    const k = { workflowId: 'wf', stepId: 'impl', attempt: 2 };
    expect(runKeyId(k)).toBe('wf/impl/2');
    expect(runKeyId({ ...k })).toBe(runKeyId(k));
  });
  it('differs by attempt', () => {
    expect(runKeyId({ workflowId: 'w', stepId: 's', attempt: 1 })).not.toBe(runKeyId({ workflowId: 'w', stepId: 's', attempt: 2 }));
  });
});
