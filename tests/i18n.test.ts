import { describe, expect, it } from 'vitest';

import { detectLang, getLang, hasMessage, localeOf, messageKeys, normalizeLang, partLabel, setLang, subscribeLang, t } from '../src/ui/i18n.ts';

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
      expect(hasMessage('en', k), `en missing key ${k}`).toBe(true);
      const enVal = t(k);
      expect(enVal.length, `en empty key ${k}`).toBeGreaterThan(0);
      expect(CJK.test(enVal), `en key ${k} unexpectedly contains CJK: ${enVal}`).toBe(false);
      const zhPh = [...(zhMap.get(k)?.match(PLACEHOLDER) ?? [])].sort();
      const enPh = [...(enVal.match(PLACEHOLDER) ?? [])].sort();
      expect(enPh, `placeholder mismatch on ${k}`).toEqual(zhPh);
    }
  });

  it('provides a Japanese translation with placeholder parity for every Chinese key', () => {
    const keys = messageKeys();
    setLang('zh');
    const zhMap = new Map(keys.map((k) => [k, t(k)]));
    setLang('ja');
    for (const k of keys) {
      expect(hasMessage('ja', k), `ja missing key ${k}`).toBe(true);
      const jaVal = t(k);
      expect(jaVal.length, `ja empty key ${k}`).toBeGreaterThan(0);
      const zhPh = [...(zhMap.get(k)?.match(PLACEHOLDER) ?? [])].sort();
      const jaPh = [...(jaVal.match(PLACEHOLDER) ?? [])].sort();
      expect(jaPh, `ja placeholder mismatch on ${k}`).toEqual(zhPh);
    }
  });

  it('localizes both legacy and split layer part labels in zh, en, and ja', () => {
    setLang('en');
    expect(partLabel('back_hair')).toBe('Back hair');
    expect(partLabel('arm_l')).toBe('Left arm');
    expect(partLabel('brow_l')).toBe('Left brow');
    setLang('zh');
    expect(partLabel('back_hair')).toBe('后发');
    expect(partLabel('arm_l')).toBe('左臂');
    expect(partLabel('brow_l')).toBe('左眉');
    setLang('ja');
    expect(partLabel('back_hair')).toBe('後ろ髪');
    expect(partLabel('arm_l')).toBe('左腕');
    expect(partLabel('brow_l')).toBe('左眉');
  });

  it('distinguishes AI image count from final output layer count across Nano Banana tiers', () => {
    for (const [lang, expected] of [
      ['zh', 'AI 生成 43 张 · 成品约 95–110 层'],
      ['ja', 'AI 生成 43 枚 · 完成 約 95–110 層'],
      ['en', '43 AI images · ~95–110 layers'],
    ] as const) {
      setLang(lang);
      expect(t('wiz.nbTier.ultra_plus.count').replaceAll('{n}', '43')).toBe(expected);
      for (const tier of ['standard', 'fine', 'ultra', 'ultra_plus'] as const) {
        const rendered = t(`wiz.nbTier.${tier}.count`).replaceAll('{n}', '9');
        expect(rendered).not.toContain('{n}');
      }
    }
  });
});

describe('language detection and subscription', () => {
  it('normalizes language tags and maps locales', () => {
    expect(normalizeLang('zh-CN')).toBe('zh');
    expect(normalizeLang('zh_TW')).toBe('zh');
    expect(normalizeLang('en-US')).toBe('en');
    expect(normalizeLang('ja-JP')).toBe('ja');
    expect(normalizeLang('ja')).toBe('ja');
    expect(normalizeLang('fr-FR')).toBeNull();
    expect(localeOf('zh')).toBe('zh-CN');
    expect(localeOf('ja')).toBe('ja-JP');
    expect(localeOf('en')).toBe('en-US');
  });

  it('detects language with priority URL > stored > browser', () => {
    expect(detectLang({ languages: ['zh-CN'], search: '?lang=en', stored: 'zh' })).toBe('en');
    expect(detectLang({ languages: ['en-US'], search: '?lang=ja-JP', stored: 'en' })).toBe('ja');
    expect(detectLang({ languages: ['en-US'], search: '?lang=zh-CN', stored: 'en' })).toBe('zh');
    expect(detectLang({ languages: ['en-US'], search: '', stored: 'ja' })).toBe('ja');
    expect(detectLang({ languages: ['en-US'], search: '', stored: 'zh' })).toBe('zh');
    expect(detectLang({ languages: ['zh-CN'], search: '', stored: 'en' })).toBe('en');
    expect(detectLang({ languages: ['ja-JP', 'en-US'], search: '', stored: null })).toBe('ja');
    expect(detectLang({ languages: ['zh-CN', 'en-US'], search: '', stored: null })).toBe('zh');
    expect(detectLang({ languages: ['en-US', 'zh-CN'], search: '', stored: null })).toBe('en');
    expect(detectLang({ languages: ['fr-FR', 'de-DE'], search: '', stored: null })).toBe('en');
    expect(detectLang({ languages: [], search: '', stored: null })).toBe('en');
  });

  it('notifies subscribers when language changes', () => {
    setLang('en');
    const seen: string[] = [];
    const unsub = subscribeLang(() => seen.push(getLang()));
    setLang('ja');
    setLang('ja');
    setLang('zh');
    setLang('en');
    unsub();
    setLang('zh');
    expect(seen).toEqual(['ja', 'zh', 'en']);
  });
});
