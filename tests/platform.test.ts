import { execSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { getPlatform, listProjects, lobehubPlatform, setPlatform, signInUrl } from '../src/platform/index.ts';

describe('platform seam', () => {
  afterEach(() => setPlatform(lobehubPlatform));

  it('serves the editor from whichever platform is set', async () => {
    setPlatform({
      ...lobehubPlatform,
      account: { ...lobehubPlatform.account, signInUrl: () => 'https://example.test/in' },
      projects: { ...lobehubPlatform.projects, listProjects: async () => [] },
    });
    expect(signInUrl('https://x.test')).toBe('https://example.test/in');
    expect(await listProjects()).toEqual([]);
    expect(getPlatform().account.signInUrl('')).toBe('https://example.test/in');
  });

  it('keeps the editor UI off the LobeHub implementation modules', () => {
    const hits = execSync(
      `git grep -n -E "lib/(lobehub|projects|gallery|workshop)\\.ts" -- src/ui || true`,
      { encoding: 'utf8' },
    ).trim();
    expect(hits).toBe('');
  });
});
