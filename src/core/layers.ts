export type LayerGroup = 'face' | 'hair' | 'body' | 'acc';
export const LAYER_GROUPS: LayerGroup[] = ['face', 'hair', 'body', 'acc'];

/** which filter chip a layer belongs to: the manifest's category when given, otherwise recognised from the id */
export function layerGroup(id: string, group?: string): LayerGroup {
  const g = group?.toLowerCase();
  if (g === 'hair') return 'hair';
  if (g === 'accessory' || g === 'acc' || g === 'fx') return 'acc';
  if (g === 'head' || g === 'face') return 'face';
  if (g === 'body') return 'body';
  const k = id.toLowerCase();
  if (/^(cat_ear|ribbon|strap|hip_pouch|accessory|fx_)/.test(k)) return 'acc';
  if (/^(back_hair|front_hair|twintail|hair_|ahoge)/.test(k)) return 'hair';
  if (/^(face|nose|ear_|eye_|brow_|mouth)/.test(k)) return 'face';
  return 'body';
}

/** readable fallback name for an id nobody labelled: eye_l_iris -> Eye L iris */
export function prettyId(id: string): string {
  const s = id.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
