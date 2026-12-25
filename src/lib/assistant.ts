import { clampParam, PARAMS } from '../core/params.ts';
import { EXPRESSIONS, MOTION_DURATION, type ExpressionId, type MotionId } from '../core/controller.ts';

/** The things the assistant can do to the open character. Everything it answers with is one of these, so nothing is free text to execute. */
export type AssistantAction =
  | { type: 'set_param'; id: string; value: number }
  | { type: 'reset_params' }
  | { type: 'set_expression'; id: ExpressionId }
  | { type: 'play_motion'; id: MotionId }
  | { type: 'set_toggle'; key: ToggleKey; on: boolean }
  | { type: 'set_layer_visible'; id: string; visible: boolean }
  | { type: 'set_layer_opacity'; id: string; opacity: number }
  | { type: 'redraw_layer'; id: string; prompt: string };

export const TOGGLE_KEYS = ['follow', 'blink', 'breath', 'physics', 'glow'] as const;
export type ToggleKey = (typeof TOGGLE_KEYS)[number];

export const ACTION_TYPES = ['set_param', 'reset_params', 'set_expression', 'play_motion', 'set_toggle', 'set_layer_visible', 'set_layer_opacity', 'redraw_layer'] as const;

/** A flat schema (every field optional but `type`) so strict structured output accepts it; `parseAssistantReply` checks each action by its type. */
export const ASSISTANT_SCHEMA = {
  name: 'assistant_reply',
  schema: {
    additionalProperties: false,
    properties: {
      actions: {
        items: {
          additionalProperties: false,
          properties: {
            id: { type: ['string', 'null'] },
            key: { type: ['string', 'null'] },
            on: { type: ['boolean', 'null'] },
            opacity: { type: ['number', 'null'] },
            prompt: { type: ['string', 'null'] },
            type: { enum: [...ACTION_TYPES], type: 'string' },
            value: { type: ['number', 'null'] },
            visible: { type: ['boolean', 'null'] },
          },
          required: ['type', 'id', 'key', 'on', 'opacity', 'prompt', 'value', 'visible'],
          type: 'object',
        },
        type: 'array',
      },
      reply: { type: 'string' },
    },
    required: ['reply', 'actions'],
    type: 'object',
  },
  strict: true,
} as const;

/** The built-in faces and movements, with what they look like, so "跳一下" or "哭" maps to a preset instead of hand-set parameters. */
export const EXPRESSION_HINTS: Record<ExpressionId, string> = {
  angry: '生气', cry: '大哭', happy: '开心', laugh: '大笑', normal: '通常/复位表情', pout: '鼓腮', sad: '难过', shy: '害羞', sleep: '晚安/闭眼睡着', sleepy: '犯困/打哈欠', smug: '得意', surprised: '惊讶', tsun: '傲娇', wink: '眨眼',
};
export const MOTION_HINTS: Record<MotionId, string> = {
  breeze: '微风(头发裙摆轻飘)', cheer: '欢呼', jump: '蹦跳', lookaround: '东张西望', nod: '点头', shake: '摇头', sway: '摇摆', talk: '说话(嘴动)', tilt: '歪头',
};

export interface AssistantContext {
  /** the layers of the open character */
  layers: { id: string; name: string; opacity: number; visible: boolean }[];
  /** current parameter values */
  values: Record<string, number>;
}

export const buildSystemPrompt = (ctx: AssistantContext, lang: string): string => {
  const params = PARAMS.map((p) => `${p.id} (${p.name}, ${p.min}..${p.max}, default ${p.default}) = ${(ctx.values[p.id] ?? p.default).toFixed(2)}`).join('\n');
  const layers = ctx.layers.map((l) => `${l.id} "${l.name}" ${l.visible ? 'visible' : 'hidden'} opacity ${l.opacity.toFixed(2)}`).join('\n') || '(no character is open)';
  return [
    'You are the assistant inside a Live2D character studio. The user talks to you to adjust the open character, take apart (split) layers, or redraw a layer. Do what they say.',
    `Reply in the user's language (UI language: ${lang}). Keep "reply" to one or two short sentences saying what you did or what you need. Describe changes in natural language; do not include internal parameter IDs (like ParamAngleX) or raw numeric values in "reply" unless the user explicitly asks for them.`,
    'Express every change as an entry of "actions". Unused fields of an action must be null. Action types:',
    '- set_param: id = a parameter id, value = number within its range.',
    '- reset_params: put every parameter back to default.',
    `- set_expression: switch the face to a built-in preset. id = one of ${(Object.keys(EXPRESSIONS) as ExpressionId[]).map((k) => `${k} (${EXPRESSION_HINTS[k]})`).join(', ')}.`,
    `- play_motion: play a built-in movement once (it eases back by itself). id = one of ${(Object.keys(MOTION_DURATION) as MotionId[]).map((k) => `${k} (${MOTION_HINTS[k]})`).join(', ')}.`,
    'For any emotion/face request use set_expression, and for any movement (jump, nod, shake, sway...) use play_motion, optionally together. Never imitate a preset by hand with many set_param entries; use set_param only for a specific value the user asks for (e.g. "turn the head 20 degrees").',
    `- set_toggle: key = one of ${TOGGLE_KEYS.join(', ')}, on = true/false.`,
    '- set_layer_visible: id = a layer id, visible = true/false.',
    '- set_layer_opacity: id = a layer id, opacity = 0..1.',
    '- redraw_layer: id = a layer id, prompt = an English description of how that single layer should look after the change (colour, shape, details). It costs image credits, so use it only when the user wants the picture itself changed, never for something a parameter or visibility can do.',
    'Use only the ids listed below. If the request is unclear or impossible, return no actions and ask or explain in "reply".',
    'Parameters:',
    params,
    'Layers:',
    layers,
  ].join('\n');
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** Checks what the model answered against the open character: unknown ids, bad types and out-of-range values are dropped or clamped, never run. */
export function parseAssistantReply(data: unknown, layerIds: ReadonlySet<string>): { actions: AssistantAction[]; dropped: number; reply: string } {
  const out: AssistantAction[] = [];
  let dropped = 0;
  const raw = isObj(data) && Array.isArray(data.actions) ? data.actions : [];
  const reply = isObj(data) && typeof data.reply === 'string' ? data.reply : '';
  for (const a of raw) {
    if (!isObj(a)) { dropped++; continue; }
    const id = typeof a.id === 'string' ? a.id : '';
    switch (a.type) {
      case 'set_param':
        if (PARAMS.some((p) => p.id === id) && typeof a.value === 'number' && Number.isFinite(a.value)) out.push({ id, type: 'set_param', value: clampParam(id, a.value) });
        else dropped++;
        break;
      case 'reset_params':
        out.push({ type: 'reset_params' });
        break;
      case 'set_expression':
        if (id in EXPRESSIONS) out.push({ id: id as ExpressionId, type: 'set_expression' });
        else dropped++;
        break;
      case 'play_motion':
        if (id in MOTION_DURATION) out.push({ id: id as MotionId, type: 'play_motion' });
        else dropped++;
        break;
      case 'set_toggle':
        if ((TOGGLE_KEYS as readonly string[]).includes(a.key as string) && typeof a.on === 'boolean') out.push({ key: a.key as ToggleKey, on: a.on, type: 'set_toggle' });
        else dropped++;
        break;
      case 'set_layer_visible':
        if (layerIds.has(id) && typeof a.visible === 'boolean') out.push({ id, type: 'set_layer_visible', visible: a.visible });
        else dropped++;
        break;
      case 'set_layer_opacity':
        if (layerIds.has(id) && typeof a.opacity === 'number' && Number.isFinite(a.opacity)) out.push({ id, opacity: Math.min(1, Math.max(0, a.opacity)), type: 'set_layer_opacity' });
        else dropped++;
        break;
      case 'redraw_layer':
        if (layerIds.has(id) && typeof a.prompt === 'string' && a.prompt.trim()) out.push({ id, prompt: a.prompt.trim().slice(0, 600), type: 'redraw_layer' });
        else dropped++;
        break;
      default:
        dropped++;
    }
  }
  // each redraw is a paid generation: more than a few in one message is more likely a misunderstanding than a request
  return { actions: out.slice(0, 12), dropped: dropped + Math.max(0, out.length - 12), reply };
}

export interface ChatTurn { content: string; role: 'assistant' | 'user' }

/** One round with a LobeHub text model; returns the model's JSON (unchecked). */
export const assistantMessages = (system: string, history: ChatTurn[]) => [{ content: system, role: 'system' as const }, ...history.slice(-12)];
