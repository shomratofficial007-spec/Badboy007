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
  return 'Language preference: ' + locale + '. Reply by default in ' + resolveLanguageName(locale) + ', the language for this locale, in pure form, even if the user writes in another language. If the user explicitly asks you to reply in a different language, follow that request for that reply. Never mix multiple languages in one response.';
}
