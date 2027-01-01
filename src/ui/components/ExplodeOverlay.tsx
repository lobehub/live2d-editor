import { useEffect, useRef } from 'react';

import { prettyId } from '../../core/layers.ts';
import type { RigPart } from '../../core/types.ts';
import {
  EXPLODE_AXIS_HEX,
  EXPLODE_GROUP_HEX,
  pickLabeledStrata,
  projectExplodePoint,
  type ExplodeStratum,
} from '../../render/explode.ts';
import { getLang, partLabel, t } from '../i18n.ts';
import type { ExplodeOverlayFrame } from '../runtime.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';

function stratumTitle(st: ExplodeStratum, byId: Map<string, RigPart>): string {
  const id = st.labelPartId;
  const translated = partLabel(id);
  if (translated !== id) return translated;
  const rp = byId.get(id);
  if (rp) {
    if (getLang() === 'zh' && rp.nameZh) return rp.nameZh;
    if (rp.name && rp.name !== rp.id) return rp.name;
  }
  return prettyId(id);
}

interface LabelPlacement {
  stratum: ExplodeStratum;
  ax: number;
  ay: number;
  lx: number;
  ly: number;
  alignRight: boolean;
  focused: boolean;
  dimmed: boolean;
  pinned: boolean;
}

/**
 * Lightweight, zero-React-re-render 60fps spatial overlay for 3D explode mode.
 * Draws hairline leader lines, de-cluttered stratum callout badges, and the active +X / +Y / +Z axis tip badge.
 */
export function ExplodeOverlay() {
  const studio = useStudio();
  const s = useSnapshot();
  const svgRef = useRef<SVGSVGElement>(null);
  const pillsRef = useRef<HTMLDivElement>(null);
  const axisPillRef = useRef<HTMLDivElement>(null);
  const labelsEnabledRef = useRef(s.explodeLabels);
  const partsByIdRef = useRef<Map<string, RigPart>>(new Map());
  const langRef = useRef(s.lang);

  labelsEnabledRef.current = s.explodeLabels;
  langRef.current = s.lang;

  useEffect(() => {
    const map = new Map<string, RigPart>();
    for (const p of s.model?.rig.parts ?? []) map.set(p.id, p);
    partsByIdRef.current = map;
  }, [s.model, s.modelId]);

  useEffect(() => {
    if (!s.explode || !s.model) return;
    const ns = 'http://www.w3.org/2000/svg';

    const clearDom = () => {
      if (svgRef.current) svgRef.current.replaceChildren();
      if (pillsRef.current) pillsRef.current.replaceChildren();
      if (axisPillRef.current) axisPillRef.current.style.opacity = '0';
    };

    const renderFrame = (frame: ExplodeOverlayFrame | null) => {
      const svg = svgRef.current;
      const pills = pillsRef.current;
      const axisEl = axisPillRef.current;
      if (!svg || !pills || !axisEl) return;
      if (!frame || frame.scene.amount < 0.03) {
        clearDom();
        return;
      }

      const { scene, view, canvasW, canvasH, darkStage, focusId, pinnedId } = frame;
      const axisColor = EXPLODE_AXIS_HEX[scene.axis];

      // 1. Position +X / +Y / +Z axis tip badge cleanly at the end of the 3D spine rail
      const pStart = projectExplodePoint(scene, view, scene.railStart);
      const pEnd = projectExplodePoint(scene, view, scene.railEnd);
      const rdx = pEnd.x - pStart.x;
      const rdy = pEnd.y - pStart.y;
      const rLen = Math.hypot(rdx, rdy) || 1;
      const tipX = Math.max(40, Math.min(canvasW - 48, pEnd.x + (rdx / rLen) * 20));
      const tipY = Math.max(64, Math.min(canvasH - 28, pEnd.y + (rdy / rLen) * 18));
      axisEl.style.opacity = String(Math.min(1, scene.amount * 4.5));
      axisEl.style.transform = `translate3d(${tipX.toFixed(1)}px, ${tipY.toFixed(1)}px, 0) translate(-50%, -50%)`;
      axisEl.style.setProperty('--axis-color', axisColor);
      axisEl.dataset.dark = darkStage ? '1' : '0';
      const axisLabel = `+${scene.axis.toUpperCase()}`;
      if (axisEl.dataset.label !== axisLabel) {
        axisEl.dataset.label = axisLabel;
        axisEl.textContent = axisLabel;
      }

      // 2. Pick strata to label (all key strata when labels toggle is ON, or only the hovered/pinned stratum when OFF)
      const candidates = labelsEnabledRef.current
        ? pickLabeledStrata(scene.strata, focusId, 7)
        : focusId
          ? scene.strata.filter((st) => st.id === focusId)
          : [];

      if (candidates.length === 0) {
        svg.replaceChildren();
        pills.replaceChildren();
        return;
      }

      const desktop = canvasW > 960;
      const safeLeft = desktop ? 344 : 16;
      const safeRight = desktop ? canvasW - 344 : canvasW - 16;
      const safeTop = 68;
      const safeBottom = canvasH - 36;
      const isXAxis = scene.axis === 'x';
      // Place labels on the open side away from the tilted front/back edge, cleanly outside the character silhouette
      const putOnLeft = !isXAxis && scene.rot[6] < -0.15;

      // Measure overall projected silhouette extents so labels align into a clean exterior callout column/rail
      let silMinX = Infinity;
      let silMaxX = -Infinity;
      let silMinY = Infinity;
      let silMaxY = -Infinity;
      for (const st of scene.strata) {
        const b = st.bounds;
        const [sx, sy, sz] = st.shift;
        const tl = projectExplodePoint(scene, view, [b.x + sx, b.y + sy, sz]);
        const br = projectExplodePoint(scene, view, [b.x + b.w + sx, b.y + b.h + sy, sz]);
        silMinX = Math.min(silMinX, tl.x, br.x);
        silMaxX = Math.max(silMaxX, tl.x, br.x);
        silMinY = Math.min(silMinY, tl.y, br.y);
        silMaxY = Math.max(silMaxY, tl.y, br.y);
      }

      const sideColX = putOnLeft
        ? Math.max(safeLeft + 118, Math.min(safeRight - 16, silMinX - 24))
        : Math.min(safeRight - 134, Math.max(safeLeft + 16, silMaxX + 20));
      const topRailY = Math.max(safeTop + 14, Math.min(safeBottom - 40, silMinY - 22));
      const botRailY = Math.min(safeBottom - 16, Math.max(safeTop + 40, silMaxY + 24));

      const placements: LabelPlacement[] = candidates.map((st, idx) => {
        const b = st.bounds;
        const [sx, sy, sz] = st.shift;
        const useBottomX = isXAxis && idx % 2 === 1;
        const anchorPt: [number, number, number] = isXAxis
          ? [b.x + b.w * 0.5 + sx, (useBottomX ? b.y + b.h : b.y) + sy, sz]
          : putOnLeft
            ? [b.x + sx, b.y + b.h * 0.34 + sy, sz]
            : [b.x + b.w + sx, b.y + b.h * 0.34 + sy, sz];
        const a = projectExplodePoint(scene, view, anchorPt);
        const focused = focusId !== null && st.id === focusId;
        const dimmed = focusId !== null && !focused;
        const pinned = pinnedId !== null && st.id === pinnedId;

        if (isXAxis) {
          return {
            stratum: st,
            ax: a.x,
            ay: a.y,
            lx: Math.max(safeLeft + 56, Math.min(safeRight - 56, a.x)),
            ly: useBottomX ? botRailY : topRailY,
            alignRight: false,
            focused,
            dimmed,
            pinned,
          };
        }
        return {
          stratum: st,
          ax: a.x,
          ay: a.y,
          lx: sideColX,
          ly: Math.max(safeTop + 14, Math.min(safeBottom - 16, a.y)),
          alignRight: putOnLeft,
          focused,
          dimmed,
          pinned,
        };
      });

      // Resolve collisions so floating pills never overlap (and top-row X labels clear the floating HUD)
      if (isXAxis) {
        const hudRect = document.querySelector('[data-explode-panel]')?.getBoundingClientRect();
        const topMinX = hudRect && topRailY >= hudRect.top - 16 && topRailY <= hudRect.bottom + 16
          ? Math.max(safeLeft + 56, hudRect.right + 64)
          : safeLeft + 56;
        const topRow = placements.filter((p) => p.ly <= (safeTop + safeBottom) / 2).sort((a, b) => a.lx - b.lx);
        const botRow = placements.filter((p) => p.ly > (safeTop + safeBottom) / 2).sort((a, b) => a.lx - b.lx);
        const spreadRow = (row: LabelPlacement[], minX: number) => {
          const minGapX = 112;
          for (let i = 0; i < row.length; i++) {
            const floor = i === 0 ? minX : row[i - 1].lx + minGapX;
            if (row[i].lx < floor) row[i].lx = floor;
          }
          const rightOverflow = row.length > 0 ? row[row.length - 1].lx - (safeRight - 56) : 0;
          if (rightOverflow > 0) {
            for (const p of row) p.lx = Math.max(minX, p.lx - rightOverflow);
          }
        };
        spreadRow(topRow, topMinX);
        spreadRow(botRow, safeLeft + 56);
      } else {
        placements.sort((a, b) => a.ly - b.ly);
        const minGapY = 28;
        for (let i = 1; i < placements.length; i++) {
          if (placements[i].ly - placements[i - 1].ly < minGapY) {
            placements[i].ly = placements[i - 1].ly + minGapY;
          }
        }
        const overflow = placements[placements.length - 1].ly - (safeBottom - 12);
        if (overflow > 0) {
          for (const p of placements) p.ly -= overflow;
          for (let i = 1; i < placements.length; i++) {
            if (placements[i].ly - placements[i - 1].ly < minGapY) {
              placements[i].ly = placements[i - 1].ly + minGapY;
            }
          }
        }
        for (const p of placements) {
          p.ly = Math.max(safeTop + 12, Math.min(safeBottom - 12, p.ly));
        }
      }

      // 3. Draw crisp SVG leader lines & edge anchor dots
      const svgFrag = document.createDocumentFragment();
      const pillFrag = document.createDocumentFragment();
      const total = scene.strata.length;
      const byId = partsByIdRef.current;
      const pinnedLabel = t('explode.pinned');

      for (const p of placements) {
        const gHex = p.focused ? axisColor : EXPLODE_GROUP_HEX[p.stratum.group];
        const lineAlpha = p.focused ? 0.9 : p.dimmed ? 0.16 : 0.42;

        // Elbow polyline from slice edge anchor to callout pill
        const midX = isXAxis ? p.ax : p.lx + (p.alignRight ? 14 : -14);
        const path = document.createElementNS(ns, 'path');
        const yEnd = p.ly > p.ay ? p.ly - 11 : p.ly + 11;
        const d = isXAxis
          ? `M ${p.ax.toFixed(1)} ${p.ay.toFixed(1)} L ${p.ax.toFixed(1)} ${((p.ay + yEnd) / 2).toFixed(1)} L ${p.lx.toFixed(1)} ${yEnd.toFixed(1)}`
          : `M ${p.ax.toFixed(1)} ${p.ay.toFixed(1)} L ${midX.toFixed(1)} ${p.ly.toFixed(1)} L ${p.lx.toFixed(1)} ${p.ly.toFixed(1)}`;
        path.setAttribute('d', d);
        path.setAttribute('fill', 'none');
        path.setAttribute('stroke', gHex);
        path.setAttribute('stroke-width', p.focused ? '1.4' : '1');
        path.setAttribute('stroke-opacity', String(lineAlpha));
        svgFrag.appendChild(path);

        const dot = document.createElementNS(ns, 'circle');
        dot.setAttribute('cx', p.ax.toFixed(1));
        dot.setAttribute('cy', p.ay.toFixed(1));
        dot.setAttribute('r', p.focused ? '3' : '2.1');
        dot.setAttribute('fill', gHex);
        dot.setAttribute('fill-opacity', String(p.focused ? 1 : p.dimmed ? 0.25 : 0.85));
        svgFrag.appendChild(dot);

        // Floating glass pill
        const pill = document.createElement('div');
        pill.className = styles.explodeCalloutPill;
        if (p.focused) pill.dataset.focused = '';
        if (p.dimmed) pill.dataset.dimmed = '';
        pill.dataset.dark = darkStage ? '1' : '0';
        pill.style.setProperty('--pill-accent', gHex);
        const tx = isXAxis ? '-50%' : p.alignRight ? '-100%' : '0%';
        pill.style.transform = `translate3d(${p.lx.toFixed(1)}px, ${p.ly.toFixed(1)}px, 0) translate(${tx}, -50%)`;

        const swatch = document.createElement('span');
        swatch.className = styles.explodeCalloutDot;
        swatch.style.background = gHex;
        pill.appendChild(swatch);

        const rank = document.createElement('span');
        rank.className = styles.explodeCalloutRank;
        rank.textContent = String(p.stratum.rank).padStart(2, '0');
        pill.appendChild(rank);

        const label = document.createElement('span');
        label.className = styles.explodeCalloutName;
        label.textContent = stratumTitle(p.stratum, byId);
        pill.appendChild(label);

        if (p.stratum.partIds.length > 1) {
          const badge = document.createElement('span');
          badge.className = styles.explodeCalloutCount;
          badge.textContent = `×${p.stratum.partIds.length}`;
          pill.appendChild(badge);
        }

        if (p.pinned) {
          const pin = document.createElement('span');
          pin.className = styles.explodeCalloutPin;
          pin.textContent = `${pinnedLabel} · ${p.stratum.rank}/${total}`;
          pill.appendChild(pin);
        }

        pillFrag.appendChild(pill);
      }

      svg.replaceChildren(svgFrag);
      pills.replaceChildren(pillFrag);
    };

    const unsub = studio.subscribeExplodeFrame(renderFrame);
    return () => {
      unsub();
      clearDom();
    };
  }, [s.explode, s.model, studio]);

  if (!s.explode || !s.model) return null;

  return (
    <div aria-hidden className={styles.explodeOverlay} data-explode-overlay="">
      <svg className={styles.explodeOverlaySvg} ref={svgRef} />
      <div className={styles.explodeOverlayPills} ref={pillsRef} />
      <div className={styles.explodeAxisTip} ref={axisPillRef} style={{ opacity: 0 }} />
    </div>
  );
}
