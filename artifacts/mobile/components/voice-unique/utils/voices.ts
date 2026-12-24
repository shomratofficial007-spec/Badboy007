export type VoiceGender = 'female' | 'male' | 'neutral';

export type Voice = {
  id: string;
  name: string;
  locale: string;
  gender: VoiceGender;
  tag?: string;
  wave: number[];
  ready: boolean;
};

export const CORE_VOICES: Voice[] = [
  {
    id: 'bn-nabanita',
    name: 'Nabanita',
    locale: 'bn-BD',
    gender: 'female',
    tag: 'নরম · স্পষ্ট',
    wave: [0.3, 0.55, 0.8, 0.45, 0.7, 0.35, 0.9, 0.5, 0.65, 0.4],
    ready: true,
  },
  {
    id: 'bn-ananya',
    name: 'Ananya',
    locale: 'bn-IN',
    gender: 'female',
    tag: 'উষ্ণ · প্রবাহিত',
    wave: [0.4, 0.7, 0.5, 0.85, 0.35, 0.6, 0.75, 0.45, 0.55, 0.3],
    ready: true,
  },
  {
    id: 'bn-pradeep',
    name: 'Pradeep',
    locale: 'bn-BD',
    gender: 'male',
    tag: 'গম্ভীর · স্থির',
    wave: [0.5, 0.35, 0.7, 0.55, 0.4, 0.8, 0.45, 0.65, 0.3, 0.6],
    ready: true,
  },
  {
    id: 'bn-bashkar',
    name: 'Bashkar',
    locale: 'bn-IN',
    gender: 'male',
    tag: 'পরিষ্কার · দ্রুত',
    wave: [0.6, 0.45, 0.75, 0.4, 0.85, 0.5, 0.35, 0.7, 0.55, 0.4],
    ready: true,
  },
];

export const CLOUD_VOICES: Voice[] = [
  {
    id: 'en-aria',
    name: 'Aria',
    locale: 'en-US',
    gender: 'female',
    tag: 'Bright · Natural',
    wave: [0.35, 0.6, 0.45, 0.8, 0.5, 0.7, 0.4, 0.65, 0.55, 0.3],
    ready: false,
  },
  {
    id: 'en-jenny',
    name: 'Jenny',
    locale: 'en-US',
    gender: 'female',
    tag: 'Friendly · Clear',
    wave: [0.5, 0.4, 0.7, 0.55, 0.35, 0.8, 0.45, 0.6, 0.5, 0.4],
    ready: false,
  },
  {
    id: 'en-guy',
    name: 'Guy',
    locale: 'en-US',
    gender: 'male',
    tag: 'Calm · Deep',
    wave: [0.45, 0.7, 0.4, 0.6, 0.75, 0.35, 0.55, 0.5, 0.65, 0.4],
    ready: false,
  },
  {
    id: 'en-amber',
    name: 'Amber',
    locale: 'en-US',
    gender: 'female',
    tag: 'Warm · Soft',
    wave: [0.3, 0.55, 0.7, 0.4, 0.65, 0.5, 0.8, 0.35, 0.6, 0.45],
    ready: false,
  },
];
