import { type AssistantAction, type AssistantContext, assistantMessages, ASSISTANT_SCHEMA, buildSystemPrompt, type ChatTurn, parseAssistantReply } from '../lib/assistant.ts';
import { askAssistant, fetchGeneratedBlob, generateImage, uploadReference } from '../platform/index.ts';
import { LAYER_PREFIX, nearestRatio, RATIOS } from '../lib/splitPlan.ts';
import type { RawImage } from '../core/types.ts';
import { getLang } from './i18n.ts';
import { blobToRaw, rawToCanvas } from './imageio.ts';
import type { Model } from './model.ts';
import type { Studio } from './runtime.ts';

const MAX_SIDE = 1024;

const toBlob = (c: HTMLCanvasElement, type = 'image/png'): Promise<Blob> => new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('encode failed'))), type));

/** What the assistant knows about the open character right now. */
export function contextOf(studio: Studio, nameOf: (id: string) => string): AssistantContext {
  const s = studio.getSnapshot();
  return {
    layers: (s.model?.rig.parts ?? []).map((p) => ({ id: p.id, name: nameOf(p.id), opacity: s.opacity.get(p.id) ?? 1, visible: !s.hidden.has(p.id) })),
    values: { ...studio.controller.values },
  };
}

/** Sends the conversation to a LobeHub text model and returns the checked actions it wants to run. */
export async function ask(studio: Studio, history: ChatTurn[], nameOf: (id: string) => string): Promise<{ actions: AssistantAction[]; dropped: number; reply: string }> {
  const ctx = contextOf(studio, nameOf);
  const data = await askAssistant(assistantMessages(buildSystemPrompt(ctx, getLang()), history), ASSISTANT_SCHEMA);
  return parseAssistantReply(data, new Set(ctx.layers.map((l) => l.id)));
}

/**
 * Redraws one layer with Nano Banana 3: the layer is shown on white inside a box of a ratio the model takes, the model draws the
 * changed layer on transparency in the same box, and that box is cut back out to the layer's own rectangle. Position, size and
 * order stay, so the rig does not change.
 */
export async function redrawLayer(model: Model, id: string, prompt: string, signal: AbortSignal, onStatus?: (s: string) => void): Promise<RawImage> {
  const part = model.parts.find((p) => p.id === id);
  if (!part) throw new Error(`no layer ${id}`);
  // a box around the layer, padded, of the closest supported ratio
  const ratioId = nearestRatio(part.image.width, part.image.height);
  const ratio = RATIOS[ratioId];
  const pad = 1.3;
  let bw = part.image.width * pad;
  let bh = part.image.height * pad;
  if (bw / bh < ratio) bw = bh * ratio; else bh = bw / ratio;
  const bx = part.x + part.image.width / 2 - bw / 2;
  const by = part.y + part.image.height / 2 - bh / 2;
  const k = MAX_SIDE / Math.max(bw, bh);
  const ref = document.createElement('canvas');
  ref.width = Math.round(bw * k);
  ref.height = Math.round(bh * k);
  const g = ref.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, ref.width, ref.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(rawToCanvas(part.image), (part.x - bx) * k, (part.y - by) * k, part.image.width * k, part.image.height * k);
  const url = await uploadReference(await toBlob(ref), `redraw-${id}.png`);
  const img = await generateImage({ aspectRatio: ratioId, imageUrls: [url], prompt: `${LAYER_PREFIX}the same single piece shown in the input, redrawn with this change and nothing else changed: ${prompt}`, resolution: '1K' }, { onStatus, signal });
  const out = await createImageBitmap(await fetchGeneratedBlob(img.url));
  const sx = (part.x - bx) / bw * out.width;
  const sy = (part.y - by) / bh * out.height;
  const sw = part.image.width / bw * out.width;
  const sh = part.image.height / bh * out.height;
  const c = document.createElement('canvas');
  c.width = part.image.width;
  c.height = part.image.height;
  c.getContext('2d')!.drawImage(out, sx, sy, sw, sh, 0, 0, c.width, c.height);
  out.close();
  return blobToRaw(await toBlob(c), Math.max(c.width, c.height));
}

export interface RunReport { lines: string[]; ok: boolean }

/** Runs the actions one after another. Free ones apply at once; a redraw waits for the picture and is reported when it lands. */
export async function runActions(studio: Studio, actions: AssistantAction[], nameOf: (id: string) => string, signal: AbortSignal, onStatus: (s: string) => void): Promise<string[]> {
  const done: string[] = [];
  for (const a of actions) {
    try {
      switch (a.type) {
        case 'set_param':
          studio.controller.setBase(a.id, a.value);
          if (a.id === 'ParamBreath') studio.syncToggles();
          done.push(`${a.id} = ${a.value.toFixed(2)}`);
          break;
        case 'reset_params':
          studio.resetParams();
          done.push('reset');
          break;
        case 'set_expression':
          studio.setExpression(a.id);
          done.push(a.id);
          break;
        case 'play_motion':
          studio.triggerMotion(a.id);
          done.push(a.id);
          break;
        case 'set_toggle':
          studio.setToggle(a.key, a.on);
          done.push(`${a.key} ${a.on ? 'on' : 'off'}`);
          break;
        case 'set_layer_visible':
          if (studio.getSnapshot().hidden.has(a.id) === a.visible) studio.toggleHidden(a.id);
          done.push(`${nameOf(a.id)} ${a.visible ? 'shown' : 'hidden'}`);
          break;
        case 'set_layer_opacity':
          studio.setOpacity(a.id, a.opacity);
          done.push(`${nameOf(a.id)} ${Math.round(a.opacity * 100)}%`);
          break;
        case 'redraw_layer': {
          const model = studio.getSnapshot().model;
          if (!model) throw new Error('no character');
          onStatus(nameOf(a.id));
          const image = await redrawLayer(model, a.id, a.prompt, signal, () => onStatus(nameOf(a.id)));
          studio.replacePartImage(a.id, image);
          done.push(`${nameOf(a.id)} redrawn`);
          break;
        }
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      done.push(`✗ ${a.type}: ${(e as Error).message}`);
    }
  }
  return done;
}
