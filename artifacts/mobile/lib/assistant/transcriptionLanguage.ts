/**
 * Convert a locale to ISO-639-1; an empty result leaves language detection to
 * the transcription provider. Three-letter bases (for example `yue` for
 * Cantonese) must not be coerced to English: they are valid languages, just not
 * ISO-639-1, so the provider's own detection is safer than a wrong hint.
 */
export function getTranscriptionLanguageCode(language: string): string {
  const normalized = language.trim().toLowerCase();
  if (!normalized) return '';
  const languageCode = normalized.split(/[-_]/, 1)[0] ?? '';
  return /^[a-z]{2}$/.test(languageCode) ? languageCode : '';
}
