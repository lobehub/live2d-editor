import { RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  EXPLODE_AXIS_HEX,
  explodeCameraPreset,
  explodeRotation,
  projectGizmoPoles,
  type ExplodeViewPole,
  type GizmoPoleState,
} from '../../render/explode.ts';
import { t } from '../i18n.ts';
import type { ExplodeOverlayFrame } from '../runtime.ts';
import { useSnapshot, useStudio } from '../store.tsx';
import { styles } from '../styles.ts';

const GIZMO_RADIUS = 38;
const POLE_R_POS = 10.5;
const POLE_R_NEG = 7.6;

/**
 * Blender / Cinema 4D style interactive 3D Viewport Orientation Gizmo.
 * - Rotates live at 60fps in sync with the 3D stage camera
 * - Click any of the 6 axis poles (+X / -X / +Y / -Y / +Z / -Z) to snap smoothly to that view (click again to flip to opposite side)
 * - Drag anywhere on the sphere to freely orbit the 3D stage camera
 */
export function ExplodeGizmo() {
  const studio = useStudio();
  const s = useSnapshot();
  const svgRef = useRef<SVGSVGElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [hoveredPole, setHoveredPole] = useState<ExplodeViewPole | null>(null);
  const [dragging, setDragging] = useState(false);
  const hoveredRef = useRef<ExplodeViewPole | null>(null);
  const activeViewRef = useRef<ExplodeViewPole | null>(s.explodeView);
  const darkStageRef = useRef(s.stageBg === 'dark' || (s.stageBg === 'grid' && s.theme === 'dark'));
  const polesRef = useRef<GizmoPoleState[]>([]);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    hitPole: ExplodeViewPole | null;
  } | null>(null);

  hoveredRef.current = hoveredPole;
  activeViewRef.current = s.explodeView;
  darkStageRef.current = s.stageBg === 'dark' || (s.stageBg === 'grid' && s.theme === 'dark');

  useEffect(() => {
    if (!s.explode || !s.model) return;
    const ns = 'http://www.w3.org/2000/svg';

    const drawGizmo = (rot: Float32Array, darkStage: boolean) => {
      const svg = svgRef.current;
      if (!svg) return;
      const poles = projectGizmoPoles(rot);
      polesRef.current = poles;
      const frag = document.createDocumentFragment();
      const hov = hoveredRef.current;
      const act = activeViewRef.current;

      // Subtle center origin dot
      const drawOrigin = () => {
        const c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', '0');
        c.setAttribute('cy', '0');
        c.setAttribute('r', '2.5');
        c.setAttribute('fill', darkStage ? 'rgba(226,232,240,0.45)' : 'rgba(30,41,59,0.38)');
        frag.appendChild(c);
      };

      let originDrawn = false;
      for (const p of poles) {
        if (!originDrawn && p.z >= 0) {
          drawOrigin();
          originDrawn = true;
        }
        const px = p.x * GIZMO_RADIUS;
        const py = p.y * GIZMO_RADIUS;
        const hex = EXPLODE_AXIS_HEX[p.axis];
        const isHov = hov === p.pole;
        const isAct = act === p.pole;
        const depthAlpha = Math.max(0.32, Math.min(1, 0.56 + p.z * 0.44));

        // Axis rod from origin to positive pole (and faint guide stem to hovered/front negative pole)
        if (p.positive || isHov || isAct) {
          const rod = document.createElementNS(ns, 'line');
          rod.setAttribute('x1', '0');
          rod.setAttribute('y1', '0');
          rod.setAttribute('x2', px.toFixed(2));
          rod.setAttribute('y2', py.toFixed(2));
          rod.setAttribute('stroke', hex);
          rod.setAttribute('stroke-width', p.positive ? (isHov || isAct ? '2.8' : '2.2') : '1.2');
          rod.setAttribute('stroke-linecap', 'round');
          rod.setAttribute('stroke-opacity', String(p.positive ? depthAlpha * 0.92 : 0.42));
          if (!p.positive) rod.setAttribute('stroke-dasharray', '2.5 2.5');
          frag.appendChild(rod);
        }

        // Pole sphere node
        const g = document.createElementNS(ns, 'g');
        g.setAttribute('data-gizmo-pole', p.pole);
        g.style.cursor = 'pointer';

        const r = (p.positive ? POLE_R_POS : POLE_R_NEG) * (isHov ? 1.15 : 1);

        // Active / hover outer halo ring
        if (isAct || isHov) {
          const ring = document.createElementNS(ns, 'circle');
          ring.setAttribute('cx', px.toFixed(2));
          ring.setAttribute('cy', py.toFixed(2));
          ring.setAttribute('r', (r + 3).toFixed(2));
          ring.setAttribute('fill', 'none');
          ring.setAttribute('stroke', hex);
          ring.setAttribute('stroke-width', isAct ? '1.6' : '1.2');
          ring.setAttribute('stroke-opacity', isAct ? '0.92' : '0.62');
          g.appendChild(ring);
        }

        const circle = document.createElementNS(ns, 'circle');
        circle.setAttribute('cx', px.toFixed(2));
        circle.setAttribute('cy', py.toFixed(2));
        circle.setAttribute('r', r.toFixed(2));
        if (p.positive) {
          circle.setAttribute('fill', hex);
          circle.setAttribute('fill-opacity', String(depthAlpha));
          circle.setAttribute('stroke', darkStage ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.65)');
          circle.setAttribute('stroke-width', '1');
        } else {
          circle.setAttribute('fill', darkStage ? 'rgba(15,20,32,0.82)' : 'rgba(255,255,255,0.88)');
          circle.setAttribute('fill-opacity', String(Math.max(0.42, depthAlpha)));
          circle.setAttribute('stroke', hex);
          circle.setAttribute('stroke-width', isHov || isAct ? '2' : '1.5');
          circle.setAttribute('stroke-opacity', String(Math.max(0.45, depthAlpha)));
        }
        g.appendChild(circle);

        // Axis label text inside sphere (always on positive poles; on negative poles when hovered, active, or front-facing)
        if (p.positive || isHov || isAct || p.z > 0.15) {
          const text = document.createElementNS(ns, 'text');
          text.setAttribute('x', px.toFixed(2));
          text.setAttribute('y', (py + 0.6).toFixed(2));
          text.setAttribute('text-anchor', 'middle');
          text.setAttribute('dominant-baseline', 'central');
          text.setAttribute('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');
          text.setAttribute('font-size', p.positive ? '10.5' : '7.5');
          text.setAttribute('font-weight', '700');
          text.setAttribute('fill', p.positive ? '#0b101b' : hex);
          text.setAttribute('fill-opacity', String(p.positive ? Math.max(0.75, depthAlpha) : Math.max(0.7, depthAlpha)));
          text.style.pointerEvents = 'none';
          text.textContent = p.label;
          g.appendChild(text);
        }

        frag.appendChild(g);
      }
      if (!originDrawn) drawOrigin();

      svg.replaceChildren(frag);
      if (rootRef.current) rootRef.current.dataset.dark = darkStage ? '1' : '0';
    };

    // Paint initial frame immediately before first rAF
    const initAngles = explodeCameraPreset(s.explodeAxis, s.explodePreset ?? 'perspective');
    drawGizmo(explodeRotation(initAngles.yaw, initAngles.pitch), darkStageRef.current);

    const onFrame = (frame: ExplodeOverlayFrame | null) => {
      if (!frame) return;
      drawGizmo(frame.scene.rot, frame.darkStage);
    };
    const unsub = studio.subscribeExplodeFrame(onFrame);
    return () => unsub();
  }, [s.explode, s.model, studio]);

  if (!s.explode || !s.model) return null;

  /** Hit-test the frontmost axis pole under client (x, y) in SVG coordinates. */
  const hitPoleAt = (clientX: number, clientY: number): ExplodeViewPole | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * 116 - 58;
    const sy = ((clientY - rect.top) / rect.height) * 116 - 58;
    const poles = polesRef.current;
    // Check front-to-back (poles array is sorted back-to-front)
    for (let i = poles.length - 1; i >= 0; i--) {
      const p = poles[i];
      const px = p.x * GIZMO_RADIUS;
      const py = p.y * GIZMO_RADIUS;
      const hitR = (p.positive ? POLE_R_POS : POLE_R_NEG) + 4;
      if (Math.hypot(sx - px, sy - py) <= hitR) return p.pole;
    }
    return null;
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    const hitPole = hitPoleAt(e.clientX, e.clientY);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      hitPole,
    };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) >= 4) {
        drag.moved = true;
      }
      if (drag.moved) {
        studio.orbitExplodeBy(dx * 0.012, dy * 0.012);
      }
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      return;
    }
    const pole = hitPoleAt(e.clientX, e.clientY);
    if (pole !== hoveredRef.current) setHoveredPole(pole);
  };

  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!drag.moved && drag.hitPole) {
      studio.snapExplodeView(drag.hitPole);
    }
  };

  const onPointerLeave = () => {
    if (!dragRef.current) setHoveredPole(null);
  };

  const statusPole = hoveredPole ?? s.explodeView;
  const statusColor = statusPole ? EXPLODE_AXIS_HEX[statusPole[1] as 'x' | 'y' | 'z'] : undefined;
  const statusText = statusPole
    ? t(`explode.view.${statusPole}`)
    : t('explode.gizmo.hint');

  return (
    <div
      className={styles.explodeGizmo}
      data-dark={darkStageRef.current ? '1' : '0'}
      data-dragging={dragging ? '' : undefined}
      data-testid="explode-gizmo"
      onPointerDown={(e) => e.stopPropagation()}
      ref={rootRef}
    >
      <div className={styles.explodeGizmoDial}>
        <svg
          aria-label={t('explode.gizmo.label')}
          className={styles.explodeGizmoSvg}
          onPointerCancel={onPointerUp}
          onPointerDown={onPointerDown}
          onPointerLeave={onPointerLeave}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          ref={svgRef}
          role="application"
          viewBox="-58 -58 116 116"
        />
      </div>
      <div className={styles.explodeGizmoBar}>
        {statusColor && <span className={styles.explodeAxisDot} style={{ background: statusColor }} />}
        <span className={styles.explodeGizmoStatus}>{statusText}</span>
        {s.explodePreset !== 'perspective' && (
          <button
            aria-label={t('explode.reset')}
            className={styles.explodeGizmoReset}
            data-testid="explode-gizmo-reset"
            onClick={studio.resetOrbit}
            title={t('explode.reset')}
            type="button"
          >
            <RotateCcw size={11} />
          </button>
        )}
      </div>
    </div>
  );
}
