import React, { useEffect, useState } from 'react';
import { apiClient } from '../../lib/api';
import {
  TalosFloatingWindow,
  TalosWindowContent,
  TalosWindowFooter,
  TalosWindowNote,
  TalosWindowState,
} from './TalosWindow';

/**
 * Language selection window.
 *
 * The preference is platform-wide, not Business-Brain-only: a Marketing-only
 * customer sets it once and Brandzy honours it everywhere. Several languages can be
 * selected (mixed-language input is normal), and conversation, voice and report
 * languages are chosen separately because a reader and a listener need different
 * things.
 *
 * `verified` in the catalogue means this build actually ships tested copy in that
 * language. Everything else is a preference the model may honour — the window
 * says so rather than implying equal fluency.
 */

interface SupportedLanguage {
  code: string;
  name: string;
  nativeName: string;
  script: string;
  rtl: boolean;
  verified: boolean;
}

interface Preferences {
  languages: string[];
  conversationLanguage: string;
  voiceLanguage: string | null;
  reportLanguage: string;
  mixedLanguageInput: boolean;
}

export interface TalosLanguageWindowProps {
  onClose: () => void;
  onSaved?: (preferences: Preferences) => void;
}

export const TalosLanguageWindow: React.FC<TalosLanguageWindowProps> = ({ onClose, onSaved }) => {
  const [languages, setLanguages] = useState<SupportedLanguage[] | null>(null);
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [catalogue, current] = await Promise.all([
          apiClient<{ languages: SupportedLanguage[] }>('/api/brain/languages'),
          apiClient<Preferences>('/api/brain/languages/preferences'),
        ]);
        if (cancelled) return;
        setLanguages(catalogue.languages);
        setPreferences(current);
      } catch (err: any) {
        if (!cancelled) setError(err?.message ?? 'Could not load language preferences.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Toggling reads the previous state rather than the rendered one: two
  // selections that land in the same React batch must both survive.
  const toggleLanguage = (code: string) => {
    setPreferences((previous) => {
      if (!previous) return previous;
      const selected = previous.languages.includes(code);
      if (selected && previous.languages.length === 1) return previous; // keep at least one
      const next = selected
        ? previous.languages.filter((c) => c !== code)
        : [...previous.languages, code];
      return {
        ...previous,
        languages: next,
        // The conversation language must remain one the owner actually chose.
        conversationLanguage: next.includes(previous.conversationLanguage)
          ? previous.conversationLanguage
          : next[0],
        reportLanguage: next.includes(previous.reportLanguage) ? previous.reportLanguage : next[0],
        voiceLanguage:
          previous.voiceLanguage && next.includes(previous.voiceLanguage) ? previous.voiceLanguage : null,
      };
    });
  };

  const save = async () => {
    if (!preferences) return;
    setSaving(true);
    setError(null);
    try {
      // Only the fields the endpoint accepts. `updatedAt` is server-owned and
      // the schema is strict, so echoing the whole GET payload back is rejected.
      const saved = await apiClient<Preferences>('/api/brain/languages/preferences', {
        method: 'PUT',
        body: JSON.stringify({
          languages: preferences.languages,
          conversationLanguage: preferences.conversationLanguage,
          voiceLanguage: preferences.voiceLanguage,
          reportLanguage: preferences.reportLanguage,
          mixedLanguageInput: preferences.mixedLanguageInput,
        }),
      });
      onSaved?.(saved);
      onClose();
    } catch (err: any) {
      setError(err?.message ?? 'Could not save language preferences.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <TalosFloatingWindow
      title="Languages you work in"
      description="Choose every language you are comfortable using. Brandzy keeps business names, figures and financial terms exactly as written."
      eyebrow="Business Brain"
      size="wide"
      // Sits above the Brain window rather than replacing it, so the thread
      // stays visible as context and Escape returns to it.
      depth="popover"
      onClose={onClose}
    >
      <TalosWindowContent scrollable>
        {error && (
          <p className="talos-window-error" role="alert">
            {error}
          </p>
        )}
        {!languages || !preferences ? (
          <TalosWindowState title="Loading languages…" busy />
        ) : (
          <>
            <div className="talos-window-language-grid" role="group" aria-label="Languages you use">
              {languages.map((language) => {
                const selected = preferences.languages.includes(language.code);
                return (
                  <button
                    key={language.code}
                    type="button"
                    className="talos-window-language"
                    aria-pressed={selected}
                    onClick={() => toggleLanguage(language.code)}
                  >
                    <span>{language.name}</span>
                    <span className="talos-window-language-native">{language.nativeName}</span>
                  </button>
                );
              })}
            </div>

            <div className="talos-window-field">
              <label className="talos-window-label" htmlFor="conversation-language">
                Conversation language
              </label>
              <select
                id="conversation-language"
                className="talos-window-select"
                value={preferences.conversationLanguage}
                onChange={(e) =>
                  setPreferences({ ...preferences, conversationLanguage: e.target.value })
                }
              >
                {languages
                  .filter((l) => preferences.languages.includes(l.code))
                  .map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="talos-window-field">
              <label className="talos-window-label" htmlFor="report-language">
                Report language
              </label>
              <select
                id="report-language"
                className="talos-window-select"
                value={preferences.reportLanguage}
                onChange={(e) => setPreferences({ ...preferences, reportLanguage: e.target.value })}
              >
                {languages
                  .filter((l) => preferences.languages.includes(l.code))
                  .map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="talos-window-field">
              <label className="talos-window-label" htmlFor="voice-language">
                Voice language (optional)
              </label>
              <select
                id="voice-language"
                className="talos-window-select"
                value={preferences.voiceLanguage ?? ''}
                onChange={(e) =>
                  setPreferences({ ...preferences, voiceLanguage: e.target.value || null })
                }
              >
                <option value="">Same as conversation</option>
                {languages
                  .filter((l) => preferences.languages.includes(l.code))
                  .map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name}
                    </option>
                  ))}
              </select>
            </div>

            <label className="talos-window-consent" htmlFor="mixed-language">
              <input
                id="mixed-language"
                type="checkbox"
                checked={preferences.mixedLanguageInput}
                onChange={(e) =>
                  setPreferences({ ...preferences, mixedLanguageInput: e.target.checked })
                }
              />
              <span>Allow mixed-language input, for example English with Hindi or Telugu terms.</span>
            </label>

            <TalosWindowNote>
              {languages.filter((l) => l.verified).length} of {languages.length} languages have tested
              Brandzy copy in this build (
              {languages
                .filter((l) => l.verified)
                .map((l) => l.name)
                .join(', ')}
              ). Others are stored as your preference and used when a configured model supports them;
              Brandzy will not claim fluency it has not verified.
            </TalosWindowNote>
          </>
        )}
      </TalosWindowContent>

      <TalosWindowFooter layout="split">
        <button type="button" className="talos-window-button talos-window-button--ghost" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="talos-window-button talos-window-button--primary"
          onClick={save}
          disabled={saving || !preferences}
          aria-busy={saving}
        >
          {saving ? 'Saving…' : 'Save languages'}
        </button>
      </TalosWindowFooter>
    </TalosFloatingWindow>
  );
};
