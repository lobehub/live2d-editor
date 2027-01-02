import { describe, expect, it } from 'vitest';

import {
  appendCharacterTrait,
  buildPolishMessages,
  CHARACTER_ART_STYLES,
  CHARACTER_FRAMINGS,
  hasCjkText,
} from '../src/lib/characterPrompt.ts';
import { buildImageGenerateParams } from '../src/lib/imageModels.ts';
import { buildPrototypePrompt, descriptionFromPrompt } from '../src/platform/contract.ts';
import { PRESET_GENDER_FILTERS, VISUAL_CHARACTER_PRESETS } from '../src/ui/components/workbench/characterPresets.ts';
import { t } from '../src/ui/i18n.ts';

describe('structured character prompt builder & AI polish', () => {
  it('preserves full backwards compatibility for default calls and descriptionFromPrompt', () => {
    const plain = buildPrototypePrompt('  black twin tails, pink blouse  ');
    expect(plain).toContain('full body');
    expect(plain).toContain('cel-shaded');
    expect(plain).toContain('neutral A-pose');
    expect(descriptionFromPrompt(plain)).toBe('black twin tails, pink blouse');

    const withRef = buildPrototypePrompt('a witch', 'style');
    expect(withRef).toContain('style reference only');
    expect(descriptionFromPrompt(withRef)).toBe('a witch');
  });

  it('supports half-body, chibi, 5 art styles, rigFriendly toggle, and multi-reference roles', () => {
    const halfImpasto = buildPrototypePrompt('silver-haired knight', {
      artStyle: 'semi_impasto',
      framing: 'half',
      references: ['character', 'style'],
      rigFriendly: true,
    });
    expect(halfImpasto).toContain('upper body portrait');
    expect(halfImpasto).toContain('semi-impasto');
    expect(halfImpasto).toContain('neutral A-pose');
    expect(halfImpasto).toContain('Attached picture #1 is the character reference');
    expect(halfImpasto).toContain('Attached picture #2 is a style reference only');

    const freeChibi = buildPrototypePrompt('catgirl mage', {
      artStyle: 'watercolor',
      framing: 'chibi',
      rigFriendly: false,
    });
    expect(freeChibi).toContain('chibi');
    expect(freeChibi).toContain('watercolour');
    expect(freeChibi).not.toContain('neutral A-pose');
    const guofeng = buildPrototypePrompt('jade hairpin lady', { artStyle: 'guofeng', framing: 'full' });
    expect(guofeng).toContain('guofeng');
    const cyber = buildPrototypePrompt('techwear hacker', { artStyle: 'cyber', framing: 'full' });
    expect(cyber).toContain('cyber-anime');
    expect(CHARACTER_FRAMINGS).toEqual(['full', 'half', 'chibi']);
    expect(CHARACTER_ART_STYLES).toHaveLength(7);
  });

  it('appends character traits cleanly without duplicating', () => {
    expect(appendCharacterTrait('', '兽耳', '，')).toBe('兽耳');
    expect(appendCharacterTrait('银白长发', '兽耳', '，')).toBe('银白长发，兽耳');
    expect(appendCharacterTrait('银白长发，兽耳', '兽耳', '，')).toBe('银白长发，兽耳');
    expect(appendCharacterTrait('Silver hair,', 'glasses', ', ')).toBe('Silver hair,glasses');
  });

  it('builds structured polish messages and supports multi-URL reference mapping', () => {
    const msgs = buildPolishMessages({
      artStyle: 'korean_soft',
      description: '白发红瞳哥特少女',
      framing: 'half',
      hasCharacterRef: true,
    });
    expect(msgs).toHaveLength(2);
    expect(msgs[1].content).toContain('白发红瞳哥特少女');
    expect(msgs[1].content).toContain('character reference');

    const danbooruMsgs = buildPolishMessages({
      artStyle: 'semi_impasto',
      description: '粉发红瞳哥特洛丽塔少女',
      format: 'danbooru',
      framing: 'half',
    });
    expect(danbooruMsgs[0].content).toContain('Danbooru');
    expect(hasCjkText('粉发红瞳哥特洛丽塔少女')).toBe(true);
    expect(hasCjkText('1girl, solo, pink hair, red eyes')).toBe(false);

    const schema = { aspectRatio: { enum: ['3:4', '1:1'] }, imageUrls: { maxCount: 2 }, prompt: { default: '' } };
    expect(buildImageGenerateParams(schema, { aspectRatio: '3:4' }, ['https://a.test/1.png', 'https://a.test/2.png', 'https://a.test/3.png'])).toEqual({
      aspectRatio: '3:4',
      imageUrls: ['https://a.test/1.png', 'https://a.test/2.png'],
    });
  });

  it('provides 20 commercial character presets (8 AI companions + 12 core styles) covering all 7 styles, genders, and Danbooru prompts', () => {
    expect(VISUAL_CHARACTER_PRESETS).toHaveLength(20);
    expect(VISUAL_CHARACTER_PRESETS.filter((p) => p.collection === 'ai_models')).toHaveLength(8);
    expect(PRESET_GENDER_FILTERS.map((f) => f.id)).toEqual(['all', 'ai_models', 'girl', 'boy', 'chibi']);
    const ids = new Set<string>();
    const genders = new Set<string>();
    const styles = new Set<string>();
    for (const preset of VISUAL_CHARACTER_PRESETS) {
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);
      genders.add(preset.gender);
      styles.add(preset.artStyle);
      expect(preset.cover).toBeTruthy();
      expect(preset.danbooruPrompt.length).toBeGreaterThan(30);
      expect(hasCjkText(preset.danbooruPrompt)).toBe(false);
      expect(CHARACTER_ART_STYLES.some((s) => s.id === preset.artStyle)).toBe(true);
      expect(CHARACTER_FRAMINGS).toContain(preset.framing);
      expect(t(preset.nameKey)).not.toBe(preset.nameKey);
      expect(t(preset.promptKey)).not.toBe(preset.promptKey);
      expect(t(preset.tagsKey)).not.toBe(preset.tagsKey);
    }
    expect(genders).toEqual(new Set(['girl', 'boy', 'chibi']));
    expect(styles).toEqual(new Set(CHARACTER_ART_STYLES.map((s) => s.id)));
  });
});
