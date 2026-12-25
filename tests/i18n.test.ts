import { describe, expect, it } from 'vitest';

import { detectLang, getLang, messageKeys, normalizeLang, partLabel, setLang, subscribeLang, t } from '../src/ui/i18n.ts';

const CJK = /[\u4e00-\u9fff]/;
const PLACEHOLDER = /\{[a-zA-Z0-9_]+\}/g;

describe('i18n dictionaries', () => {
  it('provides an English translation without CJK leakage for every Chinese key', () => {
    const keys = messageKeys();
    expect(keys.length).toBeGreaterThan(500);
    setLang('zh');
    const zhMap = new Map(keys.map((k) => [k, t(k)]));
    setLang('en');
    for (const k of keys) {
      const enVal = t(k);
      expect(enVal.length, `en empty key ${k}`).toBeGreaterThan(0);
      if (k !== 'tris') expect(enVal, `en missing key ${k}`).not.toBe(k);
      expect(CJK.test(enVal), `en key ${k} unexpectedly contains CJK: ${enVal}`).toBe(false);
      const zhPh = [...(zhMap.get(k)?.match(PLACEHOLDER) ?? [])].sort();
      const enPh = [...(enVal.match(PLACEHOLDER) ?? [])].sort();
      expect(enPh, `placeholder mismatch on ${k}`).toEqual(zhPh);
    }
  });

  it('localizes both legacy and split layer part labels', () => {
    setLang('en');
    expect(partLabel('back_hair')).toBe('Back hair');
    expect(partLabel('arm_l')).toBe('Left arm');
    expect(partLabel('brow_l')).toBe('Left brow');
    setLang('zh');
    expect(partLabel('back_hair')).toBe('后发');
    expect(partLabel('arm_l')).toBe('左臂');
    expect(partLabel('brow_l')).toBe('左眉');
  });
});

describe('language detection and subscription', () => {
  it('normalizes language tags', () => {
    expect(normalizeLang('zh-CN')).toBe('zh');
    expect(normalizeLang('zh_TW')).toBe('zh');
    expect(normalizeLang('en-US')).toBe('en');
    expect(normalizeLang('fr-FR')).toBeNull();
  });

  it('detects language with priority URL > stored > browser', () => {
    expect(detectLang({ languages: ['zh-CN'], search: '?lang=en', stored: 'zh' })).toBe('en');
    expect(detectLang({ languages: ['en-US'], search: '?lang=zh-CN', stored: 'en' })).toBe('zh');
    expect(detectLang({ languages: ['en-US'], search: '', stored: 'zh' })).toBe('zh');
    expect(detectLang({ languages: ['zh-CN'], search: '', stored: 'en' })).toBe('en');
    expect(detectLang({ languages: ['zh-CN', 'en-US'], search: '', stored: null })).toBe('zh');
    expect(detectLang({ languages: ['en-US', 'zh-CN'], search: '', stored: null })).toBe('en');
    expect(detectLang({ languages: ['fr-FR', 'de-DE'], search: '', stored: null })).toBe('en');
    expect(detectLang({ languages: [], search: '', stored: null })).toBe('en');
  });

  it('notifies subscribers when language changes', () => {
    setLang('en');
    const seen: string[] = [];
    const unsub = subscribeLang(() => seen.push(getLang()));
    setLang('zh');
    setLang('zh');
    setLang('en');
    unsub();
    setLang('zh');
    expect(seen).toEqual(['zh', 'en']);
  });
});
