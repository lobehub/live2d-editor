import { TOUCH_TIERS, TOUCH_ZONE_IDS, type TouchZoneId } from './characterPack.ts';

export type Tier = (typeof TOUCH_TIERS)[number];
export interface GeneratedLines {
  streak: { angry: string[]; annoyed: string[] };
  touch: Partial<Record<TouchZoneId, Partial<Record<Tier, string[]>>>>;
}

const MAX_LINES = 4;
const MAX_LEN = 40;

/** A flat schema (strict structured output wants every field present); `parseGeneratedLines` checks the values. */
export const LINES_SCHEMA = {
  name: 'character_lines',
  schema: {
    additionalProperties: false,
    properties: {
      streak: {
        items: { additionalProperties: false, properties: { kind: { enum: ['annoyed', 'angry'], type: 'string' }, lines: { items: { type: 'string' }, type: 'array' } }, required: ['kind', 'lines'], type: 'object' },
        type: 'array',
      },
      touch: {
        items: {
          additionalProperties: false,
          properties: { lines: { items: { type: 'string' }, type: 'array' }, tier: { enum: [...TOUCH_TIERS], type: 'string' }, zone: { enum: [...TOUCH_ZONE_IDS], type: 'string' } },
          required: ['zone', 'tier', 'lines'],
          type: 'object',
        },
        type: 'array',
      },
    },
    required: ['touch', 'streak'],
    type: 'object',
  },
  strict: true,
} as const;

export function buildLinesPrompt(persona: string, name: string, lang: string): string {
  const zh = lang.startsWith('zh');
  return [
    zh ? '你在为一个桌面宠物角色写触摸反应台词。' : 'You write touch-reaction lines for a desktop pet character.',
    zh ? `角色名：${name || '未命名'}。人设：${persona.trim()}` : `Character: ${name || 'unnamed'}. Persona: ${persona.trim()}`,
    zh
      ? '部位：head 头、face 脸、chest 胸、hands 手、belly 肚子、butt 屁股、legs 腿、feet 脚、tail 尾巴。每个部位按好感分三档：low 刚认识、mid 熟悉、high 很亲近；每档 2 句。'
      : 'Zones: head, face, chest, hands, belly, butt, legs, feet, tail. Each zone has three tiers by affection: low (just met), mid (familiar), high (very close); 2 lines per tier.',
    zh ? '连续戳同一个地方时：annoyed（有点烦）3 句，angry（生气）3 句。' : 'Poked repeatedly: 3 lines for annoyed and 3 for angry.',
    zh
      ? '要求：全年龄，不暧昧；胸和屁股是她不让碰的边界，任何好感档都只表示害羞、礼貌地制止，不撒娇。每句不超过 20 个字，口语，完全符合人设的语气，句子互不重复，不要带引号、emoji 和动作描写。'
      : 'Rules: all ages, nothing suggestive; chest and butt are boundaries she keeps at every tier, answered with shy, polite refusal only. At most 20 characters per line, spoken style, in the persona\'s voice, no repeats, no quotes, emoji or stage directions.',
    zh ? '用中文写，除非人设要求别的语言。' : 'Write in the language of the persona.',
  ].join('\n');
}

const clean = (v: unknown): string[] => {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of v) {
    const s = typeof x === 'string' ? x.trim().replace(/^["“「]|["”」]$/g, '').trim() : '';
    if (!s || s.length > MAX_LEN || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length === MAX_LINES) break;
  }
  return out;
};

/** What the model returned, checked: unknown zones / tiers and empty or over-long lines are dropped. */
export function parseGeneratedLines(data: unknown): GeneratedLines {
  const d = (data && typeof data === 'object' ? data : {}) as { streak?: unknown; touch?: unknown };
  const out: GeneratedLines = { streak: { angry: [], annoyed: [] }, touch: {} };
  if (Array.isArray(d.touch)) {
    for (const e of d.touch as { lines?: unknown; tier?: unknown; zone?: unknown }[]) {
      if (!e || !(TOUCH_ZONE_IDS as readonly string[]).includes(e.zone as string) || !(TOUCH_TIERS as readonly string[]).includes(e.tier as string)) continue;
      const lines = clean(e.lines);
      if (!lines.length) continue;
      const z = e.zone as TouchZoneId;
      out.touch[z] = { ...out.touch[z], [e.tier as Tier]: lines };
    }
  }
  if (Array.isArray(d.streak)) {
    for (const e of d.streak as { kind?: unknown; lines?: unknown }[]) {
      if (e && (e.kind === 'annoyed' || e.kind === 'angry')) out.streak[e.kind] = clean(e.lines);
    }
  }
  return out;
}
