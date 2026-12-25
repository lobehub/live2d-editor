import { Button, Flexbox, Segmented, Text, TextArea } from '@lobehub/ui';
import { Eraser, Sparkles } from 'lucide-react';
import { isInsufficientCredits } from '../../../lib/billing.ts';
import { NotSignedInError } from '../../../platform/index.ts';
import { useAccount } from '../../account.tsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CreditNotice } from '../workbench/CreditNotice.tsx';
import { InlineSignInBar } from '../workbench/Gate.tsx';

import { TOUCH_TIERS, TOUCH_ZONE_IDS, type Rect, type TouchZoneId } from '../../../core/characterPack.ts';
import { t } from '../../i18n.ts';
import { rawToCanvas } from '../../imageio.ts';
import type { Model } from '../../model.ts';
import { autoZones } from '../../../core/touchZones.ts';
import { usePack, type Tier } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { ToggleButton } from '../ToggleButton.tsx';
import { PanelBlock } from '../PanelBlock.tsx';

const COLORS: Record<TouchZoneId, string> = { belly: '#f59e0b', butt: '#a855f7', chest: '#ef4444', face: '#ec4899', feet: '#14b8a6', hands: '#22c55e', head: '#3b82f6', legs: '#06b6d4', tail: '#eab308' };

/** the picture of the character cropped to what is visible, so touch zones are measured against it like LobePet does */
function usePreview(m: Model | null): { url: string; ratio: number } | null {
  return useMemo(() => {
    if (!m) return null;
    const src = rawToCanvas(m.source);
    const g = src.getContext('2d')!;
    const { data, width, height } = g.getImageData(0, 0, src.width, src.height);
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4 + 3] > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return null;
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const k = Math.min(1, 480 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    c.getContext('2d')!.drawImage(src, x0, y0, w, h, 0, 0, c.width, c.height);
    return { ratio: c.width / c.height, url: c.toDataURL('image/png') };
  }, [m]);
}

const rows = (v: string): string[] => v.split('\n').map((l) => l.trim()).filter(Boolean);

export function TouchPane() {
  const studio = useStudio();
  const account = useAccount();
  const pack = studio.pack;
  const p = usePack(pack);
  const s = useSnapshot();
  const preview = usePreview(s.model);
  const auto = useMemo(() => (s.model ? autoZones(s.model.parts.map((q) => ({ h: q.image.height, id: q.id, w: q.image.width, x: q.x, y: q.y }))) : {}), [s.model]);
  const [zone, setZone] = useState<TouchZoneId>('head');
  const [drag, setDrag] = useState<Rect | null>(null);
  const [billingError, setBillingError] = useState<unknown>(null);
  const start = useRef<[number, number] | null>(null);
  // text fields keep what is typed, empty rows included; the pack gets the non-empty rows
  const [raw, setRaw] = useState<Record<string, string>>({});
  useEffect(() => setRaw({}), [s.loadRev]);
  const text = (key: string, lines: string[] | undefined) => raw[key] ?? (lines ?? []).join('\n');

  const writeLines = async () => {
    if (!account.user) return;
    setBillingError(null);
    try {
      await pack.generateTouchLines('');
      setRaw({});
      void account.refreshBilling();
    } catch (e) {
      if (e instanceof NotSignedInError) account.expire();
      else if (isInsufficientCredits(e)) {
        setBillingError(e);
        void account.refreshBilling();
      } else {
        studio.say(`${t('failed')}: ${(e as Error).message}`);
      }
    }
  };

  const at = (e: React.PointerEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const rect = (a: [number, number], b: [number, number]): Rect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])].map((v) => Math.round(v * 1000) / 1000) as Rect;

  return (
    <>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.writeTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{p.persona.trim() ? t('pack.writeHint') : t('pack.writeNeedPersona')}</Text>
        <InlineSignInBar messageKey="wb.signInInlineTouch" />
        {!!billingError && <CreditNotice error={billingError} onRetry={() => void writeLines()} />}
        <Button disabled={!p.persona.trim() || p.generating || !account.user} icon={Sparkles} loading={p.generating} onClick={writeLines} variant={'primary'}>{t('pack.writeLines')}</Button>
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.touchTitle')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.touchHint')}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.tryHint')}</Text>
        <Flexbox align={'center'} gap={8} horizontal>
          <Text fontSize={12}>{t('pack.tryTier')}</Text>
          <Segmented data-testid="try-tier" onChange={(v) => studio.setTouchTier(v as Tier)} options={TOUCH_TIERS.map((x) => ({ label: t(`pack.tier.${x}`).split(/[（(]/)[0].trim(), value: x }))} size={'small'} value={s.touchTier} />
        </Flexbox>
        <Flexbox gap={6} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr' }}>
          {TOUCH_ZONE_IDS.map((z) => (
            <ToggleButton data-zone={z} key={z} onClick={() => setZone(z)} pressed={zone === z} size={'small'}>
              {t(`pack.zone.${z}`)}{p.zones[z]?.length ? ` · ${p.zones[z]!.length}` : auto[z] ? ` · ${t('pack.auto')}` : ''}
            </ToggleButton>
          ))}
        </Flexbox>
        {preview ? (
          <div
            data-testid="touch-canvas"
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = at(e); setDrag(rect(start.current, start.current)); }}
            onPointerMove={(e) => { if (start.current) setDrag(rect(start.current, at(e))); }}
            onPointerUp={(e) => {
              if (!start.current) return;
              const r = rect(start.current, at(e));
              start.current = null;
              setDrag(null);
              if (r[2] - r[0] > 0.02 && r[3] - r[1] > 0.02) pack.addZone(zone, r);
            }}
            style={{ aspectRatio: String(preview.ratio), background: 'repeating-conic-gradient(#8881 0% 25%, transparent 0% 50%) 0 0 / 16px 16px', borderRadius: 8, cursor: 'crosshair', maxHeight: 360, position: 'relative', touchAction: 'none', width: '100%' }}
          >
            <img alt="" draggable={false} src={preview.url} style={{ height: '100%', objectFit: 'contain', pointerEvents: 'none', position: 'absolute', width: '100%' }} />
            {TOUCH_ZONE_IDS.flatMap((z) => (p.zones[z]?.length ? [] : auto[z] ?? []).map((r, i) => (
              <div key={`a${z}${i}`} style={{ border: `1px dashed ${COLORS[z]}`, height: `${(r[3] - r[1]) * 100}%`, left: `${r[0] * 100}%`, opacity: z === zone ? 1 : 0.5, pointerEvents: 'none', position: 'absolute', top: `${r[1] * 100}%`, width: `${(r[2] - r[0]) * 100}%` }} />
            )))}
            {TOUCH_ZONE_IDS.flatMap((z) => (p.zones[z] ?? []).map((r, i) => (
              <div key={`${z}${i}`} style={{ background: `${COLORS[z]}${z === zone ? '55' : '22'}`, border: `${z === zone ? 2 : 1}px solid ${COLORS[z]}`, height: `${(r[3] - r[1]) * 100}%`, left: `${r[0] * 100}%`, pointerEvents: 'none', position: 'absolute', top: `${r[1] * 100}%`, width: `${(r[2] - r[0]) * 100}%` }} />
            )))}
            {drag && <div style={{ background: `${COLORS[zone]}44`, border: `2px dashed ${COLORS[zone]}`, height: `${(drag[3] - drag[1]) * 100}%`, left: `${drag[0] * 100}%`, pointerEvents: 'none', position: 'absolute', top: `${drag[1] * 100}%`, width: `${(drag[2] - drag[0]) * 100}%` }} />}
          </div>
        ) : <Text fontSize={12} type={'secondary'}>{t('stage.empty')}</Text>}
        <Button disabled={!p.zones[zone]?.length} icon={Eraser} onClick={() => pack.clearZone(zone)} size={'small'}>{t('pack.clearZone').replace('{zone}', t(`pack.zone.${zone}`))}</Button>
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.linesOf').replace('{zone}', t(`pack.zone.${zone}`))}</Text>
        <Text fontSize={12} type={'secondary'}>{t('pack.linesHint')}</Text>
        {TOUCH_TIERS.map((tier) => (
          <TextArea autoSize={{ maxRows: 6, minRows: 2 }} key={`${zone}-${tier}`} onChange={(e) => { setRaw((r) => ({ ...r, [`${zone}.${tier}`]: e.target.value })); pack.setTouchLines(zone, tier, rows(e.target.value)); }} placeholder={t(`pack.tier.${tier}`)} value={text(`${zone}.${tier}`, p.touchLines[zone]?.[tier])} />
        ))}
      </PanelBlock>
      <PanelBlock gap={8} padding={12}>
        <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.streakTitle')}</Text>
        {(['annoyed', 'angry'] as const).map((k) => (
          <TextArea autoSize={{ maxRows: 6, minRows: 2 }} key={k} onChange={(e) => { setRaw((r) => ({ ...r, [`streak.${k}`]: e.target.value })); pack.setStreak(k, rows(e.target.value)); }} placeholder={t(`pack.streak.${k}`)} value={text(`streak.${k}`, p.streak[k])} />
        ))}
      </PanelBlock>
    </>
  );
}
