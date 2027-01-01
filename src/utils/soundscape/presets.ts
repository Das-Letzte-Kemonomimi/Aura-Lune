import type { Language } from '../../i18n';

export interface SoundscapeVolumes {
  master: number;       // 0.0 - 1.0
  rain: number;         // 0.0 - 1.0
  vinyl: number;        // 0.0 - 1.0
  campfire: number;     // 0.0 - 1.0
  wind_chimes: number;  // 0.0 - 1.0
  cafe_brown: number;   // 0.0 - 1.0
}

export type SoundscapeChannel = Exclude<keyof SoundscapeVolumes, 'master'>;

export interface SoundscapePreset {
  id: string;
  name: Record<Language, string>;
  icon: string;
  volumes: SoundscapeVolumes;
}

export const SOUNDSCAPE_PRESETS: SoundscapePreset[] = [
  {
    id: 'lofi_study',
    name: { pl: 'Lofi Study ☕', en: 'Lofi Study ☕', de: 'Lofi Lernen ☕', fi: 'Lofi-opiskelu ☕', la: 'Studium Lofi ☕', es: 'Estudio Lofi ☕', 'pt-BR': 'Estudo Lofi ☕', fr: 'Étude Lofi ☕', ru: 'Учёба Lo-Fi ☕', ja: 'Lo-Fi 勉強 ☕', 'zh-CN': 'Lo-Fi 学习 ☕' },
    icon: '☕',
    volumes: { master: 0.5, vinyl: 0.55, cafe_brown: 0.35, rain: 0.2, campfire: 0, wind_chimes: 0 },
  },
  {
    id: 'rainy_tokyo',
    name: { pl: 'Deszczowe Tokio 🌧️', en: 'Rainy Tokyo 🌧️', de: 'Regnerisches Tokio 🌧️', fi: 'Sateinen Tokio 🌧️', la: 'Tokyo pluviosa 🌧️', es: 'Tokio lluvioso 🌧️', 'pt-BR': 'Tóquio chuvosa 🌧️', fr: 'Tokyo pluvieux 🌧️', ru: 'Дождливый Токио 🌧️', ja: '雨の東京 🌧️', 'zh-CN': '雨夜东京 🌧️' },
    icon: '🌧️',
    volumes: { master: 0.55, rain: 0.75, vinyl: 0.25, wind_chimes: 0.15, campfire: 0, cafe_brown: 0 },
  },
  {
    id: 'sakura_garden',
    name: { pl: 'Ogród Sakury 🌸', en: 'Sakura Garden 🌸', de: 'Sakura-Garten 🌸', fi: 'Kirsikkapuutarha 🌸', la: 'Hortus Sakura 🌸', es: 'Jardín de sakura 🌸', 'pt-BR': 'Jardim de sakura 🌸', fr: 'Jardin de sakura 🌸', ru: 'Сад сакуры 🌸', ja: '桜の庭園 🌸', 'zh-CN': '樱花庭院 🌸' },
    icon: '🌸',
    volumes: { master: 0.5, wind_chimes: 0.7, rain: 0.15, vinyl: 0, campfire: 0, cafe_brown: 0 },
  },
  {
    id: 'warm_hearth',
    name: { pl: 'Ciepłe Ognisko 🔥', en: 'Warm Hearth 🔥', de: 'Warmes Lagerfeuer 🔥', fi: 'Lämmin nuotio 🔥', la: 'Focus calidus 🔥', es: 'Hogar cálido 🔥', 'pt-BR': 'Lareira aconchegante 🔥', fr: 'Foyer chaleureux 🔥', ru: 'Тёплый очаг 🔥', ja: '暖かい暖炉 🔥', 'zh-CN': '温暖炉火 🔥' },
    icon: '🔥',
    volumes: { master: 0.55, campfire: 0.8, vinyl: 0.35, rain: 0, wind_chimes: 0, cafe_brown: 0 },
  },
  {
    id: 'deep_focus',
    name: { pl: 'Głęboki Focus 🎧', en: 'Deep Focus 🎧', de: 'Tiefer Fokus 🎧', fi: 'Syvä keskittyminen 🎧', la: 'Intentio profunda 🎧', es: 'Concentración 🎧', 'pt-BR': 'Foco profundo 🎧', fr: 'Concentration 🎧', ru: 'Глубокий фокус 🎧', ja: '深い集中 🎧', 'zh-CN': '深度专注 🎧' },
    icon: '🎧',
    volumes: { master: 0.45, cafe_brown: 0.65, rain: 0.3, vinyl: 0.15, campfire: 0, wind_chimes: 0 },
  },
];

export const DEFAULT_SOUNDSCAPE_VOLUMES: SoundscapeVolumes = {
  master: 0.5,
  rain: 0.0,
  vinyl: 0.0,
  campfire: 0.0,
  wind_chimes: 0.0,
  cafe_brown: 0.0,
};
