/** Human-readable English name for a locale's base language (e.g. bn-BD -> Bengali (Bangla)). */
export function resolveLanguageName(voiceLanguage: string): string {
  const base = voiceLanguage.trim().toLowerCase().split(/[-_]/)[0];
  if (!base || base === 'bn') return 'Bengali (Bangla)';
  if (base === 'en') return 'English';
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(base);
    if (name && name.toLowerCase() !== base) return name;
  } catch {
    // Older runtimes may not support Intl.DisplayNames; fall back to the raw code.
  }
  return base;
}

/**
 * Shared reply-language instruction: default to the app-selected locale in
 * pure form, but honor an explicit user request to switch for that reply.
 */
export function buildLanguageInstruction(voiceLanguage: string): string {
  const locale = voiceLanguage.trim() || 'bn-BD';
  const language = resolveLanguageName(locale);
  const fallback = locale.toLowerCase().split(/[-_]/)[0] === 'bn'
    ? 'If you do not know a Bangla word, use a Bangla transliteration or a simpler Bangla phrase instead of foreign characters.'
    : `If you do not know a word in ${language}, use a plain word in that same language instead of foreign characters.`;
  return 'Language preference: ' + locale + '. Reply by default in ' + language + ', in pure form, even if the user writes in another language. If the user explicitly asks you to reply in a different language, follow that request for that reply. Never mix multiple languages in prose; code, commands, URLs, file paths, API identifiers, and proper nouns may stay in their original form. ' + fallback;
}
