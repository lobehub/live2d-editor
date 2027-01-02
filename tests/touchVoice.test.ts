import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { Controller } from '../src/core/controller.ts';
import { voiceProgressMetrics } from '../src/ui/components/pack/VoiceProgressBar.tsx';
import { setLang, t } from '../src/ui/i18n.ts';
import { hasTouchAudio, hasVoiceAudio, PackDraft } from '../src/ui/packDraft.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

it('requires matching audio and prefers recorded touch lines', () => {
  const draft = new PackDraft(new Controller());
  draft.setTouchLines('head', 'mid', ['silent', 'spoken']);
  expect(hasVoiceAudio(draft.get())).toBe(false);
  draft.addLine('unrelated', new Blob(['a']), 'ogg');
  expect(hasVoiceAudio(draft.get())).toBe(true);
  expect(hasTouchAudio(draft.get())).toBe(false);
  draft.addLine('spoken', new Blob(['b']), 'ogg');
  expect(hasTouchAudio(draft.get())).toBe(true);
  expect(draft.touchLine('head', 'mid', null, true)).toBe('spoken');
});

it('applies the selected voice without replacing custom audio or saving partial downloads', async () => {
  const draft = new PackDraft(new Controller());
  draft.setTouchLines('head', 'mid', ['spoken']);
  draft.addLine('custom', new Blob(['original']), 'ogg');
  const original = draft.get().lines[0];
  const lines = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [String(i), String(i)]));
  let fail = true;
  vi.stubGlobal('fetch', async (url: string) => url.endsWith('manifest.json')
    ? Response.json({ lines: { ...lines, custom: 'custom', spoken: 'last' } })
    : new Response('audio', { status: fail && url.endsWith('last') ? 500 : 200 }));
  try {
    await expect(draft.applyGeneric('female')).rejects.toThrow('500');
    expect(draft.get().lines).toEqual([original]);
    fail = false;
    const ticks: Array<[number, number]> = [];
    await expect(draft.applyGeneric('male', (done, total) => ticks.push([done, total]))).resolves.toBe(9);
    expect(ticks[0]).toEqual([0, 9]);
    expect(ticks[ticks.length - 1]).toEqual([9, 9]);
    expect(ticks.map(([d]) => d)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(draft.get().lines[0]).toBe(original);
    expect(hasTouchAudio(draft.get())).toBe(true);
    expect(draft.presetOf()).toBe('male');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('computes voice progress metrics across preparing, active, clamped, and completed states', () => {
  expect(voiceProgressMetrics(0, 0)).toEqual({
    complete: false,
    done: 0,
    indeterminate: true,
    percent: 0,
    total: 0,
  });
  expect(voiceProgressMetrics(128, 132)).toEqual({
    complete: false,
    done: 128,
    indeterminate: false,
    percent: 97,
    total: 132,
  });
  expect(voiceProgressMetrics(132, 132)).toEqual({
    complete: true,
    done: 132,
    indeterminate: false,
    percent: 100,
    total: 132,
  });
  expect(voiceProgressMetrics(150, 132)).toEqual({
    complete: true,
    done: 132,
    indeterminate: false,
    percent: 100,
    total: 132,
  });
});

it('ignores legacy persona fields when restoring saved character configs', () => {
  const draft = new PackDraft(new Controller());
  draft.restore({
    id: 'legacy-girl',
    persona: 'legacy persona text',
    profile: { author: 'tester', description: 'desc', framing: 'half', gender: 'female', name: '小满' },
  });
  const cfg = draft.config();
  expect(cfg.id).toBe('legacy-girl');
  expect('persona' in cfg).toBe(false);
  expect('persona' in draft.get()).toBe(false);
});

it('hosts CharacterPane, VoicePane, and TouchPane in LeftPanel tabs and retires CharacterPanel', () => {
  const leftPanel = readFileSync(resolve(ROOT, 'src/ui/components/LeftPanel.tsx'), 'utf8');
  const charCard = readFileSync(resolve(ROOT, 'src/ui/components/pack/CharacterCard.tsx'), 'utf8');
  const charPane = readFileSync(resolve(ROOT, 'src/ui/components/pack/CharacterPane.tsx'), 'utf8');
  const looksBlock = readFileSync(resolve(ROOT, 'src/ui/components/pack/LooksBlock.tsx'), 'utf8');
  const voicePane = readFileSync(resolve(ROOT, 'src/ui/components/pack/VoicePane.tsx'), 'utf8');
  const touchPane = readFileSync(resolve(ROOT, 'src/ui/components/pack/TouchPane.tsx'), 'utf8');

  expect(existsSync(resolve(ROOT, 'src/ui/components/pack/CharacterPanel.tsx'))).toBe(false);
  expect(existsSync(resolve(ROOT, 'src/ui/components/LooksPane.tsx'))).toBe(false);
  expect(leftPanel).not.toContain('CharacterPanel');
  expect(leftPanel).not.toContain('LooksPane');
  expect(leftPanel).not.toContain("{ key: 'looks'");
  expect(charCard).not.toContain('open-character-panel');
  expect(charCard).toContain('DropdownMenu');
  expect(charCard).toContain('data-testid="current-look-tag"');
  expect(charCard).toContain("studio.currentLookName() || t('looks.main')");
  expect(charCard).toContain('studio.switchLook');
  // overflow-x: auto inside a column flexbox must not shrink vertically when content overflows
  expect(leftPanel).toMatch(/tabBar:\s*css`[\s\S]*?flex:\s*none;[\s\S]*?overflow-x:\s*auto;[\s\S]*?overflow-y:\s*hidden;/);
  expect(leftPanel).toContain("{ key: 'character', label: t('tab.character') }");
  expect(leftPanel).toContain("{ key: 'voice', label: t('tab.voice') }");
  expect(leftPanel).toContain("{ key: 'touch', label: t('tab.touch') }");
  expect(leftPanel).toContain("{tab === 'character' && <CharacterPane />}");
  expect(leftPanel).toContain("{tab === 'voice' && <VoicePane />}");
  expect(leftPanel).toContain("{tab === 'touch' && <TouchPane />}");
  expect(leftPanel).toMatch(/studio:edit-voice[\s\S]{0,120}setTab\('voice'\)|setTab\('voice'\)[\s\S]{0,120}studio:edit-voice/);
  expect(leftPanel).toContain("mode === 'clone' ? 'clone' : 'list'");

  expect(charPane).toContain('<NameBlock />');
  expect(charPane).toContain('<LooksBlock />');
  expect(charPane).toContain('data-testid="character-name-card"');
  expect(charPane).toContain('data-testid="character-info-card"');
  expect(charPane.indexOf('<NameBlock />')).toBeLessThan(charPane.indexOf('<LooksBlock />'));
  expect(charPane.indexOf('<LooksBlock />')).toBeLessThan(charPane.indexOf('<InfoBlock />'));
  expect(charPane.indexOf('data-testid="char-name"')).toBeLessThan(charPane.indexOf('data-testid="character-info-card"'));
  expect(looksBlock).toContain('data-testid="character-looks-card"');
  expect(looksBlock).toContain('data-testid="look-item"');
  expect(looksBlock).toContain('data-testid="look-more"');
  expect(looksBlock).toContain('data-testid="create-look"');
  expect(looksBlock).toContain('studio.setDefaultLook');
  expect(charPane).toContain('data-testid="char-id-toggle"');
  expect(charPane).toContain('readOnly');
  expect(charPane).not.toContain('pack.setId');
  expect(charPane).not.toContain('pack.framing');
  expect(charPane).toContain('studio.renameCharacter');
  expect(charPane).toContain('<PackExport embedded />');
  expect(charPane).toContain('<ExportBlock />');
  expect(charPane).toContain('data-testid="character-export"');
  expect(charPane).not.toContain('settings-prod-qa');
  expect(charPane).not.toContain('btn-export-png');
  expect(charPane).toContain('btn-export-psd');
  expect(charPane).toContain('btn-export-zip');
  expect(charPane).toContain('btn-export-json');
  expect(charPane).toContain('data-testid="settings-advanced"');
  expect(charPane).toContain('data-testid="delete-project"');

  const topBar = readFileSync(resolve(ROOT, 'src/ui/components/TopBar.tsx'), 'utf8');
  expect(topBar).toContain('data-testid="snapshot"');
  expect(topBar).toContain('data-testid="topbar-prod-qa"');
  expect(topBar).toContain('<ProductionQaModal');
  expect(topBar).toContain("studio:paint-part");

  const rightPanel = readFileSync(resolve(ROOT, 'src/ui/components/RightPanel.tsx'), 'utf8');
  expect(rightPanel).toContain("{ key: 'history', label: t('tab.history') }");
  expect(rightPanel).not.toContain("t('tab.settings')");
  expect(rightPanel).toContain('data-testid="settings-versions"');
  expect(rightPanel).not.toContain('data-testid="settings-name"');
  expect(rightPanel).not.toContain('data-testid="settings-prod-qa"');
  expect(rightPanel).not.toContain('data-testid="settings-advanced"');
  expect(rightPanel).not.toContain('btn-export-png');
  expect(rightPanel).toContain("studio:paint-part");

  expect(voicePane).not.toContain('VoiceCloneForm');
  expect(voicePane).toContain("detail: { mode: 'clone' }");
  expect(voicePane).toContain('data-testid="voice-advanced-toggle"');
  expect(voicePane).toContain('data-testid="voice-lines-tab"');

  expect(touchPane).toContain('data-testid="touch-stage-toggle"');
  expect(touchPane).toContain('data-testid="touch-streak-toggle"');
  expect(touchPane).toContain('data-testid="touch-canvas"');

  setLang('zh');
  expect(t('char.nameTitle')).toBe('名称');
  expect(t('tab.character')).toBe('角色');
  expect(t('tab.voice')).toBe('语音');
  expect(t('tab.touch')).toBe('触摸');
  expect(t('tab.history')).toBe('历史版本');
  expect(t('pack.descriptionPh')).not.toContain('LobePet');
  setLang('en');
  expect(t('char.nameTitle')).toBe('Name');
  expect(t('tab.character')).toBe('Info');
  expect(t('tab.voice')).toBe('Voice');
  expect(t('tab.touch')).toBe('Touch');
  expect(t('tab.history')).toBe('History');
  expect(t('pack.descriptionPh')).not.toContain('LobePet');
  setLang('ja');
  expect(t('char.nameTitle')).toBe('名前');
  expect(t('tab.character')).toBe('キャラ');
  expect(t('tab.voice')).toBe('ボイス');
  expect(t('tab.touch')).toBe('タッチ');
  expect(t('tab.history')).toBe('履歴');
  expect(t('pack.descriptionPh')).not.toContain('LobePet');
});
