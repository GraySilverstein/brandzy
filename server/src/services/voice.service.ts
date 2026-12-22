import { getDatabase } from '../db/connection.js';
import { auditService } from './audit.service.js';

/**
 * Multilingual voice preferences (Brandzy-owned, organization-wide).
 *
 * Stored in organization_settings (no new table). A user speaks in Telugu,
 * gets an English explanation, and generates a Hindi campaign by combining
 * inputLanguage + responseLanguage per turn — the chat endpoint accepts a
 * per-message language override on top of these defaults.
 */
export interface CommunicationPreferences {
  inputLanguage: string;
  responseLanguage: string;
  uiLanguage: string;
  ttsEnabled: boolean;
  ttsVoice: string;
}

export const SUPPORTED_LANGUAGES: Array<{ code: string; label: string; romanised?: string }> = [
  { code: 'en-IN', label: 'English (India)' },
  { code: 'hi', label: 'Hindi', romanised: 'Hinglish (Romanised Hindi)' },
  { code: 'te', label: 'Telugu' },
  { code: 'ta', label: 'Tamil' },
  { code: 'kn', label: 'Kannada' },
  { code: 'ml', label: 'Malayalam' },
  { code: 'bn', label: 'Bengali' },
  { code: 'mr', label: 'Marathi' },
  { code: 'gu', label: 'Gujarati' },
  { code: 'pa', label: 'Punjabi' },
  { code: 'or', label: 'Odia' },
  { code: 'as', label: 'Assamese' },
  { code: 'en', label: 'English (International)' },
];

export const SUPPORTED_TTS_VOICES = ['Kore', 'Puck', 'Zephyr', 'Charon', 'Fenrir'];

const DEFAULTS: CommunicationPreferences = {
  inputLanguage: 'en-IN',
  responseLanguage: 'en-IN',
  uiLanguage: 'en-IN',
  ttsEnabled: false,
  ttsVoice: 'Kore',
};

const KEY_MAP: Record<keyof CommunicationPreferences, string> = {
  inputLanguage: 'comm_input_language',
  responseLanguage: 'comm_response_language',
  uiLanguage: 'comm_ui_language',
  ttsEnabled: 'comm_tts_enabled',
  ttsVoice: 'comm_tts_voice',
};

export function isSupportedLanguage(code: string): boolean {
  return SUPPORTED_LANGUAGES.some((l) => l.code === code);
}

export class VoiceService {
  public static getPreferences(organizationId: string): CommunicationPreferences {
    const db = getDatabase();
    const out = { ...DEFAULTS };
    for (const [field, key] of Object.entries(KEY_MAP) as Array<[keyof CommunicationPreferences, string]>) {
      const row = db
        .prepare(`SELECT value FROM organization_settings WHERE organization_id = ? AND key = ?`)
        .get(organizationId, key) as { value: string } | undefined;
      if (!row) continue;
      if (field === 'ttsEnabled') out.ttsEnabled = row.value === 'true';
      else if (field === 'ttsVoice') {
        if (SUPPORTED_TTS_VOICES.includes(row.value)) out.ttsVoice = row.value;
      }      else if (isSupportedLanguage(row.value)) {
        (out as any)[field] = row.value;
      } else if (field === 'inputLanguage' && row.value === '') {
        // Empty inputLanguage means automatic spoken-language detection.
        (out as any)[field] = '';
      }
    }
    return out;
  }

  public static setPreferences(
    organizationId: string,
    userId: string,
    patch: Partial<CommunicationPreferences>,
    correlationId?: string
  ): CommunicationPreferences {
    const db = getDatabase();
    // Empty inputLanguage is valid: automatic spoken-language detection.
    if (patch.inputLanguage !== undefined && patch.inputLanguage !== '' && !isSupportedLanguage(patch.inputLanguage)) {
      throw new Error(`Unsupported input language '${patch.inputLanguage}'.`);
    }
    if (patch.responseLanguage !== undefined && !isSupportedLanguage(patch.responseLanguage)) {
      throw new Error(`Unsupported response language '${patch.responseLanguage}'.`);
    }
    if (patch.uiLanguage !== undefined && !isSupportedLanguage(patch.uiLanguage)) {
      throw new Error(`Unsupported UI language '${patch.uiLanguage}'.`);
    }
    if (patch.ttsVoice !== undefined && !SUPPORTED_TTS_VOICES.includes(patch.ttsVoice)) {
      throw new Error(`Unsupported TTS voice '${patch.ttsVoice}'.`);
    }
    for (const [field, value] of Object.entries(patch) as Array<[keyof CommunicationPreferences, unknown]>) {
      const key = KEY_MAP[field];
      if (!key) continue;
      const str = String(value);
      db.prepare(
        `INSERT INTO organization_settings (id, organization_id, key, value, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(organization_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = datetime('now')`
      ).run(`orgset_${organizationId}_${key}`, organizationId, key, str, userId);
    }
    auditService.log({
      organizationId, userId, action: 'communication.preferences_updated',
      entityType: 'organization_settings', entityId: organizationId,
      correlationId, details: { patch },
    });
    return this.getPreferences(organizationId);
  }
}

export const voiceService = VoiceService;
