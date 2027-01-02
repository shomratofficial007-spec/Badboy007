import {
  badboyVoicePresetsForLanguage,
  isReadAloudAvailable,
  speak,
  stopSpeaking,
} from './voice';
import { applyPronunciationDictionary, type PronunciationDictionary } from './jarvisVoicePhase3';

export type VoiceSelfTestStatus = 'idle' | 'running' | 'ok' | 'failed';

/** Owner-facing note: does the current language have Badboy Bangla presets? */
export function describeBanglaVoiceAvailability(voiceLanguage: string): string {
  const lang = (voiceLanguage || '').trim();
  const isBn = lang.toLowerCase().startsWith('bn');
  if (!isBn) {
    return 'বর্তমান ভাষা বাংলা নয়। বাংলা TTS পরীক্ষা করতে ভাষা বাংলায় সেট করুন।';
  }
  const presets = badboyVoicePresetsForLanguage(lang);
  const count = (presets.female?.length ?? 0) + (presets.male?.length ?? 0);
  if (count > 0) {
    return `বাংলা Badboy voice আছে (${count}টি preset)। নিচের Test Voice দিয়ে ফোনে শুনে যাচাই করুন।`;
  }
  return 'এই বাংলা locale-এর জন্য Badboy preset এখনো নেই। Search থেকে অন্য voice নিন।';
}

export function getVoiceSelfTestSample(voiceLanguage: string): { text: string; language: string } {
  const lang = (voiceLanguage || '').trim() || 'bn-BD';
  if (lang.toLowerCase().startsWith('bn')) {
    return { text: 'হ্যালো, আমি ব্যাডবয়। ভয়েস টেস্ট সফল।', language: lang };
  }
  return { text: 'Hello, I am Badboy. Voice test successful.', language: lang };
}

/**
 * Runs a one-shot TTS self-test using the selected Badboy voice.
 * Always reports success/failure via onStatus — never fails silently.
 */
export function runVoiceSelfTest(options: {
  voiceLanguage: string;
  voiceIdentifier?: string | null;
  voiceOutputEnabled: boolean;
  pronunciationDictionary?: PronunciationDictionary;
  onStatus: (status: VoiceSelfTestStatus, message: string) => void;
}): void {
  if (!options.voiceOutputEnabled) {
    options.onStatus('failed', 'Voice Output বন্ধ আছে। Settings-এ চালু করুন।');
    return;
  }
  if (!isReadAloudAvailable()) {
    options.onStatus('failed', 'এই ডিভাইসে TTS engine পাওয়া যায়নি।');
    return;
  }
  const sample = getVoiceSelfTestSample(options.voiceLanguage);
  options.onStatus('running', 'ভয়েস টেস্ট চলছে…');
  try {
    stopSpeaking();
  } catch {
    /* ignore */
  }
  const started = speak(
    applyPronunciationDictionary(sample.text, options.pronunciationDictionary ?? {}),
    sample.language,
    {
      onDone: () => options.onStatus('ok', 'টেস্ট সফল — কণ্ঠ শোনা গেছে।'),
      onStopped: () => options.onStatus('failed', 'ভয়েস টেস্ট বাতিল হয়েছে।'),
      onError: (err) =>
        options.onStatus(
          'failed',
          err instanceof Error ? err.message : 'TTS ব্যর্থ হয়েছে। স্ক্রিনে এই বার্তা দেখা যাচ্ছে।',
        ),
    },
    options.voiceIdentifier ?? null,
  );
  if (!started) {
    options.onStatus('failed', 'TTS শুরু হয়নি। Voice Output, ইন্টারনেট ও voice preset চেক করুন।');
  }
}
