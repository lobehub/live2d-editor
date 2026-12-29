import { strToU8, zipSync } from 'fflate';
import { EXPRESSIONS, type ExpressionId } from './controller.ts';
import { evaluateMotionStressQA, type MotionStressReport } from './motionStressQA.ts';
import { defaultValues, PARAMS } from './params.ts';
import {
  decontaminatePartsEdges,
  evaluateProductionQA,
  type ProductionQAReport,
} from './productionQA.ts';
import {
  buildPartsPsd,
  cubismFolderOf,
  toCubismLayerName,
  type BuildPartsPsdOptions,
} from './psd.ts';
import { buildRig, depthOf, isHeadPart } from './rig.ts';
import { isDynamicVariantId } from './splitRefine.ts';
import type { Layout, Part, PhysicsDef, RawImage, Rig } from './types.ts';

export interface CubismCdi3 {
  Version: 3;
  Parameters: { Id: string; GroupId: string; Name: string }[];
  ParameterGroups: { Id: string; GroupId: string; Name: string }[];
  Parts: { Id: string; Name: string }[];
}

export interface CubismPhysics3 {
  Version: 3;
  Meta: {
    PhysicsSettingCount: number;
    TotalInputCount: number;
    TotalOutputCount: number;
    VertexCount: number;
    EffectiveForces: {
      Gravity: { X: number; Y: number };
      Wind: { X: number; Y: number };
    };
    PhysicsDictionary: { Id: string; Name: string }[];
  };
  PhysicsSettings: {
    Id: string;
    Input: {
      Source: { Target: 'Parameter'; Id: string };
      Weight: number;
      Type: 'X' | 'Y' | 'Angle';
      Reflect: boolean;
    }[];
    Output: {
      Destination: { Target: 'Parameter'; Id: string };
      VertexIndex: number;
      Scale: number;
      Weight: number;
      Type: 'X' | 'Y' | 'Angle';
      Reflect: boolean;
    }[];
    Vertices: {
      Position: { X: number; Y: number };
      Mobility: number;
      Delay: number;
      Acceleration: number;
      Radius: number;
    }[];
    Normalization: {
      Position: { Minimum: number; Default: number; Maximum: number };
      Angle: { Minimum: number; Default: number; Maximum: number };
    };
  }[];
}

export interface CubismExp3 {
  Type: 'Live2D Expression';
  FadeInTime: number;
  FadeOutTime: number;
  Parameters: { Id: string; Value: number; Blend: 'Overwrite' | 'Add' | 'Multiply' }[];
}

export interface CubismBundleOptions
  extends Pick<BuildPartsPsdOptions, 'folderScheme' | 'hideDynamicVariants' | 'naming' | 'padToCanvas'> {
  /** Model name used for filenames inside the archive (sanitized to ASCII slug). */
  name: string;
  /** Optional existing rig to avoid rebuilding meshes. */
  rig?: Rig | null;
  /** Optional source reference artwork embedded as hidden `Reference_Guide` layer in the PSD. */
  referenceGuide?: RawImage | null;
  /** Auto-decontaminate semi-transparent edges before exporting the PSD (default true). */
  decontaminate?: boolean;
  /** Optional visibility / opacity overrides from the editor. */
  hidden?: ReadonlySet<string>;
  opacity?: ReadonlyMap<string, number>;
}

export interface CubismBundleResult {
  bytes: Uint8Array;
  fileName: string;
  entries: string[];
  staticQA: ProductionQAReport;
  motionQA: MotionStressReport;
}

const PARAM_GROUP_META: Record<string, { id: string; name: string }> = {
  body: { id: 'ParamGroupBody', name: 'Body' },
  brows: { id: 'ParamGroupBrows', name: 'Brows' },
  eyes: { id: 'ParamGroupEyes', name: 'Eyes' },
  head: { id: 'ParamGroupHead', name: 'Head' },
  mouth: { id: 'ParamGroupMouth', name: 'Mouth' },
  physics: { id: 'ParamGroupPhysics', name: 'Physics' },
};

function sanitizeSlug(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^\w-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'live2d_character';
}

/** Builds a Cubism 3/4/5 standard `.cdi3.json` Display Info document from the model's parameters and parts. */
export function buildCubismCdi3(parts: readonly Part[]): CubismCdi3 {
  const usedGroups = new Set<string>();
  const parameters = PARAMS.map((p) => {
    const meta = PARAM_GROUP_META[p.group] ?? { id: 'ParamGroupOther', name: 'Other' };
    usedGroups.add(meta.id);
    return { GroupId: meta.id, Id: p.id, Name: p.name };
  });

  const parameterGroups = Object.values(PARAM_GROUP_META)
    .filter((m) => usedGroups.has(m.id))
    .map((m) => ({ GroupId: '', Id: m.id, Name: m.name }));

  const seenPartIds = new Set<string>();
  const cdiParts: { Id: string; Name: string }[] = [];
  for (const p of [...parts].sort((a, b) => a.z - b.z)) {
    const cname = toCubismLayerName(p.id);
    let partId = `Part${cname}`;
    for (let n = 2; seenPartIds.has(partId); n++) partId = `Part${cname}_${n}`;
    seenPartIds.add(partId);
    cdiParts.push({ Id: partId, Name: cname });
  }

  return {
    ParameterGroups: parameterGroups,
    Parameters: parameters,
    Parts: cdiParts,
    Version: 3,
  };
}

function physicsOutputParamOf(chain: PhysicsDef): string {
  if (/^hair_front/.test(chain.id)) return 'ParamHairFront';
  if (/^hair_back/.test(chain.id)) return 'ParamHairBack';
  if (/^(?:tail_l|hair_side_l|hair_tip_l)/.test(chain.id)) return 'ParamHairTailL';
  if (/^(?:tail_r|hair_side_r|hair_tip_r)/.test(chain.id)) return 'ParamHairTailR';
  if (/^skirt|ribbon|waist_ornament|body_tail|acc_soft/.test(chain.id)) return 'ParamSkirtSway';
  if (chain.id === 'bust') return 'ParamBustSway';
  if (chain.id === 'cat_ear') return 'ParamCatEarBounce';
  return `ParamPhysics_${toCubismLayerName(chain.id)}`;
}

/** Converts Studio physics spring chains (`PhysicsDef[]`) into a Cubism 3/4/5 standard `.physics3.json` document. */
export function buildCubismPhysics3(chains: readonly PhysicsDef[]): CubismPhysics3 {
  const settings: CubismPhysics3['PhysicsSettings'] = [];
  const dictionary: { Id: string; Name: string }[] = [];
  let totalInputCount = 0;
  let totalOutputCount = 0;
  let totalVertices = 0;

  chains.forEach((chain, idx) => {
    const id = `PhysicsSetting${idx + 1}`;
    const isBodyChain = /^(?:skirt|ribbon|waist_ornament|body_tail|acc_soft|bust|arm)/.test(chain.id);
    const isBust = chain.id === 'bust';

    const inputs: CubismPhysics3['PhysicsSettings'][number]['Input'] = isBust
      ? [
          { Reflect: false, Source: { Id: 'ParamBodyAngleX', Target: 'Parameter' }, Type: 'X', Weight: 50 },
          { Reflect: false, Source: { Id: 'ParamBreath', Target: 'Parameter' }, Type: 'Y', Weight: 50 },
        ]
      : isBodyChain
        ? [
            { Reflect: false, Source: { Id: 'ParamBodyAngleX', Target: 'Parameter' }, Type: 'X', Weight: 60 },
            { Reflect: false, Source: { Id: 'ParamBodyAngleZ', Target: 'Parameter' }, Type: 'Angle', Weight: 40 },
          ]
        : [
            { Reflect: false, Source: { Id: 'ParamAngleX', Target: 'Parameter' }, Type: 'X', Weight: 60 },
            { Reflect: false, Source: { Id: 'ParamAngleZ', Target: 'Parameter' }, Type: 'Angle', Weight: 40 },
            { Reflect: false, Source: { Id: 'ParamBodyAngleX', Target: 'Parameter' }, Type: 'X', Weight: 25 },
          ];

    // Translate spring stiffness & damping into Cubism pendulum Delay / Acceleration / Mobility
    const delay = Number(Math.max(0.45, Math.min(1.5, 1.35 - chain.stiffness / 120)).toFixed(3));
    const accel = Number(Math.max(0.8, Math.min(2.2, 1 + chain.inertia / 30)).toFixed(3));
    const mobility = Number(Math.max(0.7, Math.min(0.99, 1 - chain.damping / 40)).toFixed(3));
    const radius = isBust ? 6 : chain.parent ? 14 : 10;

    const vertices = [
      { Acceleration: 1, Delay: 1, Mobility: 1, Position: { X: 0, Y: 0 }, Radius: 0 },
      { Acceleration: accel, Delay: delay, Mobility: mobility, Position: { X: 0, Y: radius }, Radius: radius },
      {
        Acceleration: Number((accel * 1.1).toFixed(3)),
        Delay: Number((delay * 1.15).toFixed(3)),
        Mobility: Number(Math.max(0.65, mobility - 0.04).toFixed(3)),
        Position: { X: 0, Y: radius * 2 },
        Radius: radius,
      },
    ];

    const outputs: CubismPhysics3['PhysicsSettings'][number]['Output'] = [
      {
        Destination: { Id: physicsOutputParamOf(chain), Target: 'Parameter' },
        Reflect: false,
        Scale: isBust ? 5 : 10,
        Type: isBust ? 'Y' : 'Angle',
        VertexIndex: 2,
        Weight: 100,
      },
    ];

    totalInputCount += inputs.length;
    totalOutputCount += outputs.length;
    totalVertices += vertices.length;

    dictionary.push({ Id: id, Name: chain.name });
    settings.push({
      Id: id,
      Input: inputs,
      Normalization: {
        Angle: { Default: 0, Maximum: 10, Minimum: -10 },
        Position: { Default: 0, Maximum: 10, Minimum: -10 },
      },
      Output: outputs,
      Vertices: vertices,
    });
  });

  return {
    Meta: {
      EffectiveForces: {
        Gravity: { X: 0, Y: -1 },
        Wind: { X: 0, Y: 0 },
      },
      PhysicsDictionary: dictionary,
      PhysicsSettingCount: settings.length,
      TotalInputCount: totalInputCount,
      TotalOutputCount: totalOutputCount,
      VertexCount: totalVertices,
    },
    PhysicsSettings: settings,
    Version: 3,
  };
}

/** Converts all 14 Studio expression presets into Live2D Cubism 3/4/5 `.exp3.json` documents. */
export function buildCubismExpressions(): Record<ExpressionId, CubismExp3> {
  const defaults = defaultValues();
  const out = {} as Record<ExpressionId, CubismExp3>;

  for (const [exprId, vals] of Object.entries(EXPRESSIONS) as [ExpressionId, Record<string, number>][]) {
    const params: CubismExp3['Parameters'] = [];
    for (const [paramId, val] of Object.entries(vals)) {
      if (exprId === 'normal' || Math.abs(val - (defaults[paramId] ?? 0)) > 1e-4) {
        params.push({
          Blend: 'Overwrite',
          Id: paramId,
          Value: Number(val.toFixed(4)),
        });
      }
    }
    out[exprId] = {
      FadeInTime: 0.3,
      FadeOutTime: 0.3,
      Parameters: params,
      Type: 'Live2D Expression',
    };
  }
  return out;
}

function buildHandoffReadme(
  slug: string,
  parts: readonly Part[],
  rig: Rig,
  staticQA: ProductionQAReport,
  motionQA: MotionStressReport,
): string {
  const dynamicCount = parts.filter((p) => isDynamicVariantId(p.id)).length;
  const lines = [
    `# ${slug} — Live2D Cubism 5 Production Delivery Kit`,
    '',
    'Generated by **LobeHub Live2D Studio**.',
    '',
    '## Quality Assurance Summary / 商业交付质检摘要',
    `- **Static Split QA**: Grade **${staticQA.grade}** (${staticQA.overall}/100) — Edge Purity ${staticQA.scores.edgePurity}, Seam Safety ${staticQA.scores.seamSafety}, Facial Rig ${staticQA.scores.facialReadiness}, Structure ${staticQA.scores.structure}, Fidelity ${staticQA.scores.fidelity}`,
    `- **Dynamic 8-Pose Motion Stress Test**: Grade **${motionQA.grade}** (${motionQA.score}/100) — ${motionQA.poses.filter((p) => p.passed).length}/${motionQA.poses.length} extreme poses passed`,
    `- **Layers**: ${parts.length} total (${parts.length - dynamicCount} rest layers + ${dynamicCount} hidden expression variants)`,
    `- **Physics Chains**: ${rig.physics.length} configured in \`${slug}.physics3.json\``,
    `- **Expressions**: ${Object.keys(EXPRESSIONS).length} presets in \`expressions/*.exp3.json\``,
    '',
    '## Included Files / 包含文件',
    `- \`${slug}.cubism.psd\` — Decontaminated Cubism 5 anatomical-folder PSD with ASCII layer names, clipping masks bound to base layers, hidden expression variants, and optional hidden \`Reference_Guide\` at bottom.`,
    `- \`${slug}.cdi3.json\` — Live2D Cubism Display Info (standard parameters, parameter groups, and Cubism Part IDs).`,
    `- \`${slug}.physics3.json\` — Live2D Cubism Physics pendulum chains mapped from Studio spring tuning.`,
    `- \`expressions/*.exp3.json\` — 14 ready-to-import Live2D Cubism Expression presets.`,
    `- \`qa_certificate.json\` — Full static + 8-pose motion stress QA report and per-layer rigging metadata (Cubism IDs, Z-order, parallax depths, bone attachments, pivots, clipping masks, blend modes).`,
    '',
    '## Cubism 5 Quick Import Checklist / Cubism 5 导入清单',
    `1. Drag \`${slug}.cubism.psd\` directly into **Live2D Cubism Editor 5** (folders and ASCII layer names map cleanly to Parts).`,
    '2. Verify clipping masks (eye iris/shadow/highlights -> sclera, hair shadow -> face, chin shadow -> body/neck) and Multiply/Add blend modes.',
    `3. Reference \`qa_certificate.json\` for tuned rotation pivots (\`pivot\`), head/body bone assignment (\`head\`), and parallax depth (\`depth\`).`,
    `4. Import \`${slug}.physics3.json\` in Physics/Scene Blending Settings and load \`expressions/*.exp3.json\` for immediate VTube Studio / Cubism preview.`,
    '',
  ];
  return lines.join('\n');
}

/**
 * Builds a complete, single-archive Live2D Cubism 5 Commercial Delivery Kit (`.cubism5.zip`) containing:
 * - Decontaminated Cubism 5 `.cubism.psd`
 * - `.cdi3.json` Display Info
 * - `.physics3.json` Physics configuration
 * - `expressions/*.exp3.json` Expression presets
 * - `qa_certificate.json` (static 5-axis QA + 8-pose dynamic motion stress report + layer rigging table)
 * - `README_CUBISM_HANDOFF.md`
 */
export function buildCubism5Bundle(
  parts: readonly Part[],
  layout: Layout,
  canvas: { width: number; height: number },
  opts: CubismBundleOptions,
): CubismBundleResult {
  const slug = sanitizeSlug(opts.name);
  const decontam = opts.decontaminate ?? true;
  const exportParts = decontam ? decontaminatePartsEdges(parts).parts : [...parts];
  const rig = opts.rig && !decontam ? opts.rig : buildRig(exportParts, layout, canvas);

  const staticQA = evaluateProductionQA(exportParts, layout, canvas);
  const motionQA = evaluateMotionStressQA(exportParts, layout, canvas, { rig });

  const psdBytes = buildPartsPsd(exportParts, canvas, {
    folderScheme: opts.folderScheme ?? 'cubism',
    groupFolders: true,
    hidden: opts.hidden,
    hideDynamicVariants: opts.hideDynamicVariants ?? true,
    naming: opts.naming ?? 'cubism',
    opacity: opts.opacity,
    padToCanvas: opts.padToCanvas ?? false,
    ...(opts.referenceGuide ? { referenceGuide: opts.referenceGuide } : {}),
  });

  const cdi3 = buildCubismCdi3(exportParts);
  const physics3 = buildCubismPhysics3(rig.physics);
  const expressions = buildCubismExpressions();

  const layerInventory = [...exportParts]
    .sort((a, b) => a.z - b.z)
    .map((p) => {
      const rp = rig.parts.find((r) => r.id === p.id);
      return {
        blendMode: p.blendMode ?? 'normal',
        bounds: { h: p.image.height, w: p.image.width, x: p.x, y: p.y },
        clippingId: p.clippingId ?? null,
        cubismFolder: cubismFolderOf(p),
        cubismName: toCubismLayerName(p.id),
        depth: p.depth ?? depthOf(p.id),
        head: p.head ?? rp?.head ?? isHeadPart(p.id),
        id: p.id,
        isDynamicVariant: isDynamicVariantId(p.id),
        pivot: p.pivot ?? rp?.anchor ?? null,
        z: p.z,
      };
    });

  const qaCertificate = {
    canvas,
    format: 'lobehub-live2d-studio/cubism5-certificate@1',
    generatedAt: new Date().toISOString(),
    layerInventory,
    layout,
    model: slug,
    motionStressQA: motionQA,
    staticQA,
  };

  const readme = buildHandoffReadme(slug, exportParts, rig, staticQA, motionQA);

  const files: Record<string, Uint8Array> = {
    [`${slug}.cubism.psd`]: psdBytes,
    [`${slug}.cdi3.json`]: strToU8(JSON.stringify(cdi3, null, 2)),
    [`${slug}.physics3.json`]: strToU8(JSON.stringify(physics3, null, 2)),
    'qa_certificate.json': strToU8(JSON.stringify(qaCertificate, null, 2)),
    'README_CUBISM_HANDOFF.md': strToU8(readme),
  };

  for (const [exprId, expDoc] of Object.entries(expressions)) {
    files[`expressions/${exprId}.exp3.json`] = strToU8(JSON.stringify(expDoc, null, 2));
  }

  const bytes = zipSync(files, { level: 0 });
  return {
    bytes,
    entries: Object.keys(files).sort(),
    fileName: `${slug}.cubism5.zip`,
    motionQA,
    staticQA,
  };
}
