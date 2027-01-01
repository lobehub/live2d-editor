import { CLONE_MIN_RECOMMENDED_SEC } from '../../../lib/voiceCloneAudio.ts';
import type { VoiceVendor } from '../../../platform/index.ts';
import { getLang, type Lang } from '../../i18n.ts';

export interface CloneProviderSpec {
  descKey:
    | 'voices.eng.qwen3Desc'
    | 'voices.eng.minimaxDesc'
    | 'voices.eng.fishDesc'
    | 'voices.eng.elevenDesc';
  idealRange: string;
  label: string;
  minRecommendedSec: number;
  model: string;
  recommended?: boolean;
  value: VoiceVendor;
}

export const CLONE_PROVIDERS: CloneProviderSpec[] = [
  {
    descKey: 'voices.eng.qwen3Desc',
    idealRange: '10–30s',
    label: 'Qwen3-TTS',
    minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC,
    model: 'qwen3-tts-1.7b',
    recommended: true,
    value: 'qwen3',
  },
  {
    descKey: 'voices.eng.minimaxDesc',
    idealRange: '10–30s',
    label: 'MiniMax',
    minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC,
    model: 'speech-2.8-turbo',
    value: 'minimax',
  },
  {
    descKey: 'voices.eng.fishDesc',
    idealRange: '10–45s',
    label: 'Fish Audio',
    minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC,
    model: 's2.1-pro',
    value: 'fishaudio',
  },
  {
    descKey: 'voices.eng.elevenDesc',
    idealRange: '15–60s',
    label: 'ElevenLabs',
    minRecommendedSec: CLONE_MIN_RECOMMENDED_SEC,
    model: 'eleven_v4',
    value: 'elevenlabs',
  },
];

export const VENDOR_LABEL: Record<VoiceVendor, string> = {
  elevenlabs: 'ElevenLabs',
  fishaudio: 'Fish Audio',
  minimax: 'MiniMax',
  qwen3: 'Qwen3-TTS',
};

export const QUICK_VOICE_TAGS: Record<Lang, string[]> = {
  en: ['Anime', 'Bright', 'Warm', 'Cool', 'Narrator', 'Japanese', 'Chinese'],
  ja: ['少女', '元気', '癒やし', 'クール', 'ナレーション', '日本語', 'バイリンガル'],
  zh: ['少女', '元气', '中文', '御姐', '治愈', '低沉', '日语'],
};

export interface AuditionPreset {
  id: string;
  label: string;
  text: string;
}

export const AUDITION_PRESETS: Record<Lang, AuditionPreset[]> = {
  en: [
    { id: 'greet', label: 'Cheerful', text: 'Good morning! The stage lights are all set — ready to rehearse together?' },
    { id: 'calm', label: 'Gentle', text: 'Take a deep breath and unwind. Everything went wonderfully today.' },
    { id: 'surprised', label: 'Playful', text: 'Wait, seriously? You finished the whole setup before I even got here!' },
    { id: 'jp', label: 'Japanese', text: 'おはよう先輩！今日のステージも一緒に楽しもうね！' },
  ],
  ja: [
    { id: 'greet', label: '元気にあいさつ', text: 'おはよう先輩！ステージの照明もばっちりだよ、今日も一緒にリハーサルしようね！' },
    { id: 'calm', label: 'おやすみ', text: '今日もおつかれさま。ゆっくり深呼吸して、また明日も頑張ろうね。' },
    { id: 'surprised', label: '驚きリアクション', text: 'えっ、本当にもう準備終わったの？さすが先輩、頼りになるなぁ！' },
    { id: 'en', label: '英語セリフ', text: 'Hey there! Welcome back to the studio — let us try something fun today.' },
  ],
  zh: [
    { id: 'greet', label: '元气问候', text: '前辈早上好呀！今天的舞台灯光已经调好了，我们一起开始排练吧～' },
    { id: 'calm', label: '温柔晚安', text: '今天辛苦啦，别再熬夜看屏幕了，早点休息，明天我们继续并肩作战。' },
    { id: 'surprised', label: '惊讶互动', text: '欸？真的假的，你居然这么快就把全套表情和动作都调顺了呀！' },
    { id: 'jp', label: '日语台词', text: 'おはよう先輩！今日のステージも一緒に楽しもうね！' },
  ],
};

export const MIC_TELEPROMPTER: Record<Lang, string> = {
  en: 'Good morning everyone! Welcome back to our studio. Today is a bright, peaceful day, and I am testing my voice so every line sounds natural, clear, and full of expression — whether we are chatting calmly or celebrating a great surprise!',
  ja: 'おはようございます！今日もスタジオへようこそ。落ち着いた普段の話し方から、ちょっと嬉しくて弾む声まで、自然なリズムで十五秒ほどはっきり読み上げてみましょう。息継ぎも無理なく、そのままの声で大丈夫です。',
  zh: '大家好，欢迎来到今天的录音棚。请用你平时最自然、放松的语速清晰地读完这段话：从平静的日常问候，到微微上扬的轻快语气，保持距离麦克风约十五厘米，避免突然靠近或拍打桌面，大约十五秒就足够提取出非常清晰的声纹啦。',
};

export const getQuickTags = (): string[] => QUICK_VOICE_TAGS[getLang()] ?? QUICK_VOICE_TAGS.zh;
export const getAuditionPresets = (): AuditionPreset[] => AUDITION_PRESETS[getLang()] ?? AUDITION_PRESETS.zh;
export const getMicTeleprompter = (): string => MIC_TELEPROMPTER[getLang()] ?? MIC_TELEPROMPTER.zh;
