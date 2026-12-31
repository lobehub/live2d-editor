import type { Part, RawImage } from './types.ts';

/**
 * Fast exact pixel comparison between two RawImages.
 * Uses 32-bit word comparison when byte offsets are 4-byte aligned, falling back to byte comparison otherwise.
 */
export function rawImagesEqual(a: RawImage, b: RawImage): boolean {
  if (a === b) return true;
  if (a.width !== b.width || a.height !== b.height) return false;
  const da = a.data;
  const db = b.data;
  if (da === db) return true;
  if (da.byteLength !== db.byteLength) return false;
  if (da.byteOffset % 4 === 0 && db.byteOffset % 4 === 0 && da.byteLength % 4 === 0) {
    const wa = new Uint32Array(da.buffer, da.byteOffset, da.byteLength >>> 2);
    const wb = new Uint32Array(db.buffer, db.byteOffset, db.byteLength >>> 2);
    for (let i = 0; i < wa.length; i++) {
      if (wa[i] !== wb[i]) return false;
    }
    return true;
  }
  for (let i = 0; i < da.length; i++) {
    if (da[i] !== db[i]) return false;
  }
  return true;
}

const matchesAny = (id: string, patterns: readonly RegExp[]): boolean => patterns.some((re) => re.test(id));

const LAYER_AFFECTED_PATTERNS: Record<string, readonly RegExp[]> = {
  arm_l: [/^arm_l(?:_|$)/i, /^body(?:_inner)?$/i, /^jacket_torso$/i],
  arm_r: [/^arm_r(?:_|$)/i, /^body(?:_inner)?$/i, /^jacket_torso$/i],
  back_hair: [/^back_hair(?:_|$)/i, /^hair_tip_[lr](?:_|$)/i, /^twintail_[lr](?:_|$)/i, /^neck$/i],
  back_hair_low: [/^back_hair(?:_|$)/i, /^hair_tip_[lr](?:_|$)/i, /^twintail_[lr](?:_|$)/i, /^neck$/i],
  body: [/^body(?:_|$)/i, /^jacket_torso$/i, /^collar$/i, /^neck$/i, /^chin_shadow_on_neck$/i, /^arm_[lr](?:_|$)/i, /^leg_[lr](?:_|$)/i, /^skirt(?:_|$)/i],
  brow: [/^brow(?:_[lr])?$/i, /^face(?:_base)?$/i],
  collar: [/^collar$/i, /^body(?:_inner)?$/i, /^neck$/i, /^chin_shadow_on_neck$/i],
  ears: [/^ear_[lr]$/i, /^ears$/i],
  eye_crease: [/^eye_[lr]_eyelid_crease$/i, /^face(?:_base)?$/i],
  eye_highlight: [/^eye_[lr]_(?:highlight\w*|sclera|iris|pupil|lashes|eyelid)/i],
  eye_iris: [/^eye_[lr]_(?:iris|pupil|highlight\w*|sclera|lashes|eyelid|shadow)/i, /^face(?:_base)?$/i],
  eye_l: [/^eye_l(?:_|$)/i, /^face(?:_base)?$/i],
  eye_lashes: [/^eye_[lr]_(?:lashes|eyelid|sclera|iris|pupil|highlight\w*|shadow)/i, /^face(?:_base)?$/i],
  eye_r: [/^eye_r(?:_|$)/i, /^face(?:_base)?$/i],
  eye_sclera: [/^eye_[lr]_(?:sclera|iris|pupil|lashes|eyelid|highlight\w*|shadow)/i, /^face(?:_base)?$/i],
  eyes_closed: [/^eye_[lr]_closed$/i],
  eyes_smile: [/^eye_[lr]_smile$/i],
  eyes_starry: [/^eye_[lr]_starry$/i],
  face: [/^face(?:_base)?$/i, /^neck$/i, /^chin_shadow_on_neck$/i, /^hair_shadow_on_face$/i, /^blush$/i, /^eye_[lr]_(?:closed|smile|starry)$/i, /^mouth(?:_|$)/i],
  front_hair: [/^front_hair(?:_|$)/i, /^hair_side_[lr](?:_|$)/i, /^hair_shadow_on_face$/i, /^face(?:_base)?$/i],
  front_hair_l: [/^front_hair(?:_|$)/i, /^hair_side_l(?:_|$)/i, /^hair_shadow_on_face$/i, /^face(?:_base)?$/i],
  front_hair_r: [/^front_hair(?:_|$)/i, /^hair_side_r(?:_|$)/i, /^hair_shadow_on_face$/i, /^face(?:_base)?$/i],
  hair_side_l: [/^hair_side_l(?:_|$)/i, /^front_hair(?:_|$)/i, /^hair_tip_l(?:_|$)/i, /^hair_shadow_on_face$/i],
  hair_side_r: [/^hair_side_r(?:_|$)/i, /^front_hair(?:_|$)/i, /^hair_tip_r(?:_|$)/i, /^hair_shadow_on_face$/i],
  hair_tip_l: [/^hair_tip_l(?:_|$)/i, /^back_hair(?:_|$)/i],
  hair_tip_r: [/^hair_tip_r(?:_|$)/i, /^back_hair(?:_|$)/i],
  jacket_torso: [/^jacket_torso$/i, /^body(?:_inner)?$/i, /^neck$/i, /^arm_[lr](?:_|$)/i],
  leg_l: [/^leg_l(?:_|$)/i, /^skirt(?:_|$)/i, /^body(?:_inner)?$/i],
  leg_r: [/^leg_r(?:_|$)/i, /^skirt(?:_|$)/i, /^body(?:_inner)?$/i],
  mouth: [/^mouth(?:_|$)/i, /^face(?:_base)?$/i],
  mouth_cavity: [/^mouth(?:_|$)/i, /^face(?:_base)?$/i],
  mouth_lip: [/^mouth(?:_|$)/i, /^face(?:_base)?$/i],
  neck: [/^neck$/i, /^chin_shadow_on_neck$/i, /^body(?:_inner)?$/i, /^face(?:_base)?$/i],
  skirt: [/^skirt(?:_|$)/i, /^leg_[lr](?:_|$)/i, /^body(?:_inner)?$/i],
};

/**
 * Returns the conservative set of assembled model part IDs that can legitimately change when the given raw
 * split layers are generated or redrawn. Independent accessories, headwear, and dynamic expression variants
 * stay isolated to their own part(s) so redrawing one part does not rewrite ~50 unrelated parts.
 */
export function affectedPartIdsForSplitLayers(
  changedLayerIds: readonly string[],
  allPartIds: readonly string[],
): Set<string> {
  const affected = new Set<string>();
  const normalizedChanged = changedLayerIds.map((id) => id.trim().toLowerCase()).filter(Boolean);
  if (normalizedChanged.length === 0) return affected;

  for (const partId of allPartIds) {
    const pid = partId.toLowerCase();
    for (const lid of normalizedChanged) {
      if (pid === lid || pid.startsWith(`${lid}_`)) {
        affected.add(partId);
        break;
      }
      const patterns = LAYER_AFFECTED_PATTERNS[lid];
      if (patterns && matchesAny(partId, patterns)) {
        affected.add(partId);
        break;
      }
    }
  }
  return affected;
}

export interface IncrementalSplitMergeResult {
  parts: Part[];
  /** Part IDs whose pixels were preserved from `prevParts` (so their existing Canvas texture and cached Blob/hash can be reused). */
  reusedIds: Set<string>;
}

/**
 * Merges a freshly reassembled split result (`nextParts`) against the currently loaded model (`prevParts`):
 * - For any part whose pixels are byte-for-byte identical, always reuses `prevPart`'s image (and signals texture reuse).
 * - When `changedLayerIds` is supplied (targeted single-layer or small-batch generation, not a full reassemble),
 *   preserves untouched existing parts outside the affected dependency closure so previously saved PNG hashes stay stable
 *   even across minor pipeline updates or lossy WebP `split-source.png` round-trips.
 */
export function mergeIncrementalSplitParts(
  prevParts: readonly Part[],
  nextParts: readonly Part[],
  changedLayerIds?: readonly string[],
): IncrementalSplitMergeResult {
  const prevById = new Map(prevParts.map((p) => [p.id, p]));
  const scoped = Array.isArray(changedLayerIds) && changedLayerIds.length > 0;
  const affected = scoped
    ? affectedPartIdsForSplitLayers(changedLayerIds, [
      ...prevParts.map((p) => p.id),
      ...nextParts.map((p) => p.id),
    ])
    : null;

  const reusedIds = new Set<string>();
  const parts = nextParts.map((nextP) => {
    const prevP = prevById.get(nextP.id);
    if (!prevP) return nextP;

    if (rawImagesEqual(prevP.image, nextP.image)) {
      reusedIds.add(nextP.id);
      return { ...nextP, image: prevP.image };
    }

    if (affected && !affected.has(nextP.id)) {
      reusedIds.add(nextP.id);
      // Preserve untouched part's pixels, placement, and pivot while honoring any updated z-order / metadata.
      return {
        ...prevP,
        z: nextP.z,
        ...(nextP.clippingId !== undefined ? { clippingId: nextP.clippingId } : {}),
        ...(nextP.parentId !== undefined ? { parentId: nextP.parentId } : {}),
      };
    }

    return nextP;
  });

  return { parts, reusedIds };
}
