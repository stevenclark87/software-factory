import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseArgs } from '../src/args.js';
import { factoryHome, guardRepoPath } from '../src/guard.js';

describe('parseArgs', () => {
  it('defaults ref to factory-pilot', () => {
    expect(parseArgs(['image', 'build', '--repo', '/x'])).toEqual({
      command: 'image build', repo: '/x', ref: 'factory-pilot', rebuild: false,
    });
  });
  it('parses ref and rebuild', () => {
    expect(parseArgs(['image', 'build', '--repo', '/x', '--ref', 'abc', '--rebuild'])).toMatchObject({
      ref: 'abc', rebuild: true,
    });
  });
  it('rejects missing repo, missing values, unknown args and commands', () => {
    expect(() => parseArgs(['image', 'build'])).toThrow(/--repo is required/);
    expect(() => parseArgs(['image', 'build', '--repo'])).toThrow(/needs a value/);
    expect(() => parseArgs(['image', 'build', '--repo', '/x', '--bogus'])).toThrow(/unknown argument/);
    expect(() => parseArgs(['run'])).toThrow(/unknown command/);
  });
});

describe('guardRepoPath', () => {
  let home: string;
  let outside: string;
  beforeAll(() => {
    home = realpathSync(mkdtempSync(path.join(tmpdir(), 'factory-home-')));
    outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'factory-outside-')));
    mkdirSync(path.join(home, 'repos', 'coach-stack'), { recursive: true });
    symlinkSync(outside, path.join(home, 'repos', 'sneaky'));
  });
  afterAll(() => {
    rmSync(home, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  });

  it('accepts a clone under repos/', () => {
    const p = path.join(home, 'repos', 'coach-stack');
    expect(guardRepoPath(p, home)).toBe(p);
  });
  it('refuses a path outside and names the allowed directory', () => {
    expect(() => guardRepoPath(outside, home)).toThrow(path.join(home, 'repos'));
  });
  it('refuses a .. escape', () => {
    expect(() => guardRepoPath(path.join(home, 'repos', 'coach-stack', '..', '..'), home)).toThrow(/refusing/);
    expect(() => guardRepoPath(path.join(home, 'repos', '..', 'repos', '..'), home)).toThrow(/refusing/);
  });
  it('refuses a symlink that escapes', () => {
    expect(() => guardRepoPath(path.join(home, 'repos', 'sneaky'), home)).toThrow(/refusing/);
  });
  it('refuses repos/ itself', () => {
    expect(() => guardRepoPath(path.join(home, 'repos'), home)).toThrow(/refusing/);
  });
});

describe('factoryHome', () => {
  let dir: string;
  let file: string;
  beforeAll(() => {
    dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'factory-fh-')));
    file = path.join(dir, 'afile');
    writeFileSync(file, 'x');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('refuses when FACTORY_HOME is unset', () => {
    expect(() => factoryHome({})).toThrow(/^FACTORY_HOME is not set\. Set it to the factory state directory/);
  });
  it('refuses when FACTORY_HOME is empty', () => {
    expect(() => factoryHome({ FACTORY_HOME: '' })).toThrow(/FACTORY_HOME is not set/);
  });
  it('refuses a nonexistent path and names it', () => {
    const p = path.join(dir, 'nope');
    expect(() => factoryHome({ FACTORY_HOME: p })).toThrow(`FACTORY_HOME ${p} does not exist or is not a directory.`);
  });
  it('refuses a file and names it', () => {
    expect(() => factoryHome({ FACTORY_HOME: file })).toThrow(`FACTORY_HOME ${file} does not exist or is not a directory.`);
  });
  it('returns the realpath of a valid directory', () => {
    const link = path.join(dir, 'link');
    symlinkSync(dir, link);
    expect(factoryHome({ FACTORY_HOME: link })).toBe(dir);
  });
});
