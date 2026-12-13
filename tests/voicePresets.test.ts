import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { PRESET_VOICE_LINES } from '../src/core/presetLines.ts';
import { VOICE_PRESETS } from '../src/core/voicePresets.ts';

describe('bundled generic voices', () => {
  for (const id of ['female', 'male'] as const) {
    const man = JSON.parse(readFileSync(`public/voices/generic-${id}/manifest.json`, 'utf8')) as { lines: Record<string, string>; voiceId: string };
    it(`${id}: every file is there and the voice matches its preset`, () => {
      expect(man.voiceId).toBe(VOICE_PRESETS[id].voice);
      for (const f of Object.values(man.lines)) expect(existsSync(`public/voices/generic-${id}/${f}`)).toBe(true);
    });
    it(`${id}: records every preset everyday line`, () => {
      const have = new Set(Object.keys(man.lines).map((l) => l.trim()));
      expect(PRESET_VOICE_LINES.filter((l) => !have.has(l))).toEqual([]);
    });
  }
});
