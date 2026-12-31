import { describe, expect, it } from 'vitest';

import { configureEditor, configuredAgentSplitUrl } from '../src/config.ts';
import { extractImportFileName, normalizeImportUrl, parseImportParams, stripImportParams } from '../src/lib/importUrl.ts';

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

  it('exposes configuredAgentSplitUrl when set via configureEditor', () => {
    configureEditor({ agentSplitUrl: undefined });
    expect(configuredAgentSplitUrl()).toBeUndefined();
    configureEditor({ agentSplitUrl: '  https://lobehub.com/a/live2d  ' });
    expect(configuredAgentSplitUrl()).toBe('https://lobehub.com/a/live2d');
    configureEditor({ agentSplitUrl: undefined });
  });
});
