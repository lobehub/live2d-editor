import { Button, Flexbox, Segmented, Switch, Text, TextArea, Tooltip, createStaticStyles, cssVar } from '@lobehub/ui';
import { ChevronRight, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';

import { TOUCH_TIERS, TOUCH_ZONE_IDS, type Rect, type TouchZoneId } from '../../../core/characterPack.ts';
import { autoZones } from '../../../core/touchZones.ts';
import { t } from '../../i18n.ts';
import { rawToCanvas } from '../../imageio.ts';
import type { Model } from '../../model.ts';
import { usePack, type Tier } from '../../packDraft.ts';
import { useSnapshot, useStudio } from '../../store.tsx';
import { PanelBlock } from '../PanelBlock.tsx';

const ZONE_COLORS: Record<TouchZoneId, string> = {
  belly: cssVar.orange,
  butt: cssVar.purple,
  chest: cssVar.red,
  face: cssVar.magenta,
  feet: cssVar.lime,
  hands: cssVar.green,
  head: cssVar.blue,
  legs: cssVar.cyan,
  tail: cssVar.gold,
};

const touchStyles = createStaticStyles(({ css, cssVar }) => ({
  canvas: css`
    position: relative;
    overflow: hidden;

    width: 100%;
    max-height: 224px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: repeating-conic-gradient(
      ${cssVar.colorFillSecondary} 0 25%,
      ${cssVar.colorFillQuaternary} 0 50%
    ) 0 0 / 12px 12px;
    cursor: crosshair;
    touch-action: none;
  `,
  chevron: css`
    transition: transform 150ms ease;

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  `,
  chevronOpen: css`
    transform: rotate(90deg);
  `,
  divider: css`
    height: 1px;
    background: ${cssVar.colorBorderSecondary};
  `,
  dot: css`
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
  `,
  num: css`
    font-variant-numeric: tabular-nums;
  `,
  streakToggle: css`
    cursor: pointer;

    display: flex;
    gap: 4px;
    align-items: center;

    width: fit-content;
    padding: 2px 4px;
    border: none;
    border-radius: ${cssVar.borderRadiusSM};

    background: transparent;
    font-size: 12px;
    color: ${cssVar.colorTextSecondary};
    transition: color 150ms ease, background-color 150ms ease;

    &:hover {
      background: ${cssVar.colorFillTertiary};
      color: ${cssVar.colorText};
    }

    &:focus-visible {
      outline: 2px solid ${cssVar.colorPrimary};
      outline-offset: 1px;
    }
  `,
  zoneBtn: css`
    cursor: pointer;

    display: flex;
    gap: 4px;
    align-items: center;
    justify-content: center;

    min-width: 0;
    padding: 4px 6px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusSM};

    background: ${cssVar.colorFillQuaternary};
    font-size: 12px;
    color: ${cssVar.colorTextSecondary};
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;

    &:hover {
      border-color: ${cssVar.colorBorder};
      color: ${cssVar.colorText};
    }

    &:focus-visible {
      outline: 2px solid ${cssVar.colorPrimary};
      outline-offset: 1px;
    }
  `,
  zoneBtnActive: css`
    border-color: ${cssVar.colorPrimaryBorder};
    background: ${cssVar.colorPrimaryBg};
    color: ${cssVar.colorText};
    font-weight: 600;
  `,
  zoneGrid: css`
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
  `,
}));

/** the picture of the character cropped to what is visible, so touch zones are measured against it like LobePet does */
function usePreview(m: Model | null): { ratio: number; url: string } | null {
  return useMemo(() => {
    if (!m) return null;
    const src = rawToCanvas(m.source);
    const g = src.getContext('2d')!;
    const { data, height, width } = g.getImageData(0, 0, src.width, src.height);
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
  const pack = studio.pack;
  const p = usePack(pack);
  const s = useSnapshot();
  const preview = usePreview(s.model);
  const auto = useMemo(
    () => (s.model ? autoZones(s.model.parts.map((q) => ({ h: q.image.height, id: q.id, w: q.image.width, x: q.x, y: q.y }))) : {}),
    [s.model],
  );
  const [zone, setZone] = useState<TouchZoneId>('head');
  const [drag, setDrag] = useState<Rect | null>(null);
  const [showStreak, setShowStreak] = useState(false);
  const start = useRef<[number, number] | null>(null);
  // text fields keep what is typed, empty rows included; the pack gets the non-empty rows
  const [raw, setRaw] = useState<Record<string, string>>({});
  useEffect(() => setRaw({}), [s.loadRev]);
  const text = (key: string, lines: string[] | undefined) => raw[key] ?? (lines ?? []).join('\n');

  const at = (e: React.PointerEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const rect = (a: [number, number], b: [number, number]): Rect =>
    [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])].map((v) => Math.round(v * 1000) / 1000) as Rect;

  const customCount = p.zones[zone]?.length ?? 0;
  const hasAutoZone = !!(auto[zone]?.length);
  const zoneStatus = customCount > 0
    ? t('touch.zoneCustom').replace('{n}', String(customCount))
    : hasAutoZone
      ? t('touch.zoneAuto')
      : t('touch.zoneNone');

  const tier = s.touchTier;
  const zoneLabel = t(`pack.zone.${zone}`);

  return (
    <>
      {/* 1. 触摸区域：舞台试触开关 + 9 部位色标选择器 + 可拖拽预览框 */}
      <PanelBlock data-testid="touch-zones-card" gap={8} padding={12}>
        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
          <Text fontSize={12} type={'secondary'} weight={600}>{t('pack.touchTitle')}</Text>
          <Tooltip title={t('touch.tryHint')}>
            <Flexbox align={'center'} gap={6} horizontal>
              <Text fontSize={11} type={'secondary'}>{t('touch.stageLive')}</Text>
              <Switch
                checked={s.touch}
                data-testid="touch-stage-toggle"
                disabled={!s.model}
                onChange={(on) => studio.setTouch(on)}
                size={'small'}
              />
            </Flexbox>
          </Tooltip>
        </Flexbox>

        <Text fontSize={11} type={'secondary'}>{t('touch.zonesHint')}</Text>

        <div className={touchStyles.zoneGrid} data-testid="touch-zone-grid">
          {TOUCH_ZONE_IDS.map((z) => {
            const active = zone === z;
            const count = p.zones[z]?.length ?? 0;
            return (
              <button
                aria-pressed={active}
                className={[touchStyles.zoneBtn, active ? touchStyles.zoneBtnActive : ''].filter(Boolean).join(' ')}
                data-zone={z}
                key={z}
                onClick={() => setZone(z)}
                type="button"
              >
                <span className={touchStyles.dot} style={{ background: ZONE_COLORS[z] }} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {t(`pack.zone.${z}`)}
                </span>
                {count > 0 && (
                  <span className={touchStyles.num} style={{ fontSize: 10, opacity: 0.72 }}>{count}</span>
                )}
              </button>
            );
          })}
        </div>

        {preview ? (
          <div
            className={touchStyles.canvas}
            data-testid="touch-canvas"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = at(e);
              setDrag(rect(start.current, start.current));
            }}
            onPointerMove={(e) => {
              if (start.current) setDrag(rect(start.current, at(e)));
            }}
            onPointerUp={(e) => {
              if (!start.current) return;
              const r = rect(start.current, at(e));
              start.current = null;
              setDrag(null);
              if (r[2] - r[0] > 0.02 && r[3] - r[1] > 0.02) pack.addZone(zone, r);
            }}
            style={{ aspectRatio: String(preview.ratio) }}
          >
            <img alt="" draggable={false} src={preview.url} style={{ height: '100%', objectFit: 'contain', pointerEvents: 'none', position: 'absolute', width: '100%' }} />
            {TOUCH_ZONE_IDS.flatMap((z) => (p.zones[z]?.length ? [] : auto[z] ?? []).map((r, i) => (
              <div
                key={`a${z}${i}`}
                style={{
                  border: `1px dashed ${ZONE_COLORS[z]}`,
                  height: `${(r[3] - r[1]) * 100}%`,
                  left: `${r[0] * 100}%`,
                  opacity: z === zone ? 1 : 0.42,
                  pointerEvents: 'none',
                  position: 'absolute',
                  top: `${r[1] * 100}%`,
                  width: `${(r[2] - r[0]) * 100}%`,
                }}
              />
            )))}
            {TOUCH_ZONE_IDS.flatMap((z) => (p.zones[z] ?? []).map((r, i) => (
              <div
                key={`${z}${i}`}
                style={{
                  background: `color-mix(in srgb, ${ZONE_COLORS[z]} ${z === zone ? '28%' : '12%'}, transparent)`,
                  border: `${z === zone ? 2 : 1}px solid ${ZONE_COLORS[z]}`,
                  height: `${(r[3] - r[1]) * 100}%`,
                  left: `${r[0] * 100}%`,
                  pointerEvents: 'none',
                  position: 'absolute',
                  top: `${r[1] * 100}%`,
                  width: `${(r[2] - r[0]) * 100}%`,
                }}
              />
            )))}
            {drag && (
              <div
                style={{
                  background: `color-mix(in srgb, ${ZONE_COLORS[zone]} 24%, transparent)`,
                  border: `2px dashed ${ZONE_COLORS[zone]}`,
                  height: `${(drag[3] - drag[1]) * 100}%`,
                  left: `${drag[0] * 100}%`,
                  pointerEvents: 'none',
                  position: 'absolute',
                  top: `${drag[1] * 100}%`,
                  width: `${(drag[2] - drag[0]) * 100}%`,
                }}
              />
            )}
          </div>
        ) : (
          <Text fontSize={12} type={'secondary'}>{t('stage.empty')}</Text>
        )}

        <Flexbox align={'center'} gap={6} horizontal justify={'space-between'}>
          <Flexbox align={'center'} gap={6} horizontal style={{ minWidth: 0 }}>
            <span className={touchStyles.dot} style={{ background: ZONE_COLORS[zone] }} />
            <Text className={touchStyles.num} ellipsis fontSize={12} type={'secondary'}>
              {`${zoneLabel} · ${zoneStatus}`}
            </Text>
          </Flexbox>
          <Button
            data-testid="touch-reset-zone"
            disabled={customCount === 0}
            icon={RotateCcw}
            onClick={() => pack.clearZone(zone)}
            size={'small'}
            title={t('pack.clearZone').replace('{zone}', zoneLabel)}
            variant={'text'}
          >
            {t('touch.resetAuto')}
          </Button>
        </Flexbox>
      </PanelBlock>

      {/* 2. 触摸台词：当前部位 + 好感度三档单区切换 + 折叠连续戳反应 */}
      <PanelBlock data-testid="touch-lines-card" gap={8} padding={12}>
        <Text ellipsis fontSize={12} type={'secondary'} weight={600}>
          {t('touch.linesTitle').replace('{zone}', zoneLabel)}
        </Text>
        <Segmented
          block
          data-testid="try-tier"
          onChange={(v) => studio.setTouchTier(v as Tier)}
          options={TOUCH_TIERS.map((x) => ({ label: t(`pack.tier.${x}`).split(/[（(]/)[0].trim(), value: x }))}
          size={'small'}
          value={tier}
        />

        <TextArea
          aria-label={t('touch.linesTitle').replace('{zone}', zoneLabel)}
          autoSize={{ maxRows: 5, minRows: 3 }}
          data-testid="touch-tier-lines"
          key={`${zone}-${tier}`}
          onChange={(e) => {
            const k = `${zone}.${tier}`;
            setRaw((r) => ({ ...r, [k]: e.target.value }));
            pack.setTouchLines(zone, tier, rows(e.target.value));
          }}
          placeholder={t('touch.linesPlaceholder')}
          value={text(`${zone}.${tier}`, p.touchLines[zone]?.[tier])}
        />

        <Text fontSize={11} type={'secondary'}>{t('touch.linesCompactHint')}</Text>

        <div className={touchStyles.divider} />

        <button
          aria-expanded={showStreak}
          className={touchStyles.streakToggle}
          data-testid="touch-streak-toggle"
          onClick={() => setShowStreak((v) => !v)}
          type="button"
        >
          <ChevronRight
            className={[touchStyles.chevron, showStreak ? touchStyles.chevronOpen : ''].filter(Boolean).join(' ')}
            size={13}
          />
          <span>{t('touch.streakToggle')}</span>
        </button>

        {showStreak && (
          <Flexbox data-testid="touch-streak-fields" gap={8}>
            <Text fontSize={11} type={'secondary'}>{t('touch.streakHint')}</Text>
            <Flexbox gap={4}>
              <Text fontSize={12} type={'secondary'}>{t('touch.streakAnnoyedLabel')}</Text>
              <TextArea
                aria-label={t('touch.streakAnnoyedLabel')}
                autoSize={{ maxRows: 4, minRows: 2 }}
                onChange={(e) => {
                  setRaw((r) => ({ ...r, 'streak.annoyed': e.target.value }));
                  pack.setStreak('annoyed', rows(e.target.value));
                }}
                placeholder={t('pack.streak.annoyed')}
                value={text('streak.annoyed', p.streak.annoyed)}
              />
            </Flexbox>
            <Flexbox gap={4}>
              <Text fontSize={12} type={'secondary'}>{t('touch.streakAngryLabel')}</Text>
              <TextArea
                aria-label={t('touch.streakAngryLabel')}
                autoSize={{ maxRows: 4, minRows: 2 }}
                onChange={(e) => {
                  setRaw((r) => ({ ...r, 'streak.angry': e.target.value }));
                  pack.setStreak('angry', rows(e.target.value));
                }}
                placeholder={t('pack.streak.angry')}
                value={text('streak.angry', p.streak.angry)}
              />
            </Flexbox>
          </Flexbox>
        )}
      </PanelBlock>
    </>
  );
}
