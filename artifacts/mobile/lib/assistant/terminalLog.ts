export const MAX_TERMINAL_LOG_ENTRIES = 500;
const MAX_LINE_LENGTH = 2000;

export interface TerminalLogEntry {
  id: number;
  text: string;
  timestamp: string;
}

let nextId = 1;

export function redactTerminalText(text: string): string {
  return text
    .replace(/(authorization\s*:\s*bearer\s+)\S+/gi, '$1[REDACTED]')
    .replace(/(x-badboy-terminal-token\s*[:=]\s*)\S+/gi, '$1[REDACTED]')
    .replace(/(token\s*[:=]\s*)\S+/gi, '$1[REDACTED]')
    .replace(/(api[_-]?key\s*[:=]\s*)\S+/gi, '$1[REDACTED]');
}

export function appendTerminalLog(
  entries: TerminalLogEntry[],
  text: string,
  timestamp: string = new Date().toISOString(),
  maxEntries: number = MAX_TERMINAL_LOG_ENTRIES,
): TerminalLogEntry[] {
  const lines = redactTerminalText(text).split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length === 0) return entries;
  const additions = lines.map((line) => ({
    id: nextId++,
    text: line.slice(0, MAX_LINE_LENGTH),
    timestamp,
  }));
  const combined = [...entries, ...additions];
  return combined.length > maxEntries ? combined.slice(combined.length - maxEntries) : combined;
}
