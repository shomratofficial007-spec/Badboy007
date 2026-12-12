import { extname } from 'node:path';

import type {
  DetectionCandidate,
  DetectionInput,
  DetectionResult,
  Diagnostic,
  LanguageAdapter,
  LanguageConfig,
  LanguagesConfig,
} from './types.ts';
import { createAdapter } from './adapters/registry.ts';

const ALIASES: Record<string, string> = {
  'c#': 'csharp',
  cs: 'csharp',
  'c-sharp': 'csharp',
  csharp: 'csharp',
  dotnet: 'csharp',
  '.net': 'csharp',
  'objective c': 'objective-c',
  objectivec: 'objective-c',
  objc: 'objective-c',
  sol: 'solidity',
  sh: 'bash',
  shell: 'bash',
  rscript: 'r',
  jl: 'julia',
  lua5: 'lua',
  sno: 'synoema',
  tn: 'turn',
  qs: 'quasar',
  lm: 'lume',
  lg: 'linguine',
  gleam: 'gleam',
  gl: 'gleam',
  moonbit: 'moonbit',
  moon: 'moonbit',
  mbt: 'moonbit',
  sleight: 'sleight',
  sl: 'sleight',
  glp: 'glp',
  'grassroots-logic': 'glp',
  qasida: 'qasida',
  fg: 'qasida',
  ion: 'ion',
  pluto: 'pluto',
  plt: 'pluto',
  vale: 'vale',
  hylo: 'hylo',
  jai: 'jai',
  hare: 'hare',
  ha: 'hare',
  zc: 'zen-c',
  zenc: 'zen-c',
  'zen-c': 'zen-c',
  'zen c': 'zen-c',
  hoon: 'hoon',
  urbit: 'hoon',
};

const STRONG_MARKERS: Record<string, string[]> = {
  csharp: ['using System;', 'namespace '],
  solidity: ['pragma solidity', 'SPDX-License-Identifier:'],
  bash: ['#!/usr/bin/env bash', 'set -euo pipefail'],
  'objective-c': ['#import <Foundation/Foundation.h>', '@autoreleasepool', '@implementation '],
  synoema: ['main ='],
  turn: ['turn {', 'spawn_link ', 'spawn_each('],
  quasar: ['tool ', 'approve '],
  ruby: ['puts '],
  lua: ['local function', 'coroutine.'],
  r: ['<-'],
  lume: ['mode: english', 'show '],
  linguine: ['call it ', 'let ', 'print '],
  gleam: ['import gleam/', 'pub fn main'],
  moonbit: ['fn main {', 'moon.pkg'],
  sleight: ['(def-fns', '(def-adts'],
  glp: [':-', '?-'],
  qasida: ['fn main() -> int', 'let mut '],
  ion: ['typedef ', ':= '],
  pluto: [],
  vale: ['exported func main', 'import stdlib.*'],
  hylo: ['public fun main', 'fun main(', 'typealias '],
  jai: ['main :: ()', '#import "Basic"'],
  hare: ['export fn main', 'use fmt;'],
  'zen-c': ['import "std/', 'fn main() {'],
  hoon: ['~&', '=/'],
};

export class LanguageDetectionError extends Error {
  readonly diagnostics: Diagnostic[];

  constructor(message: string, diagnostics: Diagnostic[]) {
    super(message);
    this.name = 'LanguageDetectionError';
    this.diagnostics = diagnostics;
  }
}

export class LanguageRouter {
  private readonly byId = new Map<string, LanguageConfig>();
  private readonly byExtension = new Map<string, LanguageConfig>();
  private readonly adapters = new Map<string, LanguageAdapter>();
  private readonly config: LanguagesConfig;

  constructor(config: LanguagesConfig) {
    this.config = config;
    for (const language of config.languages) {
      this.byId.set(language.id, language);
      for (const extension of language.extensions) {
        this.byExtension.set(extension.toLowerCase(), language);
      }
    }
  }

  get languages(): LanguageConfig[] {
    return [...this.config.languages];
  }

  get(id: string): LanguageConfig {
    const language = this.byId.get(normalizeLanguageId(id));
    if (!language) {
      throw new LanguageDetectionError(`Unknown language "${id}"`, [
        {
          severity: 'error',
          code: 'UNKNOWN_LANGUAGE',
          message: `Unknown language "${id}". Supported: ${[...this.byId.keys()].join(', ')}`,
        },
      ]);
    }
    return language;
  }

  adapter(id: string): LanguageAdapter {
    const language = this.get(id);
    let adapter = this.adapters.get(language.id);
    if (!adapter) {
      adapter = createAdapter(language);
      this.adapters.set(language.id, adapter);
    }
    return adapter;
  }

  findByExtension(filename: string): LanguageConfig | null {
    return this.byExtension.get(extname(filename).toLowerCase()) ?? null;
  }

  detect(input: DetectionInput): DetectionResult {
    if (input.explicitLanguage) {
      const id = normalizeLanguageId(input.explicitLanguage);
      const language = this.byId.get(id);
      if (!language) {
        const byExtension = input.explicitLanguage.startsWith('.')
          ? this.byExtension.get(input.explicitLanguage.toLowerCase())
          : undefined;
        if (!byExtension) {
          throw new LanguageDetectionError(
            `Unknown language "${input.explicitLanguage}"`,
            [
              {
                severity: 'error',
                code: 'UNKNOWN_LANGUAGE',
                message: `Unknown language "${input.explicitLanguage}". Supported: ${[...this.byId.keys()].join(', ')}`,
                hint: 'Use a language id such as csharp, ruby, gleam, moonbit, qasida, hare, zen-c or hoon.',
              },
            ],
          );
        }
        return result(byExtension, 1, `explicit extension ${input.explicitLanguage}`, this.byId);
      }
      return result(language, 1, `explicit language ${language.id}`, this.byId);
    }

    const scores = new Map<string, DetectionCandidate>();

    const add = (language: LanguageConfig, confidence: number, reason: string): void => {
      const existing = scores.get(language.id);
      if (!existing || existing.confidence < confidence) {
        scores.set(language.id, { language: language.id, confidence, reason });
      }
    };

    let filenameLanguage: LanguageConfig | null = null;
    if (input.filename) {
      filenameLanguage = this.findByExtension(input.filename);
      if (filenameLanguage) {
        add(filenameLanguage, 0.95, `file extension ${extname(input.filename)}`);
      }
    }

    const source = input.source ?? '';
    // Content detection runs whenever the filename did not resolve to a
    // language (no filename, or an unknown extension such as `script`), so a
    // shebang or distinctive markers still identify the program.
    if (source && !filenameLanguage) {
      // The first line is the only place a shebang is meaningful.
      const firstLine = source.split(/\r?\n/, 1)[0] ?? '';
      if (firstLine.startsWith('#!')) {
        const lower = firstLine.toLowerCase();
        const shebangMatches = this.config.languages
          .filter((language) =>
            language.shebangs.some((token) => new RegExp(`(?:^|[\\s/])${escapeRegExp(token.toLowerCase())}(?:\\s|$)`).test(lower)),
          )
          .sort((left, right) => left.id.localeCompare(right.id));
        for (const language of shebangMatches) {
          add(language, language.id === 'bash' ? 0.9 : 0.88, `shebang ${firstLine.trim()}`);
        }
      }

      const lower = source.toLowerCase();
      for (const language of this.config.languages) {
        const markers = language.markers.filter((marker) => lower.includes(marker.toLowerCase()));
        if (markers.length === 0) continue;

        const strong = (STRONG_MARKERS[language.id] ?? []).filter((marker) =>
          lower.includes(marker.toLowerCase()),
        );
        if (strong.length > 0) {
          add(
            language,
            0.8 + Math.min(0.14, 0.03 * (strong.length - 1)),
            `strong markers: ${strong.slice(0, 3).join(', ')}`,
          );
          continue;
        }
        if (markers.length >= 2) {
          add(
            language,
            Math.min(0.8, 0.55 + 0.05 * markers.length),
            `markers: ${markers.slice(0, 3).join(', ')}`,
          );
        } else if (markers.length === 1) {
          // A single marker counts only when it is distinctive: long enough
          // to not be a generic word (`end`, `let`) and owned by exactly one
          // language in the registry.
          const marker = markers[0];
          const owners = this.config.languages.filter((entry) =>
            entry.markers.some((candidate) => candidate.toLowerCase() === marker.toLowerCase()),
          );
          if (owners.length === 1 && marker.trim().length >= 4) {
            add(language, 0.72, `marker: ${marker}`);
          }
        }
      }

      // Content heuristics for constructs that have no unique filename.
      if (/^\s*(?:let\s+\w+\s*=\s*)?turn\s*(?:\([^)]*\))?\s*\{/m.test(source)) {
        add(this.get('turn'), 0.94, 'Turn actor block');
      }
      if (/^\s*main\s*=/m.test(source)) {
        add(this.get('synoema'), 0.9, 'Synoema main binding');
      }
      if (/^\s*tool\s+[A-Za-z_]\w*\s*:/m.test(source)) {
        add(this.get('quasar'), 0.86, 'Quasar tool registry');
      }
      if (/^\s*mode\s*:\s*english\s*$/m.test(source) && /^\s*show\s+/m.test(source)) {
        add(this.get('lume'), 0.88, 'LUME English mode');
      }
      if (/^\s*Let\s+\w+\s+be\s+/m.test(source) && /^\s*Print\s+/m.test(source)) {
        add(this.get('linguine'), 0.86, 'Linguine controlled English');
      }
      if (/^\s*import\s+gleam\//m.test(source) || /^\s*pub\s+fn\s+main\s*\(/m.test(source)) {
        add(this.get('gleam'), 0.9, 'Gleam import/main');
      }
      if (/^\s*fn\s+main\s*\{/m.test(source)) {
        add(this.get('moonbit'), 0.88, 'MoonBit main block');
      }
      if (/^\s*\(def-(?:fns|adts)\b/m.test(source)) {
        add(this.get('sleight'), 0.9, 'Sleight dependent definition');
      }
      if (/^\s*[a-z]\w*\([^)\n]*\)\s*:-/m.test(source) || /^\s*\w+\([^)\n]*\)\s*\.\s*$/m.test(source)) {
        add(this.get('glp'), 0.8, 'GLP clause');
      }
      if (/^\s*fn\s+main\s*\([^)]*\)\s*->\s*int\b/m.test(source)) {
        add(this.get('qasida'), 0.87, 'Qasida main signature');
      }
      if (/^\s*main\s*\([^)]*\)\s*\{/m.test(source) && !/^\s*export\s+fn\s+main/m.test(source)) {
        add(this.get('ion'), 0.84, 'Ion main function');
      }
      if (/^\s*exported\s+func\s+main\s*\(/m.test(source)) {
        add(this.get('vale'), 0.9, 'Vale exported main');
      }
      if (/^\s*public\s+fun\s+main\s*\(/m.test(source)) {
        add(this.get('hylo'), 0.9, 'Hylo public main');
      }
      if (/^\s*main\s*::\s*\(/m.test(source)) {
        add(this.get('jai'), 0.88, 'Jai main declaration');
      }
      if (/^\s*export\s+fn\s+main\s*\(/m.test(source)) {
        add(this.get('hare'), 0.9, 'Hare exported main');
      }
      if (/^\s*import\s+"std\//m.test(source) && /^\s*fn\s+main\s*\(/m.test(source)) {
        add(this.get('zen-c'), 0.88, 'Zen C std import');
      }
      if (/^\s*~&/m.test(source) || /^\s*\|=/m.test(source)) {
        add(this.get('hoon'), 0.86, 'Hoon rune');
      }
      if (/^\s*[A-Za-z_]\w*\s*=\s*[A-Z]\w*\s*\(/m.test(source)) {
        add(this.get('pluto'), 0.8, 'Pluto template call');
      }
    }

    const candidates = [...scores.values()].sort(
      (left, right) => right.confidence - left.confidence || left.language.localeCompare(right.language),
    );
    if (candidates.length === 0) {
      throw new LanguageDetectionError('Cannot determine the programming language', [
        {
          severity: 'error',
          code: 'LANGUAGE_NOT_DETECTED',
          message: 'Cannot determine the programming language from the filename, shebang or content',
          hint: `Pass --lang explicitly. Supported languages: ${[...this.byId.keys()].join(', ')}.`,
        },
      ]);
    }

    const winner = this.byId.get(candidates[0].language);
    if (!winner) {
      throw new LanguageDetectionError(`Detected unknown language "${candidates[0].language}"`, []);
    }
    return result(winner, candidates[0].confidence, candidates[0].reason, this.byId, candidates);
  }
}

function result(
  language: LanguageConfig,
  confidence: number,
  reason: string,
  byId: Map<string, LanguageConfig>,
  candidates?: DetectionCandidate[],
): DetectionResult {
  return {
    language: language.id,
    confidence,
    reason,
    candidates:
      candidates ??
      [...byId.values()].map((entry) => ({
        language: entry.id,
        confidence: entry.id === language.id ? confidence : 0,
        reason: entry.id === language.id ? reason : 'not matched',
      })),
  };
}

function normalizeLanguageId(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/^\./, '');
  return ALIASES[normalized] ?? normalized;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
