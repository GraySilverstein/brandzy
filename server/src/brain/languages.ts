import { getDatabase } from '../db/connection.js';
import type { LanguagePreferencesInput } from './types.js';

/**
 * Language registry.
 *
 * `verified` means the deterministic templates in this build actually produce
 * that language. Everything else is a user-selectable preference that the model
 * may honour when a real provider is configured — we never claim equal fluency,
 * and the deterministic fallback says so in one line instead of pretending.
 */

export interface SupportedLanguage {
  code: string;
  name: string;
  nativeName: string;
  script: string;
  rtl: boolean;
  /** True only when tested deterministic copy exists in this build. */
  verified: boolean;
}

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  { code: 'en', name: 'English', nativeName: 'English', script: 'Latin', rtl: false, verified: true },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', script: 'Devanagari', rtl: false, verified: false },
  { code: 'te', name: 'Telugu', nativeName: 'తెలుగు', script: 'Telugu', rtl: false, verified: false },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', script: 'Tamil', rtl: false, verified: false },
  { code: 'kn', name: 'Kannada', nativeName: 'ಕನ್ನಡ', script: 'Kannada', rtl: false, verified: false },
  { code: 'ml', name: 'Malayalam', nativeName: 'മലയാളം', script: 'Malayalam', rtl: false, verified: false },
  { code: 'mr', name: 'Marathi', nativeName: 'मराठी', script: 'Devanagari', rtl: false, verified: false },
  { code: 'bn', name: 'Bengali', nativeName: 'বাংলা', script: 'Bengali', rtl: false, verified: false },
  { code: 'gu', name: 'Gujarati', nativeName: 'ગુજરાતી', script: 'Gujarati', rtl: false, verified: false },
  { code: 'pa', name: 'Punjabi', nativeName: 'ਪੰਜਾਬੀ', script: 'Gurmukhi', rtl: false, verified: false },
  { code: 'or', name: 'Odia', nativeName: 'ଓଡ଼ିଆ', script: 'Odia', rtl: false, verified: false },
  { code: 'ur', name: 'Urdu', nativeName: 'اردو', script: 'Arabic', rtl: true, verified: false },
  { code: 'as', name: 'Assamese', nativeName: 'অসমীয়া', script: 'Bengali', rtl: false, verified: false },
  { code: 'kok', name: 'Konkani', nativeName: 'कोंकणी', script: 'Devanagari', rtl: false, verified: false },
  { code: 'other', name: 'Other', nativeName: 'Other', script: 'Unspecified', rtl: false, verified: false },
];

const CODES = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

export function isSupportedLanguage(code: string): boolean {
  return CODES.has(code.toLowerCase());
}

export function languageLabel(code: string): string {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code.toLowerCase())?.name ?? code;
}

export interface StoredLanguagePreferences {
  languages: string[];
  conversationLanguage: string;
  voiceLanguage: string | null;
  reportLanguage: string;
  mixedLanguageInput: boolean;
  updatedAt: string | null;
}

const DEFAULT_PREFERENCES: StoredLanguagePreferences = {
  languages: ['en'],
  conversationLanguage: 'en',
  voiceLanguage: null,
  reportLanguage: 'en',
  mixedLanguageInput: true,
  updatedAt: null,
};

function parseLanguages(raw: string | null): string[] {
  if (!raw) return ['en'];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return ['en'];
    const codes = parsed.filter((v): v is string => typeof v === 'string' && isSupportedLanguage(v)).map((v) => v.toLowerCase());
    return codes.length > 0 ? Array.from(new Set(codes)) : ['en'];
  } catch {
    return ['en'];
  }
}

export function getLanguagePreferences(userId: string): StoredLanguagePreferences {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT languages_json, conversation_language, voice_language, report_language, mixed_language_input, updated_at
       FROM user_language_preferences WHERE user_id = ?`
    )
    .get(userId) as any;
  if (!row) return { ...DEFAULT_PREFERENCES };
  return {
    languages: parseLanguages(row.languages_json),
    conversationLanguage: row.conversation_language ?? 'en',
    voiceLanguage: row.voice_language ?? null,
    reportLanguage: row.report_language ?? 'en',
    mixedLanguageInput: Boolean(row.mixed_language_input),
    updatedAt: row.updated_at ?? null,
  };
}

export class LanguagePreferenceError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 400, code = 'INVALID_LANGUAGE_PREFERENCE') {
    super(message);
    this.name = 'LanguagePreferenceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

/**
 * Persist preferences. The conversation language must be one of the languages
 * the user said they are comfortable in; otherwise the UI could switch the
 * Brain into a language the owner never selected.
 */
export function saveLanguagePreferences(userId: string, input: LanguagePreferencesInput): StoredLanguagePreferences {
  const db = getDatabase();
  const languages = Array.from(new Set(input.languages.map((l) => l.toLowerCase())));

  for (const code of [...languages, input.conversationLanguage.toLowerCase(), input.reportLanguage.toLowerCase()]) {
    if (!isSupportedLanguage(code)) {
      throw new LanguagePreferenceError(`Unsupported language: ${code}.`, 400, 'UNSUPPORTED_LANGUAGE');
    }
  }

  const conversation = input.conversationLanguage.toLowerCase();
  const report = input.reportLanguage.toLowerCase();
  const voice = input.voiceLanguage ? input.voiceLanguage.toLowerCase() : null;

  if (!languages.includes(conversation)) {
    throw new LanguagePreferenceError(
      'The conversation language must be one of the languages you selected.',
      400,
      'CONVERSATION_LANGUAGE_NOT_SELECTED'
    );
  }
  if (voice && !isSupportedLanguage(voice)) {
    throw new LanguagePreferenceError(`Unsupported voice language: ${voice}.`, 400, 'UNSUPPORTED_LANGUAGE');
  }

  db.prepare(
    `INSERT INTO user_language_preferences
       (user_id, languages_json, conversation_language, voice_language, report_language, mixed_language_input, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))
     ON CONFLICT(user_id) DO UPDATE SET
       languages_json = excluded.languages_json,
       conversation_language = excluded.conversation_language,
       voice_language = excluded.voice_language,
       report_language = excluded.report_language,
       mixed_language_input = excluded.mixed_language_input,
       updated_at = excluded.updated_at`
  ).run(userId, JSON.stringify(languages), conversation, voice, report, input.mixedLanguageInput ? 1 : 0);

  return getLanguagePreferences(userId);
}

/** Public catalogue for the language window. Never includes internal state. */
export function listLanguages(): Array<Omit<SupportedLanguage, never>> {
  return SUPPORTED_LANGUAGES.map((l) => ({ ...l }));
}
