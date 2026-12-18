/**
 * @factory/schema: types and hand-written validators.
 * JSON Schema generation is deferred to Phase 2; these validators are the contract until then.
 * Cost fields are named `costUsdApiEquivalent` (API-equivalent dollars, not billed spend).
 */

export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };

export interface Limits {
  stepTimeoutMinutes: number | null;
  maxTurnsPerStep: number | null;
  ticketRunMaxTokens: number | null;
  ticketRunMaxCostUsd: number | null;
}

export interface AgentBinding {
  harness: 'claude-code';
  model: string;
  effort?: 'low' | 'medium' | 'high';
}

export interface Profile {
  id: string;
  /** Design doc fields, optional here: slice 1 selects by explicit label only. */
  selectWhen?: { paths?: string[]; labels?: string[] };
  agent: AgentBinding;
  image: string;
  skills: string[];
  env: Record<string, string>;
  tools: { allow: string[]; deny: string[] };
  network: { egress: string[] };
  checks: string[];
  review?: { rubrics: string[] };
  limits: Limits;
}

export interface ServiceSpec {
  name: string;
  image: string;
  port: number;
  healthCheck: { command: string; intervalMs: number; retries: number };
}

export interface TicketJob {
  source: { kind: 'fixture'; dir: string };
  issue: number | null;
  title: string;
  profileId: string;
  size: 's' | 'm' | 'l' | 'unsized';
  baseBranch: string;
  baseSha: string;
  branch: string;
  services: ServiceSpec[];
}

export interface RunKey {
  workflowId: string;
  stepId: string;
  attempt: number;
}

export function runKeyId(k: RunKey): string {
  return `${k.workflowId}/${k.stepId}/${k.attempt}`;
}

/** API-equivalent cost of the first call on Opus (S1 F10). */
export const firstCallFloorUsd = 0.25;

/** True when enough budget remains to afford one more first call. */
export function canStartStep(remainingUsd: number, floorUsd: number = firstCallFloorUsd): boolean {
  return remainingUsd >= floorUsd;
}

const limitKeys = ['stepTimeoutMinutes', 'maxTurnsPerStep', 'ticketRunMaxTokens', 'ticketRunMaxCostUsd'] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isPosNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function strArray(v: unknown, path: string, errors: string[]): void {
  if (!Array.isArray(v)) {
    errors.push(`${path}: must be an array of strings`);
    return;
  }
  v.forEach((x, i) => {
    if (typeof x !== 'string') errors.push(`${path}[${i}]: must be a string`);
  });
}

function done<T>(errors: string[], value: unknown): Result<T> {
  return errors.length ? { ok: false, errors } : { ok: true, value: value as T };
}

export function validateProfile(input: unknown): Result<Profile> {
  if (!isObj(input)) return { ok: false, errors: ['profile: must be an object'] };
  const e: string[] = [];
  if (!isStr(input.id)) e.push('id: required non-empty string');

  const a = input.agent;
  if (!isObj(a)) e.push('agent: required object');
  else {
    if (a.harness !== 'claude-code') e.push("agent.harness: must be 'claude-code'");
    if (!isStr(a.model)) e.push('agent.model: required non-empty string');
    if (a.effort !== undefined && !['low', 'medium', 'high'].includes(a.effort as string))
      e.push("agent.effort: must be 'low', 'medium' or 'high'");
  }

  if (!isStr(input.image)) e.push('image: required non-empty string');

  if (!Array.isArray(input.skills)) e.push('skills: required array of strings');
  else {
    if (input.skills.length === 0) e.push('skills: must not be empty');
    const seen = new Set<string>();
    input.skills.forEach((s, i) => {
      if (!isStr(s)) e.push(`skills[${i}]: must be a non-empty string`);
      else if (seen.has(s)) e.push(`skills[${i}]: duplicate skill "${s}"`);
      else seen.add(s);
    });
  }

  if (!isObj(input.env)) e.push('env: required object');
  else
    for (const [k, v] of Object.entries(input.env))
      if (typeof v !== 'string') e.push(`env.${k}: must be a string`);

  if (!isObj(input.tools)) e.push('tools: required object');
  else {
    strArray(input.tools.allow, 'tools.allow', e);
    strArray(input.tools.deny, 'tools.deny', e);
  }

  if (!isObj(input.network)) e.push('network: required object');
  else strArray(input.network.egress, 'network.egress', e);

  if (input.checks === undefined) e.push('checks: required array of strings');
  else strArray(input.checks, 'checks', e);

  if (!isObj(input.limits)) e.push('limits: required object');
  else
    for (const k of limitKeys) {
      const v = input.limits[k];
      if (v !== null && !isPosNum(v)) e.push(`limits.${k}: must be a positive number or null`);
    }

  return done<Profile>(e, input);
}

function validateService(s: unknown, p: string, e: string[]): void {
  if (!isObj(s)) {
    e.push(`${p}: must be an object`);
    return;
  }
  if (!isStr(s.name)) e.push(`${p}.name: required non-empty string`);
  if (!isStr(s.image)) e.push(`${p}.image: required non-empty string`);
  if (!isPosNum(s.port) || !Number.isInteger(s.port)) e.push(`${p}.port: must be a positive integer`);
  const h = s.healthCheck;
  if (!isObj(h)) e.push(`${p}.healthCheck: required object`);
  else {
    if (!isStr(h.command)) e.push(`${p}.healthCheck.command: required non-empty string`);
    if (!isPosNum(h.intervalMs)) e.push(`${p}.healthCheck.intervalMs: must be a positive number`);
    if (!isPosNum(h.retries) || !Number.isInteger(h.retries)) e.push(`${p}.healthCheck.retries: must be a positive integer`);
  }
}

export function validateTicketJob(input: unknown): Result<TicketJob> {
  if (!isObj(input)) return { ok: false, errors: ['job: must be an object'] };
  const e: string[] = [];
  const s = input.source;
  if (!isObj(s)) e.push('source: required object');
  else {
    if (s.kind !== 'fixture') e.push("source.kind: must be 'fixture'");
    if (!isStr(s.dir)) e.push('source.dir: required non-empty string');
  }
  if (input.issue !== null && !(typeof input.issue === 'number' && Number.isInteger(input.issue) && input.issue > 0))
    e.push('issue: must be a positive integer or null');
  for (const f of ['title', 'profileId', 'baseBranch', 'baseSha', 'branch'] as const)
    if (!isStr(input[f])) e.push(`${f}: required non-empty string`);
  if (!['s', 'm', 'l', 'unsized'].includes(input.size as string))
    e.push("size: must be 's', 'm', 'l' or 'unsized'");
  if (!Array.isArray(input.services)) e.push('services: required array');
  else input.services.forEach((x, i) => validateService(x, `services[${i}]`, e));
  return done<TicketJob>(e, input);
}

/** Slice 1 gate: throws, listing every reason the pair cannot run. */
export function assertRunnable(profile: Profile, job: TicketJob): void {
  const problems: string[] = [];
  for (const k of limitKeys)
    if (profile.limits[k] === null) problems.push(`limits.${k}: is null; set a real limit before running`);
  if (job.services.length > 0) problems.push('services: services not implemented until slice 6');
  if (job.profileId !== profile.id)
    problems.push(`profileId: job names "${job.profileId}" but profile is "${profile.id}"`);
  if (problems.length) throw new Error(`not runnable: ${problems.join('; ')}`);
}

/** S1 F11: deny every committed skill the profile does not list. Pure; the adapter applies it. */
export function skillDenies(committedSkills: string[], profileSkills: string[]): Result<string[]> {
  const committed = new Set(committedSkills);
  const missing = [...new Set(profileSkills)].filter((s) => !committed.has(s)).sort();
  if (missing.length) return { ok: false, errors: missing.map((s) => `skills: "${s}" is not committed`) };
  const used = new Set(profileSkills);
  const denies = [...committed].filter((s) => !used.has(s)).sort().map((s) => `Skill(${s})`);
  return { ok: true, value: denies };
}
