import { describe, expect, it } from 'vitest';

import {
  configureEditor,
  configuredAgentSplitUrl,
  customAgentSplitUrl,
  effectiveAgentSplitUrl,
  setCustomAgentSplitUrl,
} from '../src/config.ts';
import {
  extractImportFileName,
  normalizeAgentSplitUrl,
  normalizeImportUrl,
  parseImportParams,
  stripImportParams,
} from '../src/lib/importUrl.ts';

describe('importUrl helpers', () => {
  it('validates http(s) URLs and rejects unsafe schemes', () => {
    expect(normalizeImportUrl('https://lobehub.com/f/abc123')).toBe('https://lobehub.com/f/abc123');
    expect(normalizeImportUrl('  https://app.lobehub.com/f/parts.zip  ')).toBe('https://app.lobehub.com/f/parts.zip');
    expect(normalizeImportUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeImportUrl('data:application/zip;base64,UEs=')).toBeNull();
    expect(normalizeImportUrl('')).toBeNull();
    expect(normalizeImportUrl('not a url')).toBeNull();
  });

  it('parses ?import and optional target=look from search params', () => {
    expect(parseImportParams('')).toBeNull();
    expect(parseImportParams('?lang=zh')).toBeNull();
    expect(parseImportParams('?import=https%3A%2F%2Fapp.lobehub.com%2Ff%2Fchar.zip')).toEqual({
      target: 'character',
      url: 'https://app.lobehub.com/f/char.zip',
    });
    expect(parseImportParams('?import=https%3A%2F%2Fapp.lobehub.com%2Ff%2Fchar.zip&target=look')).toEqual({
      target: 'look',
      url: 'https://app.lobehub.com/f/char.zip',
    });
    expect(parseImportParams('?import=javascript:alert(1)')).toBeNull();
  });

  it('strips import/target params while preserving other params and hash', () => {
    expect(stripImportParams('https://live2d.lobehub.com/?lang=zh&import=https%3A%2F%2Flobehub.com%2Ff%2Fa.zip&target=look#top')).toBe('/?lang=zh#top');
    expect(stripImportParams('https://live2d.lobehub.com/?import=https%3A%2F%2Flobehub.com%2Ff%2Fa.zip')).toBe('/');
  });

  it('extracts filenames from Content-Disposition, URL path, or Content-Type', () => {
    expect(
      extractImportFileName('https://app.lobehub.com/f/file_123', 'attachment; filename="sakura.parts.zip"', 'application/zip'),
    ).toBe('sakura.parts.zip');
    expect(
      extractImportFileName('https://app.lobehub.com/f/file_123', "attachment; filename*=UTF-8''%E6%A8%B1%E8%8A%B1.zip", 'application/zip'),
    ).toBe('樱花.zip');
    expect(
      extractImportFileName('https://edge.lobehub.com/f/file_123', null, 'application/zip'),
    ).toBe('file_123.zip');
    expect(
      extractImportFileName('https://edge.lobehub.com/exports/miku.psd', null, 'application/octet-stream'),
    ).toBe('miku.psd');
  });

  it('exposes configuredAgentSplitUrl and local custom override helpers', () => {
    const store = new Map<string, string>();
    const prevStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        removeItem: (k: string) => store.delete(k),
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
    try {
      configureEditor({ agentSplitUrl: undefined });
      expect(configuredAgentSplitUrl()).toBeUndefined();
      expect(effectiveAgentSplitUrl()).toBeUndefined();

      configureEditor({ agentSplitUrl: '  https://lobehub.com/a/live2d  ' });
      expect(configuredAgentSplitUrl()).toBe('https://lobehub.com/a/live2d');
      expect(effectiveAgentSplitUrl()).toBe('https://lobehub.com/a/live2d');

      expect(normalizeAgentSplitUrl('https://lobehub.com/lobehub/agent/agt_123')).toBe('https://lobehub.com/lobehub/agent/agt_123');
      expect(normalizeAgentSplitUrl('http://localhost:3010/agent/1')).toBe('http://localhost:3010/agent/1');
      expect(normalizeAgentSplitUrl('http://evil.example.com/a')).toBeNull();
      expect(normalizeAgentSplitUrl('javascript:alert(1)')).toBeNull();

      expect(setCustomAgentSplitUrl('https://lobehub.com/lobehub/agent/agt_123')).toBe('https://lobehub.com/lobehub/agent/agt_123');
      expect(customAgentSplitUrl()).toBe('https://lobehub.com/lobehub/agent/agt_123');
      expect(effectiveAgentSplitUrl()).toBe('https://lobehub.com/lobehub/agent/agt_123');

      expect(setCustomAgentSplitUrl(null)).toBeUndefined();
      expect(customAgentSplitUrl()).toBeUndefined();
      expect(effectiveAgentSplitUrl()).toBe('https://lobehub.com/a/live2d');
      configureEditor({ agentSplitUrl: undefined });
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevStorage });
    }
  });
});
