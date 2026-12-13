import { execSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { getPlatform, listProjects, setPlatform, signInUrl } from '../src/platform/index.ts';
import { createLocalPlatform } from '../src/platform/local.ts';

const base = createLocalPlatform();

describe('platform seam', () => {
  afterEach(() => setPlatform(base));

  it('serves the editor from whichever platform is set', async () => {
    setPlatform({
      ...base,
      account: { ...base.account, signInUrl: () => 'https://example.test/in' },
      projects: { ...base.projects, listProjects: async () => [] },
    });
    expect(signInUrl('https://x.test')).toBe('https://example.test/in');
    expect(await listProjects()).toEqual([]);
    expect(getPlatform().account.signInUrl('')).toBe('https://example.test/in');
  });

  it('keeps the editor free of any LobeHub implementation or server code', () => {
    const hits = execSync(`git grep -n -E "/api/(projects|gallery|session|workshop|image|upload)|trpc\\(|@vercel/blob|@neondatabase" -- src || true`, { encoding: 'utf8' }).trim();
    expect(hits).toBe('');
  });
});
