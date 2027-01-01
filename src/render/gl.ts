import { partEffects } from '../core/effects.ts';
import { partAlpha, visibility } from '../core/variants.ts';
import { deformPart, makeCtx, transformPoint } from '../core/deform.ts';
import { blushCenters } from '../core/rig.ts';
import type { Values } from '../core/params.ts';
import type { BlendMode, Rig } from '../core/types.ts';
import {
  buildExplodeScene,
  EXPLODE_AXIS_RGB,
  EXPLODE_GROUP_RGB,
  sortExplodeStrata,
  type ExplodeScene,
  type ExplodeStratum,
  type ExplodeVec3,
} from './explode.ts';
import { planPasses, shadowOffset, type PassPlan } from './passes.ts';
import { fitViewFor, makeBlushSprite, type DrawOptions, type MeshRenderer, type View } from './types.ts';

const VS = `#version 300 es
in vec2 aPos; in vec2 aUv;
uniform vec2 uRes; uniform vec3 uView; uniform vec2 uOff;
uniform vec3 uCenter; uniform mat3 uRot; uniform vec3 uShift; uniform float uZoom;
out vec2 vUv;
void main(){
  vec2 w2 = aPos + uOff;
  if (uCenter.z > 0.0) {
    vec3 q = uRot * (vec3(w2 - uCenter.xy, 0.0) + uShift);
    w2 = uCenter.xy + q.xy / max(1.0 - q.z / uCenter.z, 0.08) * uZoom;
  }
  vec2 p = w2 * uView.x + uView.yz;
  vec2 c = p / uRes * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
  vUv = aUv;
}`;

const FS = `#version 300 es
precision mediump float;
in vec2 vUv; uniform sampler2D uTex; uniform float uAlpha; uniform float uLed; uniform float uSpark; uniform float uCut; uniform float uShadow; uniform float uDepthFade; uniform vec3 uDepthColor; out vec4 o;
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
  if (uDepthFade > 0.001) {
    c.rgb = mix(c.rgb, uDepthColor * c.a, uDepthFade);
  }
  o = c * uAlpha;
}`;

const FS_LINE = `#version 300 es
precision mediump float;
uniform vec4 uColor; out vec4 o;
void main(){ o = uColor; }`;

/** Frosted architectural glass slice plate with screen-space hairline border and precision corner brackets. */
const FS_PLATE = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uAspect;
uniform vec4 uFill;
uniform vec4 uBorder;
uniform vec4 uAccent;
uniform float uFocus;
out vec4 o;
void main(){
  vec2 edge = min(vUv, 1.0 - vUv);
  vec2 fw = max(fwidth(vUv), vec2(1e-5));
  vec2 px = edge / fw;
  float dPx = min(px.x, px.y);

  float inside = smoothstep(0.0, 1.0, dPx);
  float bw = uFocus > 0.5 ? 1.8 : 1.15;
  float borderMask = (1.0 - smoothstep(bw - 0.5, bw + 0.6, dPx)) * inside;
  float rimWidth = uFocus > 0.5 ? 15.0 : 6.0;
  float innerRim = (1.0 - smoothstep(0.0, rimWidth, dPx)) * inside;

  vec2 cornerUv = edge * uAspect;
  float bracketLen = uFocus > 0.5 ? 0.15 : 0.105;
  float bracketThick = uFocus > 0.5 ? 2.4 : 1.8;
  float onEdgeX = 1.0 - smoothstep(bracketThick - 0.5, bracketThick + 0.6, px.y);
  float onEdgeY = 1.0 - smoothstep(bracketThick - 0.5, bracketThick + 0.6, px.x);
  float cornerMask = clamp(max(step(cornerUv.x, bracketLen) * onEdgeX, step(cornerUv.y, bracketLen) * onEdgeY), 0.0, 1.0) * inside;

  float sheen = exp(-pow((vUv.x * 0.72 + vUv.y * 0.45 - 0.36) * 3.6, 2.0)) * 0.48;
  float topLight = (1.0 - smoothstep(0.0, 2.1, px.y)) * smoothstep(0.0, 0.22, vUv.x) * (1.0 - smoothstep(0.78, 1.0, vUv.x));

  float fillAlpha = uFill.a * (1.0 + sheen * 0.6) + innerRim * (uFocus > 0.5 ? 0.11 : 0.022);
  vec3 col = mix(uFill.rgb, uAccent.rgb, innerRim * (uFocus > 0.5 ? 0.52 : 0.14));
  float a = fillAlpha * inside;

  float ba = uBorder.a * borderMask;
  col = mix(col, uBorder.rgb, ba / max(a + ba - a * ba, 1e-4));
  a = a + ba * (1.0 - a);

  float ta = topLight * (uFocus > 0.5 ? 0.36 : 0.14);
  col = mix(col, vec3(1.0), ta / max(a + ta - a * ta, 1e-4));
  a = a + ta * (1.0 - a);

  float ca = uAccent.a * cornerMask;
  col = mix(col, uAccent.rgb, ca / max(a + ca - a * ca, 1e-4));
  a = a + ca * (1.0 - a);

  o = vec4(col * a, a);
}`;

const VS_LINE3D = `#version 300 es
in vec3 aPos3; in vec4 aColor;
uniform vec2 uRes; uniform vec3 uView;
uniform vec3 uCenter; uniform mat3 uRot; uniform float uZoom;
out vec4 vColor;
void main(){
  vec3 q = uRot * vec3(aPos3.xy - uCenter.xy, aPos3.z);
  vec2 w2 = uCenter.xy + q.xy / max(1.0 - q.z / uCenter.z, 0.08) * uZoom;
  vec2 p = w2 * uView.x + uView.yz;
  vec2 c = p / uRes * 2.0 - 1.0;
  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);
  vColor = aColor;
}`;

const FS_LINE3D = `#version 300 es
precision mediump float;
in vec4 vColor; out vec4 o;
void main(){ o = vec4(vColor.rgb * vColor.a, vColor.a); }`;

interface PartGL {
  pos: WebGLBuffer;
  uv: WebGLBuffer;
  idx: WebGLBuffer;
  edges: WebGLBuffer;
  nIdx: number;
  nEdges: number;
  tex: WebGLTexture;
  texSrc: HTMLCanvasElement;
  vao: WebGLVertexArrayObject;
  lineVao: WebGLVertexArrayObject;
  data: Float32Array;
}

interface MainUniforms {
  uRes: WebGLUniformLocation | null;
  uView: WebGLUniformLocation | null;
  uOff: WebGLUniformLocation | null;
  uCenter: WebGLUniformLocation | null;
  uRot: WebGLUniformLocation | null;
  uShift: WebGLUniformLocation | null;
  uZoom: WebGLUniformLocation | null;
  uTex: WebGLUniformLocation | null;
  uAlpha: WebGLUniformLocation | null;
  uLed: WebGLUniformLocation | null;
  uSpark: WebGLUniformLocation | null;
  uCut: WebGLUniformLocation | null;
  uShadow: WebGLUniformLocation | null;
  uDepthFade: WebGLUniformLocation | null;
  uDepthColor: WebGLUniformLocation | null;
}

interface LineUniforms {
  uRes: WebGLUniformLocation | null;
  uView: WebGLUniformLocation | null;
  uOff: WebGLUniformLocation | null;
  uCenter: WebGLUniformLocation | null;
  uRot: WebGLUniformLocation | null;
  uShift: WebGLUniformLocation | null;
  uZoom: WebGLUniformLocation | null;
  uColor: WebGLUniformLocation | null;
}

interface PlateUniforms {
  uRes: WebGLUniformLocation | null;
  uView: WebGLUniformLocation | null;
  uOff: WebGLUniformLocation | null;
  uCenter: WebGLUniformLocation | null;
  uRot: WebGLUniformLocation | null;
  uShift: WebGLUniformLocation | null;
  uZoom: WebGLUniformLocation | null;
  uAspect: WebGLUniformLocation | null;
  uFill: WebGLUniformLocation | null;
  uBorder: WebGLUniformLocation | null;
  uAccent: WebGLUniformLocation | null;
  uFocus: WebGLUniformLocation | null;
}

interface Line3DUniforms {
  uRes: WebGLUniformLocation | null;
  uView: WebGLUniformLocation | null;
  uCenter: WebGLUniformLocation | null;
  uRot: WebGLUniformLocation | null;
  uZoom: WebGLUniformLocation | null;
}

const IDENTITY_ROT = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
const ZERO_SHIFT: ExplodeVec3 = [0, 0, 0];

export class GLRenderer implements MeshRenderer {
  readonly kind = 'webgl2' as const;
  triangleCount = 0;
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private lineProg: WebGLProgram;
  private plateProg: WebGLProgram;
  private line3dProg: WebGLProgram;
  private uMain: MainUniforms;
  private uLine: LineUniforms;
  private uPlate: PlateUniforms;
  private uLine3d: Line3DUniforms;
  private rig: Rig | null = null;
  private plan: PassPlan | null = null;
  private gpu = new Map<string, PartGL>();
  private byId = new Map<string, Rig['parts'][number]>();
  private partIds = new Set<string>();
  private hasBlushPart = false;
  private maskWrittenAt = new Map<string, number>();
  private blushTex: WebGLTexture;
  private quadBuf: WebGLBuffer;
  private quadUv: WebGLBuffer;
  private quadVao: WebGLVertexArrayObject;
  private plateVao: WebGLVertexArrayObject;
  private line3dBuf: WebGLBuffer;
  private line3dVao: WebGLVertexArrayObject;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, stencil: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL2 not available');
    this.gl = gl;
    this.prog = this.program(VS, FS);
    this.lineProg = this.program(VS, FS_LINE);
    this.plateProg = this.program(VS, FS_PLATE);
    this.line3dProg = this.program(VS_LINE3D, FS_LINE3D);
    this.uMain = {
      uRes: gl.getUniformLocation(this.prog, 'uRes'),
      uView: gl.getUniformLocation(this.prog, 'uView'),
      uOff: gl.getUniformLocation(this.prog, 'uOff'),
      uCenter: gl.getUniformLocation(this.prog, 'uCenter'),
      uRot: gl.getUniformLocation(this.prog, 'uRot'),
      uShift: gl.getUniformLocation(this.prog, 'uShift'),
      uZoom: gl.getUniformLocation(this.prog, 'uZoom'),
      uTex: gl.getUniformLocation(this.prog, 'uTex'),
      uAlpha: gl.getUniformLocation(this.prog, 'uAlpha'),
      uLed: gl.getUniformLocation(this.prog, 'uLed'),
      uSpark: gl.getUniformLocation(this.prog, 'uSpark'),
      uCut: gl.getUniformLocation(this.prog, 'uCut'),
      uShadow: gl.getUniformLocation(this.prog, 'uShadow'),
      uDepthFade: gl.getUniformLocation(this.prog, 'uDepthFade'),
      uDepthColor: gl.getUniformLocation(this.prog, 'uDepthColor'),
    };
    this.uLine = {
      uRes: gl.getUniformLocation(this.lineProg, 'uRes'),
      uView: gl.getUniformLocation(this.lineProg, 'uView'),
      uOff: gl.getUniformLocation(this.lineProg, 'uOff'),
      uCenter: gl.getUniformLocation(this.lineProg, 'uCenter'),
      uRot: gl.getUniformLocation(this.lineProg, 'uRot'),
      uShift: gl.getUniformLocation(this.lineProg, 'uShift'),
      uZoom: gl.getUniformLocation(this.lineProg, 'uZoom'),
      uColor: gl.getUniformLocation(this.lineProg, 'uColor'),
    };
    this.uPlate = {
      uRes: gl.getUniformLocation(this.plateProg, 'uRes'),
      uView: gl.getUniformLocation(this.plateProg, 'uView'),
      uOff: gl.getUniformLocation(this.plateProg, 'uOff'),
      uCenter: gl.getUniformLocation(this.plateProg, 'uCenter'),
      uRot: gl.getUniformLocation(this.plateProg, 'uRot'),
      uShift: gl.getUniformLocation(this.plateProg, 'uShift'),
      uZoom: gl.getUniformLocation(this.plateProg, 'uZoom'),
      uAspect: gl.getUniformLocation(this.plateProg, 'uAspect'),
      uFill: gl.getUniformLocation(this.plateProg, 'uFill'),
      uBorder: gl.getUniformLocation(this.plateProg, 'uBorder'),
      uAccent: gl.getUniformLocation(this.plateProg, 'uAccent'),
      uFocus: gl.getUniformLocation(this.plateProg, 'uFocus'),
    };
    this.uLine3d = {
      uRes: gl.getUniformLocation(this.line3dProg, 'uRes'),
      uView: gl.getUniformLocation(this.line3dProg, 'uView'),
      uCenter: gl.getUniformLocation(this.line3dProg, 'uCenter'),
      uRot: gl.getUniformLocation(this.line3dProg, 'uRot'),
      uZoom: gl.getUniformLocation(this.line3dProg, 'uZoom'),
    };

    this.blushTex = this.texture(makeBlushSprite());
    this.quadBuf = gl.createBuffer()!;
    this.quadUv = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadUv);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);

    this.quadVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.quadVao);
    this.attrib(this.prog, 'aPos', this.quadBuf);
    this.attrib(this.prog, 'aUv', this.quadUv);

    this.plateVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.plateVao);
    this.attrib(this.plateProg, 'aPos', this.quadBuf);
    this.attrib(this.plateProg, 'aUv', this.quadUv);

    this.line3dBuf = gl.createBuffer()!;
    this.line3dVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.line3dVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.line3dBuf);
    const locPos3 = gl.getAttribLocation(this.line3dProg, 'aPos3');
    const locCol = gl.getAttribLocation(this.line3dProg, 'aColor');
    const stride = 7 * 4;
    if (locPos3 >= 0) {
      gl.enableVertexAttribArray(locPos3);
      gl.vertexAttribPointer(locPos3, 3, gl.FLOAT, false, stride, 0);
    }
    if (locCol >= 0) {
      gl.enableVertexAttribArray(locCol);
      gl.vertexAttribPointer(locCol, 4, gl.FLOAT, false, stride, 3 * 4);
    }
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
    // Retain existing WebGLTextures for unchanged HTMLCanvasElement references across version switches / edits.
    const reusable = new Map<HTMLCanvasElement, WebGLTexture>();
    for (const g of this.gpu.values()) {
      gl.deleteBuffer(g.pos);
      gl.deleteBuffer(g.uv);
      gl.deleteBuffer(g.idx);
      gl.deleteBuffer(g.edges);
      gl.deleteVertexArray(g.vao);
      gl.deleteVertexArray(g.lineVao);
      if (!reusable.has(g.texSrc)) reusable.set(g.texSrc, g.tex);
      else gl.deleteTexture(g.tex);
    }
    this.gpu.clear();
    this.rig = rig;
    this.plan = planPasses(rig?.parts ?? []);
    this.byId.clear();
    this.partIds.clear();
    this.hasBlushPart = false;
    for (const part of rig?.parts ?? []) {
      this.byId.set(part.id, part);
      this.partIds.add(part.id);
      if (part.id === 'blush') this.hasBlushPart = true;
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
      const glTex = reusable.get(tex);
      if (glTex) reusable.delete(tex);
      this.gpu.set(part.id, { pos, uv, idx, edges, nIdx: m.triangles.length, nEdges: e.length, tex: glTex ?? this.texture(tex), texSrc: tex, vao, lineVao, data });
    }
    for (const staleTex of reusable.values()) gl.deleteTexture(staleTex);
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
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const fctx = makeCtx(rig, values, phys, { stencil: true });
    this.triangleCount = 0;

    const plan = this.plan!;
    const ex = opt.explode ?? null;
    const scene: ExplodeScene | null = ex ? buildExplodeScene(rig, plan, ex, opt.hidden, opt.solo) : null;
    const cam = scene
      ? { cx: scene.cx, cy: scene.cy, d: scene.dist, rot: scene.rot, zoom: scene.zoom }
      : { cx: 0, cy: 0, d: 0, rot: IDENTITY_ROT, zoom: 1 };

    const setView = (
      p: WebGLProgram,
      loc: Pick<MainUniforms, 'uRes' | 'uView' | 'uCenter' | 'uRot' | 'uShift' | 'uZoom'>,
    ) => {
      gl.useProgram(p);
      gl.uniform2f(loc.uRes, this.canvas.width, this.canvas.height);
      gl.uniform3f(loc.uView, k, opt.view.tx * dpr, opt.view.ty * dpr);
      gl.uniform3f(loc.uCenter, cam.cx, cam.cy, cam.d);
      gl.uniformMatrix3fv(loc.uRot, false, cam.rot);
      gl.uniform3f(loc.uShift, 0, 0, 0);
      gl.uniform1f(loc.uZoom, cam.zoom);
    };

    const setMainState = () => {
      setView(this.prog, this.uMain);
      gl.uniform1i(this.uMain.uTex, 0);
      gl.uniform2f(this.uMain.uOff, 0, 0);
      gl.uniform1f(this.uMain.uDepthFade, 0);
      if (ex?.darkStage === false) gl.uniform3f(this.uMain.uDepthColor, 0.86, 0.89, 0.96);
      else gl.uniform3f(this.uMain.uDepthColor, 0.06, 0.08, 0.14);
    };

    const { uShift, uAlpha, uLed, uSpark, uCut, uShadow, uOff, uDepthFade } = this.uMain;
    const vis = visibility(values, this.partIds);
    const byId = this.byId;
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);

    const setBlendMode = (mode?: BlendMode) => {
      if (mode === 'multiply') {
        gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      } else if (mode === 'add') {
        gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      } else {
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
    };
    setBlendMode('normal');
    const maskWrittenAt = this.maskWrittenAt;
    maskWrittenAt.clear();
    let writeSeq = 0;
    let scratchTarget: string | null = null;
    let scratchShiftKey = '';

    /** Stamp a clipping base part into stencil bit 0x80 without writing color, for arbitrary interleaved clipping masks. */
    const stampScratchMask = (target: (typeof rig.parts)[number], shift: ExplodeVec3 = ZERO_SHIFT) => {
      const g = this.gpu.get(target.id);
      if (!g) return;
      gl.stencilMask(0x80);
      gl.clearStencil(0);
      gl.clear(gl.STENCIL_BUFFER_BIT);
      gl.colorMask(false, false, false, false);
      gl.uniform3f(uShift, shift[0], shift[1], shift[2]);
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
      gl.uniform1f(uDepthFade, 0);
      gl.uniform2f(uOff, 0, 0);
      gl.uniform1f(uAlpha, 1);
      gl.drawElements(gl.TRIANGLES, g.nIdx, gl.UNSIGNED_SHORT, 0);
      gl.uniform1f(uCut, 0);
      gl.disable(gl.STENCIL_TEST);
      gl.colorMask(true, true, true, true);
      gl.stencilMask(0xff);
      scratchTarget = target.id;
      scratchShiftKey = `${shift[0].toFixed(2)},${shift[1].toFixed(2)},${shift[2].toFixed(2)}`;
    };

    /** draw one part with the given stencil mode, blend mode, and optional 3D shift + depth fade */
    const drawPart = (
      part: (typeof rig.parts)[number],
      alpha: number,
      mode: 'plain' | 'write' | 'clip' | 'shadow',
      ref = 0,
      offset: [number, number] = [0, 0],
      stencilMaskBits = 0x7f,
      shift: ExplodeVec3 = ZERO_SHIFT,
      depthFade = 0,
    ) => {
      const g = this.gpu.get(part.id)!;
      gl.uniform3f(uShift, shift[0], shift[1], shift[2]);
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
      gl.uniform1f(uDepthFade, depthFade);
      gl.uniform2f(uOff, offset[0], offset[1]);
      gl.uniform1f(uAlpha, alpha);
      gl.drawElements(gl.TRIANGLES, g.nIdx, gl.UNSIGNED_SHORT, 0);
      if (part.blendMode && part.blendMode !== 'normal' && mode !== 'shadow') setBlendMode('normal');
      gl.uniform2f(uOff, 0, 0);
      gl.uniform1f(uShadow, 0);
      gl.uniform1f(uCut, 0);
      gl.uniform1f(uDepthFade, 0);
      gl.stencilMask(0xff);
      gl.disable(gl.STENCIL_TEST);
      this.triangleCount += g.nIdx / 3;
    };

    const alphaOf = (part: (typeof rig.parts)[number]) => partAlpha(part.id, values, vis) * (opt.opacity?.get(part.id) ?? 1);
    const skip = (part: (typeof rig.parts)[number], alpha: number) =>
      alpha < 0.003 || !!(opt.solo && opt.solo !== part.id) || opt.hidden.has(part.id) || !this.gpu.has(part.id);

    if (ex && scene) {
      const darkStage = ex.darkStage !== false;
      const showGuides = ex.guides !== false;
      const focusId = ex.focusStratum ?? null;
      const orderedStrata = sortExplodeStrata(scene);
      const frontFacing = scene.viewDir[2] >= 0;

      // 1. Background 3D spatial guides (pivot reference frame + active axis spine rail + stratum ticks + XYZ triad)
      if (showGuides && scene.amount > 0.005) {
        this.drawExplodeGuides(scene, k, opt.view.tx * dpr, opt.view.ty * dpr, darkStage, focusId);
      }

      // 2. Strata drawn in exact parallel-plane painter's order (back to front)
      for (const stratum of orderedStrata) {
        const isFocused = focusId !== null && stratum.id === focusId;
        const isDimmed = focusId !== null && !isFocused;

        // Draw translucent frosted glass slice plate behind this stratum's parts
        if (showGuides && scene.amount > 0.015) {
          this.drawSlicePlate(stratum, scene, k, opt.view.tx * dpr, opt.view.ty * dpr, darkStage, isFocused ? 1 : isDimmed ? -1 : 0);
        }

        // Draw parts belonging to this stratum (preserving stencil clipping masks in 3D!)
        setMainState();
        const orderedIds = frontFacing ? stratum.partIds : [...stratum.partIds].reverse();
        for (const pid of orderedIds) {
          const part = byId.get(pid);
          if (!part) continue;
          const baseAlpha = alphaOf(part);
          if (skip(part, baseAlpha)) continue;

          const shift = scene.shiftOf.get(part.id) ?? stratum.shift;
          const depthNorm = scene.depthNormOf.get(part.id) ?? 0.5;
          // Subtle atmospheric depth recession on back layers (max 9% at full explode), crisp 0 on focused stratum
          const depthFade = isFocused ? 0 : (1 - depthNorm) * 0.09 * scene.amount;
          const alpha = isDimmed ? baseAlpha * 0.36 : baseAlpha;

          const cTarget = !opt.solo ? plan.clipTarget.get(part.id) : undefined;
          const targetPart = cTarget ? byId.get(cTarget) : undefined;
          if (cTarget && targetPart && !opt.hidden.has(cTarget) && this.gpu.has(cTarget)) {
            const key = `${shift[0].toFixed(2)},${shift[1].toFixed(2)},${shift[2].toFixed(2)}`;
            if (scratchTarget !== cTarget || scratchShiftKey !== key) {
              stampScratchMask(targetPart, shift);
            }
            drawPart(part, alpha, 'clip', 0x80, [0, 0], 0x80, shift, depthFade);
          } else {
            drawPart(part, alpha, 'plain', 0, [0, 0], 0x7f, shift, depthFade);
          }

          if (part.id === 'face' || part.id === 'face_base') {
            const hasDedicatedBlush = this.hasBlushPart && !opt.hidden.has('blush') && this.gpu.has('blush');
            if (!hasDedicatedBlush) {
              gl.uniform1f(uLed, 0);
              gl.uniform1f(uSpark, 0);
              gl.uniform3f(uShift, shift[0], shift[1], shift[2]);
              this.blush(fctx, values, uAlpha, false, isDimmed ? 0.36 : 1);
            }
          }
        }
      }
    } else {
      setMainState();
      for (const part of rig.parts) {
        if (!this.gpu.has(part.id)) continue;
        const alpha = alphaOf(part);
        if (alpha < 0.003 || (opt.solo && opt.solo !== part.id)) continue;
        if (!opt.hidden.has(part.id)) {
          const mRef = plan.maskRef.get(part.id);
          const cRef = plan.clipTo.get(part.id);
          const cTarget = plan.clipTarget.get(part.id);
          if (part.id === plan.face) {
            drawPart(part, alpha, 'write', mRef ?? 3);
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
                if (scratchTarget !== cTarget || scratchShiftKey !== '0.00,0.00,0.00') stampScratchMask(targetPart);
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
          const hasDedicatedBlush = this.hasBlushPart && !opt.hidden.has('blush') && this.gpu.has('blush');
          if (!hasDedicatedBlush) {
            gl.uniform1f(uLed, 0);
            gl.uniform1f(uSpark, 0);
            this.blush(fctx, values, uAlpha, part.id === plan.face && !opt.hidden.has(part.id));
          }
        }
      }
      // see-through pass: upper lashes and brows once more over the hair so the expression reads through the bangs
      for (const [id, a] of plan.overlay) {
        if (opt.browOverlay === false && /^brow_[lr]$/i.test(id)) continue;
        const part = byId.get(id)!;
        const alpha = alphaOf(part) * a;
        if (!skip(part, alpha)) drawPart(part, alpha, 'plain');
      }
    }

    if (opt.mesh) {
      setView(this.lineProg, this.uLine);
      const color = this.uLine.uColor;
      for (const part of rig.parts) {
        const g = this.gpu.get(part.id);
        if (!g || opt.hidden.has(part.id) || partAlpha(part.id, values) < 0.003 || (opt.solo && opt.solo !== part.id)) continue;
        if (part.id.startsWith('eye') || part.id === 'mouth') gl.uniform4f(color, 0.2, 0.9, 0.65, 0.8);
        else gl.uniform4f(color, 1, 0.35, 0.65, 0.6);
        const sh = scene?.shiftOf.get(part.id) ?? ZERO_SHIFT;
        gl.uniform3f(this.uLine.uShift, sh[0], sh[1], sh[2]);
        gl.bindVertexArray(g.lineVao);
        gl.drawElements(gl.LINES, g.nEdges, gl.UNSIGNED_SHORT, 0);
      }
    }
    gl.bindVertexArray(null);
  }

  /** Renders a sleek translucent frosted glass slice plane with hairline border and precision corner brackets. */
  private drawSlicePlate(
    stratum: ExplodeStratum,
    scene: ExplodeScene,
    k: number,
    tx: number,
    ty: number,
    darkStage: boolean,
    focus: -1 | 0 | 1,
  ): void {
    const gl = this.gl;
    const { x, y, w, h } = stratum.bounds;
    const minSide = Math.max(1, Math.min(w, h));
    const fadeIn = Math.min(1, scene.amount * 4.5);
    const dimScale = focus < 0 ? 0.35 : 1;
    const [gr, gg, gb] = EXPLODE_GROUP_RGB[stratum.group];
    const [ar, ag, ab] = EXPLODE_AXIS_RGB[scene.axis];

    gl.useProgram(this.plateProg);
    gl.uniform2f(this.uPlate.uRes, this.canvas.width, this.canvas.height);
    gl.uniform3f(this.uPlate.uView, k, tx, ty);
    gl.uniform2f(this.uPlate.uOff, 0, 0);
    gl.uniform3f(this.uPlate.uCenter, scene.cx, scene.cy, scene.dist);
    gl.uniformMatrix3fv(this.uPlate.uRot, false, scene.rot);
    gl.uniform3f(this.uPlate.uShift, stratum.shift[0], stratum.shift[1], stratum.shift[2]);
    gl.uniform1f(this.uPlate.uZoom, scene.zoom);
    gl.uniform2f(this.uPlate.uAspect, w / minSide, h / minSide);
    gl.uniform1f(this.uPlate.uFocus, focus);

    if (darkStage) {
      const fillA = (focus > 0 ? 0.10 : 0.024) * fadeIn * dimScale;
      const borderA = (focus > 0 ? 0.78 : 0.10) * fadeIn * dimScale;
      const accentA = (focus > 0 ? 0.98 : 0.42) * fadeIn * dimScale;
      gl.uniform4f(this.uPlate.uFill, 0.72, 0.78, 0.92, fillA);
      if (focus > 0) gl.uniform4f(this.uPlate.uBorder, ar, ag, ab, borderA);
      else gl.uniform4f(this.uPlate.uBorder, 0.76, 0.82, 0.94, borderA);
      gl.uniform4f(this.uPlate.uAccent, focus > 0 ? ar : gr, focus > 0 ? ag : gg, focus > 0 ? ab : gb, accentA);
    } else {
      const fillA = (focus > 0 ? 0.09 : 0.022) * fadeIn * dimScale;
      const borderA = (focus > 0 ? 0.78 : 0.13) * fadeIn * dimScale;
      const accentA = (focus > 0 ? 0.98 : 0.48) * fadeIn * dimScale;
      gl.uniform4f(this.uPlate.uFill, 0.08, 0.12, 0.22, fillA);
      if (focus > 0) gl.uniform4f(this.uPlate.uBorder, ar * 0.82, ag * 0.82, ab * 0.82, borderA);
      else gl.uniform4f(this.uPlate.uBorder, 0.15, 0.20, 0.30, borderA);
      gl.uniform4f(
        this.uPlate.uAccent,
        (focus > 0 ? ar : gr) * 0.84,
        (focus > 0 ? ag : gg) * 0.84,
        (focus > 0 ? ab : gb) * 0.84,
        accentA,
      );
    }

    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.plateVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x, y, x + w, y, x, y + h, x + w, y + h]), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /** Renders 3D spatial reference lines: pivot plane frame, active axis spine rail with stratum ticks, and XYZ triad. */
  private drawExplodeGuides(
    scene: ExplodeScene,
    k: number,
    tx: number,
    ty: number,
    darkStage: boolean,
    focusId: string | null,
  ): void {
    const gl = this.gl;
    const verts: number[] = [];
    const pushSeg = (
      a: ExplodeVec3,
      b: ExplodeVec3,
      ca: [number, number, number, number],
      cb: [number, number, number, number] = ca,
    ) => {
      verts.push(a[0], a[1], a[2], ca[0], ca[1], ca[2], ca[3]);
      verts.push(b[0], b[1], b[2], cb[0], cb[1], cb[2], cb[3]);
    };

    const fade = Math.min(1, scene.amount * 4);
    const [ar, ag, ab] = EXPLODE_AXIS_RGB[scene.axis];
    const baseRgb: [number, number, number] = darkStage ? [0.75, 0.80, 0.90] : [0.18, 0.24, 0.34];

    // 0. Subtle 3D studio perspective floor grid under the character's feet (Blender / C4D viewport grounding)
    const { x, y, w, h } = scene.bounds;
    const floorY = y + h * 1.02;
    const gridHalf = Math.max(w, h) * 0.62;
    const gridSteps = 8;
    const gridStep = (gridHalf * 2) / gridSteps;
    const gridBaseA = (darkStage ? 0.13 : 0.14) * fade;
    for (let i = -gridSteps / 2; i <= gridSteps / 2; i++) {
      const off = i * gridStep;
      const radialFade = Math.max(0.18, 1 - (Math.abs(i) / (gridSteps / 2)) * 0.78);
      const isCenter = i === 0;
      // Lines parallel to Z axis (at x = cx + off)
      const zColMid: [number, number, number, number] = isCenter
        ? [...EXPLODE_AXIS_RGB.z, 0.34 * fade]
        : [baseRgb[0], baseRgb[1], baseRgb[2], gridBaseA * radialFade];
      const zColEdge: [number, number, number, number] = [zColMid[0], zColMid[1], zColMid[2], 0];
      pushSeg([scene.cx + off, floorY, -gridHalf], [scene.cx + off, floorY, 0], zColEdge, zColMid);
      pushSeg([scene.cx + off, floorY, 0], [scene.cx + off, floorY, gridHalf], zColMid, zColEdge);

      // Lines parallel to X axis (at z = off)
      const xColMid: [number, number, number, number] = isCenter
        ? [...EXPLODE_AXIS_RGB.x, 0.34 * fade]
        : [baseRgb[0], baseRgb[1], baseRgb[2], gridBaseA * radialFade];
      const xColEdge: [number, number, number, number] = [xColMid[0], xColMid[1], xColMid[2], 0];
      pushSeg([scene.cx - gridHalf, floorY, off], [scene.cx, floorY, off], xColEdge, xColMid);
      pushSeg([scene.cx, floorY, off], [scene.cx + gridHalf, floorY, off], xColMid, xColEdge);
    }

    // 1. Subtle pivot reference frame at z = 0 (corner ticks around the rest character bounds)
    const tc = Math.min(w, h) * 0.08;
    const refCol: [number, number, number, number] = [baseRgb[0], baseRgb[1], baseRgb[2], 0.20 * fade];
    const corners: [number, number, number, number][] = [
      [x, y, 1, 1],
      [x + w, y, -1, 1],
      [x + w, y + h, -1, -1],
      [x, y + h, 1, -1],
    ];
    for (const [cx0, cy0, sx, sy] of corners) {
      pushSeg([cx0, cy0, 0], [cx0 + sx * tc, cy0, 0], refCol);
      pushSeg([cx0, cy0, 0], [cx0, cy0 + sy * tc, 0], refCol);
    }

    // 2. Active axis spine rail (gradient from soft tail to bright positive tip)
    pushSeg(
      scene.railStart,
      scene.railEnd,
      [ar, ag, ab, 0.24 * fade],
      [ar, ag, ab, 0.88 * fade],
    );

    // Arrow chevron at the positive tip of the active axis rail
    const dx = scene.railEnd[0] - scene.railStart[0];
    const dy = scene.railEnd[1] - scene.railStart[1];
    const dz = scene.railEnd[2] - scene.railStart[2];
    const len = Math.hypot(dx, dy, dz);
    if (len > 1) {
      const ux = dx / len;
      const uy = dy / len;
      const uz = dz / len;
      const headLen = Math.min(len * 0.09, Math.max(w, h) * 0.032);
      const wing = headLen * 0.52;
      // Pick an orthogonal wing vector
      const px = Math.abs(uy) < 0.9 ? 0 : 1;
      const py = Math.abs(uy) < 0.9 ? 1 : 0;
      const pz = 0;
      const wx = uy * pz - uz * py;
      const wy = uz * px - ux * pz;
      const wz = ux * py - uy * px;
      const wLen = Math.hypot(wx, wy, wz) || 1;
      const nwx = (wx / wLen) * wing;
      const nwy = (wy / wLen) * wing;
      const nwz = (wz / wLen) * wing;
      const tipCol: [number, number, number, number] = [ar, ag, ab, 0.92 * fade];
      const basePt: ExplodeVec3 = [
        scene.railEnd[0] - ux * headLen,
        scene.railEnd[1] - uy * headLen,
        scene.railEnd[2] - uz * headLen,
      ];
      pushSeg(scene.railEnd, [basePt[0] + nwx, basePt[1] + nwy, basePt[2] + nwz], tipCol);
      pushSeg(scene.railEnd, [basePt[0] - nwx, basePt[1] - nwy, basePt[2] - nwz], tipCol);
    }

    // 3. Stratum tick nodes along the rail (crisp marks only; glowing stem drawn only for focused stratum to avoid cobwebs)
    const railAnchorX = scene.bounds.x - scene.bounds.w * 0.06;
    const railAnchorY = scene.bounds.y + scene.bounds.h * 0.96;
    const tickSize = Math.max(w, h) * 0.013;
    for (const st of scene.strata) {
      const rx = railAnchorX + st.shift[0];
      const ry = railAnchorY + st.shift[1];
      const rz = st.shift[2];
      const isFocused = focusId !== null && st.id === focusId;
      const [gr, gg, gb] = isFocused ? EXPLODE_AXIS_RGB[scene.axis] : EXPLODE_GROUP_RGB[st.group];
      const tickCol: [number, number, number, number] = [gr, gg, gb, (isFocused ? 0.96 : 0.56) * fade];
      const ts = isFocused ? tickSize * 1.45 : tickSize;
      pushSeg([rx, ry - ts, rz], [rx, ry + ts, rz], tickCol);
      if (isFocused) {
        const plateCorner: ExplodeVec3 = [st.bounds.x + st.shift[0], st.bounds.y + st.bounds.h + st.shift[1], rz];
        pushSeg(
          [rx, ry, rz],
          plateCorner,
          [gr, gg, gb, 0.52 * fade],
          [gr, gg, gb, 0.85 * fade],
        );
      }
    }

    // 4. Compact 3D XYZ Orientation Triad at triadOrigin (Red +X, Green +Y-up, Blue +Z)
    const [ox, oy, oz] = scene.triadOrigin;
    const tl = scene.triadLen;
    const dimOther = (a: 'x' | 'y' | 'z') => (scene.axis === a ? 0.92 : 0.36) * fade;
    pushSeg([ox, oy, oz], [ox + tl, oy, oz], [...EXPLODE_AXIS_RGB.x, dimOther('x')]);
    pushSeg([ox, oy, oz], [ox, oy - tl, oz], [...EXPLODE_AXIS_RGB.y, dimOther('y')]);
    pushSeg([ox, oy, oz], [ox, oy, oz + tl], [...EXPLODE_AXIS_RGB.z, dimOther('z')]);

    gl.useProgram(this.line3dProg);
    gl.uniform2f(this.uLine3d.uRes, this.canvas.width, this.canvas.height);
    gl.uniform3f(this.uLine3d.uView, k, tx, ty);
    gl.uniform3f(this.uLine3d.uCenter, scene.cx, scene.cy, scene.dist);
    gl.uniformMatrix3fv(this.uLine3d.uRot, false, scene.rot);
    gl.uniform1f(this.uLine3d.uZoom, scene.zoom);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.line3dVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.line3dBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.DYNAMIC_DRAW);
    gl.drawArrays(gl.LINES, 0, verts.length / 7);
  }

  private blush(
    fctx: ReturnType<typeof makeCtx>,
    v: Values,
    uAlpha: WebGLUniformLocation | null,
    clipFace = false,
    alphaScale = 1,
  ): void {
    const extra = Math.max(0, (v.ParamCheek ?? 0) - 0.2);
    const rig = fctx.rig;
    const face = rig.parts.find((p) => p.id === 'face' || p.id === 'face_base');
    if (!face || extra <= 0.01) return;
    const gl = this.gl;
    const { centers, radius: r } = blushCenters(rig, face.bounds);
    gl.bindVertexArray(this.quadVao);
    gl.bindTexture(gl.TEXTURE_2D, this.blushTex);
    gl.uniform1f(uAlpha, Math.min(0.5, extra * 0.9) * alphaScale);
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
