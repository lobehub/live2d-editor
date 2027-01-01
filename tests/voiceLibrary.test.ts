import { describe, expect, it } from 'vitest';

import { encodeMonoWav } from '../src/lib/voiceCloneAudio.ts';
import { createLocalPlatform } from '../src/platform/local.ts';
import { memoryDb } from '../src/platform/localDb.ts';

describe('Personal Voice Library (local platform)', () => {
  it('saves, lists, renames, auditions, and deletes cloned voices', async () => {
    const platform = createLocalPlatform({ db: memoryDb() });
    expect(platform.voices).toBeDefined();
    const voices = platform.voices!;

    const wav = encodeMonoWav(new Float32Array([0, 0.25, -0.25, 0.5]), 24_000);
    const wavCopy = new Uint8Array(wav.byteLength);
    wavCopy.set(wav);
    const saved = await voices.saveVoice({
      model: 'speech-2.8-turbo',
      name: '学妹原声',
      provider: 'lobehub',
      sampleAudio: new Blob([wavCopy], { type: 'audio/wav' }),
      sampleSec: 18.5,
      sourceVendor: 'minimax',
      voiceId: 'lobe0_abcdef1234567890',
    });

    expect(saved.id).toMatch(/^voc_/);
    expect(saved.name).toBe('学妹原声');
    expect(saved.sourceVendor).toBe('minimax');
    expect(saved.sampleHash).toMatch(/^[a-f0-9]{64}$/);
    expect(saved.sampleBytes).toBe(wav.byteLength);
    expect(saved.sampleSec).toBe(18.5);
    expect(saved.visibility).toBe('private');

    const listed = await voices.listVoices();
    expect(listed).toHaveLength(1);
    expect(listed[0].voiceId).toBe('lobe0_abcdef1234567890');
    expect(voices.voiceSampleUrl(saved.id)).toBeTruthy();

    const renamed = await voices.renameVoice(saved.id, '元气学妹');
    expect(renamed.name).toBe('元气学妹');
    expect((await voices.listVoices())[0].name).toBe('元气学妹');

    const updated = await voices.updateVoice!(saved.id, {
      description: '校园风日常对话',
      name: '软萌元气学妹',
      tags: ['少女', '元气'],
    });
    expect(updated.name).toBe('软萌元气学妹');
    expect(updated.description).toBe('校园风日常对话');
    expect(updated.tags).toEqual(['少女', '元气']);

    await voices.deleteVoice(saved.id);
    expect(await voices.listVoices()).toEqual([]);
  });
});
