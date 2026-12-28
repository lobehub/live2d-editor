import { partEffects } from '../core/effects.ts';
import { partAlpha, visibility } from '../core/variants.ts';
import { deformPart, makeCtx, transformPoint } from '../core/deform.ts';
import { blushCenters } from '../core/rig.ts';
import type { Values } from '../core/params.ts';
import type { BlendMode, Rig } from '../core/types.ts';
import { planPasses, shadowOffset, type PassPlan } from './passes.ts';
import { fitViewFor, makeBlushSprite, type DrawOptions, type Explode, type MeshRenderer, type View } from './types.ts';

const VS = `#version 300 es
in vec2 aPos; in vec2 aUv;
uniform vec2 uRes; uniform vec3 uView; uniform vec2 uOff;
uniform vec3 uCenter; uniform mat3 uRot; uniform float uZ; // 3D 拆层: orbit centre + camera distance (z = 0 means flat), rotation, layer depth
out vec2 vUv;
void main(){
  vec2 w2 = aPos + uOff;
  if (uCenter.z > 0.0) {
    vec3 q = uRot * vec3(w2 - uCenter.xy, uZ);
    w2 = uCenter.xy + q.xy / max(1.0 - q.z / uCenter.z, 0.08);
  }
  vec2 p = w2 * uView.x + uView.yz;
  vec2 c = p / uRes * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
  vUv = aUv;
}`;
const FS = `#version 300 es
precision mediump float;
in vec2 vUv; uniform sampler2D uTex; uniform float uAlpha; uniform float uLed; uniform float uSpark; uniform float uCut; uniform float uShadow; out vec4 o;
void main(){
  vec4 c = texture(uTex, vUv);
  if (c.a < uCut) discard; // stencil writers only mark pixels that are really there
  if (uShadow > 0.5) { float sa = c.a * uAlpha; o = vec4(vec3(0.24, 0.19, 0.42) * sa, sa); return; } // bangs cast-shadow tint
  if (uLed > 0.001) { // emissive cyan / lime LED glow (cat ears)
    float cyan = smoothstep(0.34, 0.85, c.b) * smoothstep(0.24, 0.75, c.g);
    float lime = smoothstep(0.42, 0.85, c.g) * (1.0 - smoothstep(0.35, 0.75, c.r * 0.5));
    c.rgb += vec3(0.08, 0.30, 0.45) * cyan * uLed * 0.7;
    c.rgb += vec3(0.20, 0.46, 0.09) * lime * uLed * 0.7;
    c.rgb = min(c.rgb, vec3(1.0));
  }
  if (uSpark > 0.001) {
    float hi = smoothstep(0.62, 0.95, max(c.r, max(c.g, c.b)));
    c.rgb = min(vec3(1.0), c.rgb + vec3(hi * uSpark * 0.14) * c.a); // gentle specular sparkle lift without blowing out iris/skin
  }
  o = c * uAlpha;
}`;
const FS_LINE = `#version 300 es
precision mediump float;
uniform vec4 uColor; out vec4 o;
void main(){ o = uColor; }`;

interface PartGL {
  pos: WebGLBuffer;
  uv: WebGLBuffer;
  idx: WebGLBuffer;
  edges: WebGLBuffer;
  nIdx: number;
  nEdges: number;
  tex: WebGLTexture;
  vao: WebGLVertexArrayObject;
  lineVao: WebGLVertexArrayObject;
  data: Float32Array;
}

/** column-major 3×3 for GLSL: pitch about X applied after yaw about Y */
function rotation({ yaw, pitch }: Explode): Float32Array {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  // R = Rx(pitch) * Ry(yaw), rows: [cy, 0, sy], [sp*sy, cp, -sp*cy], [-cp*sy, sp, cp*cy]
  return new Float32Array([cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy]);
}

export class GLRenderer implements MeshRenderer {
  readonly kind = 'webgl2' as const;
  triangleCount = 0;
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private lineProg: WebGLProgram;
  private rig: Rig | null = null;
  private plan: PassPlan | null = null;
  private gpu = new Map<string, PartGL>();
  private blushTex: WebGLTexture;
  private quadBuf: WebGLBuffer;
  private quadUv: WebGLBuffer;
  private quadVao: WebGLVertexArrayObject;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, stencil: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 not available');
    this.gl = gl;
    this.prog = this.program(VS, FS);
    this.lineProg = this.program(VS, FS_LINE);
    this.blushTex = this.texture(makeBlushSprite());
    this.quadBuf = gl.createBuffer()!;
    this.quadUv = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadUv);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.quadVao);
    this.attrib(this.prog, 'aPos', this.quadBuf);
    this.attrib(this.prog, 'aUv', this.quadUv);
    gl.bindVertexArray(null);
  }

  private program(vs: string, fs: string): WebGLProgram {
    const gl = this.gl;
    const mk = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader error');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, mk(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link error');
    return p;
  }

  private attrib(prog: WebGLProgram, name: string, buf: WebGLBuffer): void {
    const gl = this.gl;
    const loc = gl.getAttribLocation(prog, name);
    if (loc < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  }

  private texture(src: HTMLCanvasElement): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  setRig(rig: Rig | null, textures: Map<string, HTMLCanvasElement>): void {
    const gl = this.gl;
    for (const g of this.gpu.values()) {
      gl.deleteBuffer(g.pos);
      gl.deleteBuffer(g.uv);
      gl.deleteBuffer(g.idx);
      gl.deleteBuffer(g.edges);
      gl.deleteTexture(g.tex);
    }
    this.gpu.clear();
    this.rig = rig;
    this.plan = planPasses(rig?.parts ?? []);
    for (const part of rig?.parts ?? []) {
      const tex = textures.get(part.id);
      if (!tex) continue;
      const m = part.mesh;
      const pos = gl.createBuffer()!;
      const uv = gl.createBuffer()!;
      const idx = gl.createBuffer()!;
      const edges = gl.createBuffer()!;
      const data = new Float32Array(m.vertices);
      gl.bindBuffer(gl.ARRAY_BUFFER, pos);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      const uvs = new Float32Array(m.uvs.length);
      for (let i = 0; i < uvs.length; i += 2) {
        uvs[i] = m.uvs[i] / tex.width;
        uvs[i + 1] = m.uvs[i + 1] / tex.height;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, uv);
      gl.bufferData(gl.ARRAY_BUFFER, uvs, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(m.triangles), gl.STATIC_DRAW);
      const e: number[] = [];
      for (let i = 0; i < m.triangles.length; i += 3) {
        const [a, b, c] = [m.triangles[i], m.triangles[i + 1], m.triangles[i + 2]];
        e.push(a, b, b, c, c, a);
      }
      const vao = gl.createVertexArray()!;
      gl.bindVertexArray(vao);
      this.attrib(this.prog, 'aPos', pos);
      this.attrib(this.prog, 'aUv', uv);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idx);
      const lineVao = gl.createVertexArray()!;
      gl.bindVertexArray(lineVao);
      this.attrib(this.lineProg, 'aPos', pos);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, edges);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(e), gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      this.gpu.set(part.id, { pos, uv, idx, edges, nIdx: m.triangles.length, nEdges: e.length, tex: this.texture(tex), vao, lineVao, data });
    }
  }

  fitView(w: number, h: number): View {
    return fitViewFor(this.rig, w, h);
  }

  render(values: Values, phys: Record<string, number>, opt: DrawOptions): void {
    const gl = this.gl;
    const rig = this.rig;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!rig) return;
    const dpr = window.devicePixelRatio || 1;
    const k = opt.view.scale * dpr;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const fctx = makeCtx(rig, values, phys, { stencil: true });
    this.triangleCount = 0;

    const setView = (p: WebGLProgram) => {
      gl.useProgram(p);
      gl.uniform2f(gl.getUniformLocation(p, 'uRes'), this.canvas.width, this.canvas.height);
      gl.uniform3f(gl.getUniformLocation(p, 'uView'), k, opt.view.tx * dpr, opt.view.ty * dpr);
      gl.uniform3f(gl.getUniformLocation(p, 'uCenter'), cam.cx, cam.cy, cam.d);
      gl.uniformMatrix3fv(gl.getUniformLocation(p, 'uRot'), false, cam.rot);
      gl.uniform1f(gl.getUniformLocation(p, 'uZ'), 0);
    };
    const ex = opt.explode ?? null;
    const zOf = new Map<string, number>();
    const cam = { cx: 0, cy: 0, d: 0, rot: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]) };
    if (ex) {
      const b = rig.layout.bounds;
      cam.cx = b.x + b.w / 2;
      cam.cy = b.y + b.h / 2;
      cam.d = Math.max(b.w, b.h) * 2.6;
      cam.rot = rotation(ex);
      const n = rig.parts.length;
      const spread = b.h * 0.5 * ex.amount;
      // the face plane stays at z = 0 (the pivot of the orbit): the hair behind falls back, the bangs and accessories come forward
      const fi = rig.parts.findIndex((p) => p.id === this.plan!.face);
      const pivot = fi >= 0 ? fi : Math.floor(n / 2);
      rig.parts.forEach((p, i) => zOf.set(p.id, ((i - pivot) / Math.max(1, n - 1)) * spread));
    }

    setView(this.prog);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'uTex'), 0);
    const u = (n: string) => gl.getUniformLocation(this.prog, n);
    const uZLoc = u('uZ');
    const uAlpha = u('uAlpha'), uLed = u('uLed'), uSpark = u('uSpark'), uCut = u('uCut'), uShadow = u('uShadow'), uOff = u('uOff');
    const vis = visibility(values, new Set(rig.parts.map((p) => p.id)));
    const plan = this.plan!;
    const byId = new Map(rig.parts.map((p) => [p.id, p]));
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.uniform2f(uOff, 0, 0);

    const setBlendMode = (mode?: BlendMode) => {
      if (mode === 'multiply') {
        // Exact premultiplied-alpha Multiply over opaque target, leaving transparent background untouched.
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      } else if (mode === 'add') {
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
    };
    setBlendMode('normal');
    const maskWrittenAt = new Map<string, number>();
    let writeSeq = 0;
    let scratchTarget: string | null = null;

    /** Stamp a clipping base part into stencil bit 0x80 without writing color, for arbitrary interleaved clipping masks. */
    const stampScratchMask = (target: (typeof rig.parts)[number]) => {
      const g = this.gpu.get(target.id);
      if (!g) return;
      gl.stencilMask(0x80);
      gl.clearStencil(0);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      gl.uniform1f(uZLoc, zOf.get(target.id) ?? 0);
      deformPart(fctx, target, g.data);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.pos);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, g.data);
      gl.bindVertexArray(g.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, g.tex);
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(gl.ALWAYS, 0x80, 0x80);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
      gl.uniform1f(uLed, 0);
      gl.uniform1f(uSpark, 0);
      gl.uniform1f(uCut, 0.08);
      gl.uniform1f(uShadow, 0);
      gl.uniform2f(uOff, 0, 0);
      gl.uniform1f(uAlpha, 1);
      gl.drawElements(gl.TRIANGLES, g.nIdx, gl.UNSIGNED_SHORT, 0);
      gl.uniform1f(uCut, 0);
      gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
      gl.stencilMask(0xff);
      scratchTarget = target.id;
    };

    /** draw one part with the given stencil mode and blend mode */
    const drawPart = (
      part: (typeof rig.parts)[number],
      alpha: number,
      mode: 'plain' | 'write' | 'clip' | 'shadow',
      ref = 0,
      offset: [number, number] = [0, 0],
      stencilMaskBits = 0x7f,
    ) => {
      const g = this.gpu.get(part.id)!;
      gl.uniform1f(uZLoc, zOf.get(part.id) ?? 0);
      deformPart(fctx, part, g.data);
      gl.bindBuffer(gl.ARRAY_BUFFER, g.pos);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, g.data);
      gl.bindVertexArray(g.vao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, g.tex);
      if (mode === 'write') {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilMask(0x7f);
        gl.stencilFunc(gl.ALWAYS, ref & 0x7f, 0x7f);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
        maskWrittenAt.set(part.id, ++writeSeq);
      } else if (mode === 'clip' || mode === 'shadow') {
        gl.enable(gl.STENCIL_TEST);
        gl.stencilMask(0x00);
        gl.stencilFunc(gl.EQUAL, ref, stencilMaskBits);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
      } else gl.disable(gl.STENCIL_TEST);
      setBlendMode(mode === 'shadow' ? 'normal' : part.blendMode);
      const fx = mode === 'shadow' ? { led: 0, sparkle: 0 } : partEffects(part.id, values);
      gl.uniform1f(uLed, fx.led);
      gl.uniform1f(uSpark, fx.sparkle);
      gl.uniform1f(uCut, mode === 'write' ? 0.08 : 0);
      gl.uniform1f(uShadow, mode === 'shadow' ? 1 : 0);
      gl.uniform2f(uOff, offset[0], offset[1]);
      gl.uniform1f(uAlpha, alpha);
      gl.drawElements(gl.TRIANGLES, g.nIdx, gl.UNSIGNED_SHORT, 0);
      if (part.blendMode && part.blendMode !== 'normal' && mode !== 'shadow') setBlendMode('normal');
      gl.uniform2f(uOff, 0, 0);
      gl.uniform1f(uShadow, 0);
      gl.uniform1f(uCut, 0);
      gl.stencilMask(0xff);
      gl.disable(gl.STENCIL_TEST);
      this.triangleCount += g.nIdx / 3;
    };
    const alphaOf = (part: (typeof rig.parts)[number]) => partAlpha(part.id, values, vis) * (opt.opacity?.get(part.id) ?? 1);
    const skip = (part: (typeof rig.parts)[number], alpha: number) => alpha < 0.003 || !!(opt.solo && opt.solo !== part.id) || opt.hidden.has(part.id) || !this.gpu.has(part.id);

    if (ex) {
      // 3D 拆层: every layer is a plain textured plane at its own depth, drawn back to front in the rotated view
      const depth = (p: (typeof rig.parts)[number]) => {
        const r = cam.rot;
        const x = p.bounds.x + p.bounds.w / 2 - cam.cx;
        const y = p.bounds.y + p.bounds.h / 2 - cam.cy;
        return r[2] * x + r[5] * y + r[8] * (zOf.get(p.id) ?? 0);
      };
      for (const part of [...rig.parts].sort((a, b) => depth(a) - depth(b))) {
        const alpha = alphaOf(part);
        if (!skip(part, alpha)) drawPart(part, alpha, 'plain');
      }
    } else
    for (const part of rig.parts) {
      if (!this.gpu.has(part.id)) continue;
      const alpha = alphaOf(part);
      if (alpha < 0.003 || (opt.solo && opt.solo !== part.id)) continue;
      if (!opt.hidden.has(part.id)) {
        const mRef = plan.maskRef.get(part.id);
        const cRef = plan.clipTo.get(part.id);
        const cTarget = plan.clipTarget.get(part.id);
        if (part.id === plan.face) {
          drawPart(part, alpha, 'write', mRef ?? 3); // the face marks its pixels so the bangs' shadow & face-clipped layers stay on the skin
          // dynamic bangs shadow, right after the face and before the eyes
          const faceW = rig.layout.face.w;
          const off = shadowOffset(values, faceW);
          for (const bid of plan.bangs) {
            const bp = byId.get(bid)!;
            const ba = alphaOf(bp);
            if (!skip(bp, ba)) drawPart(bp, ba * 0.3, 'shadow', mRef ?? 3, off, 0x7f);
          }
        } else if (cTarget !== undefined && (part.clippingId !== undefined || fctx.stencil) && !opt.solo) {
          const targetPart = byId.get(cTarget);
          if (targetPart && !opt.hidden.has(cTarget) && this.gpu.has(cTarget)) {
            if (cRef !== undefined && cRef < 0x80 && maskWrittenAt.get(cTarget) === writeSeq) {
              drawPart(part, alpha, 'clip', cRef, [0, 0], 0x7f);
            } else {
              if (scratchTarget !== cTarget) stampScratchMask(targetPart);
              drawPart(part, alpha, 'clip', 0x80, [0, 0], 0x80);
            }
          }
        } else if (mRef !== undefined && mRef < 0x80) {
          drawPart(part, alpha, 'write', mRef);
        } else {
          drawPart(part, alpha, 'plain');
        }
      }
      if (part.id === 'face' || part.id === 'face_base') {
        const hasDedicatedBlush = rig.parts.some((p) => p.id === 'blush' && !opt.hidden.has('blush') && this.gpu.has('blush'));
        if (!hasDedicatedBlush) {
          gl.uniform1f(uLed, 0);
          gl.uniform1f(uSpark, 0);
          this.blush(fctx, values, uAlpha, part.id === plan.face && !opt.hidden.has(part.id));
        }
      }
    }
    // see-through pass: upper lashes and brows once more over the hair so the expression reads through the bangs
    if (!ex) for (const [id, a] of plan.overlay) {
      if (opt.browOverlay === false && /^brow_[lr]$/i.test(id)) continue;
      const part = byId.get(id)!;
      const alpha = alphaOf(part) * a;
      if (!skip(part, alpha)) drawPart(part, alpha, 'plain');
    }

    if (opt.mesh) {
      setView(this.lineProg);
      const color = gl.getUniformLocation(this.lineProg, 'uColor');
      for (const part of rig.parts) {
        const g = this.gpu.get(part.id);
        if (!g || opt.hidden.has(part.id) || partAlpha(part.id, values) < 0.003 || (opt.solo && opt.solo !== part.id)) continue;
        if (part.id.startsWith('eye') || part.id === 'mouth') gl.uniform4f(color, 0.2, 0.9, 0.65, 0.8);
        else gl.uniform4f(color, 1, 0.35, 0.65, 0.6);
        gl.uniform1f(gl.getUniformLocation(this.lineProg, 'uZ'), zOf.get(part.id) ?? 0);
        gl.bindVertexArray(g.lineVao);
        gl.drawElements(gl.LINES, g.nEdges, gl.UNSIGNED_SHORT, 0);
      }
    }
    gl.bindVertexArray(null);
  }

  private blush(fctx: ReturnType<typeof makeCtx>, v: Values, uAlpha: WebGLUniformLocation | null, clipFace = false): void {
    const extra = Math.max(0, (v.ParamCheek ?? 0) - 0.2);
    const rig = fctx.rig;
    const face = rig.parts.find((p) => p.id === 'face' || p.id === 'face_base');
    if (!face || extra <= 0.01) return;
    const gl = this.gl;
    const { centers, radius: r } = blushCenters(rig, face.bounds);
    gl.bindVertexArray(this.quadVao);
    gl.bindTexture(gl.TEXTURE_2D, this.blushTex);
    gl.uniform1f(uAlpha, Math.min(0.5, extra * 0.9));
    if (clipFace) {
      gl.enable(gl.STENCIL_TEST);
      gl.stencilMask(0x00);
      gl.stencilFunc(gl.EQUAL, 3, 0x7f);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    }
    for (const [cx, cy] of centers) {
      const p = transformPoint(fctx, face, cx, cy);
      const q = new Float32Array([p[0] - r, p[1] - r, p[0] + r, p[1] - r, p[0] - r, p[1] + r, p[0] + r, p[1] + r]);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, q, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    if (clipFace) {
      gl.stencilMask(0xff);
      gl.disable(gl.STENCIL_TEST);
    }
    gl.uniform1f(uAlpha, 1);
  }
}
