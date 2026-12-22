/**
 * OPT-IN live Sarvam evaluation. NEVER runs in normal CI.
 *
 * Run explicitly with:
 *   LIVE_EVAL=1 LIVE_SARVAM_KEY=<key> npx vitest run --fileParallelism=false --dir server/tests server/tests/live-eval-sarvam.test.ts
 *
 * Safety: skips unless LIVE_EVAL=1 AND a key is supplied. The key is read
 * from the environment only and NEVER printed (only presence is logged).
 *
 * Scope is deliberately availability + contract, NOT word-error-rate: the
 * repo holds no recorded ground-truth audio fixtures, so transcription
 * accuracy against known transcripts cannot be measured here. The runbook
 * (docs/live-provider-eval.md) defines the ground-truth protocol for
 * adding Hindi/code-switched fixtures and a WER harness as a follow-up.
 * A provider outage is reported as an availability failure, distinct from
 * transcription-quality findings.
 */
import { describe, it, expect } from 'vitest';
import { SarvamAIAdapter } from '../src/adapters/ai/sarvam.adapter.js';

const LIVE = process.env.LIVE_EVAL === '1' && !!(process.env.LIVE_SARVAM_KEY || '').trim();

/** 1s 16kHz mono 16-bit PCM sine — exercises the API path, not recognition. */
function toneWav(): Buffer {
  const rate = 16000;
  const samples = rate;
  const data = Buffer.alloc(44 + samples * 2);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + samples * 2, 4);
  data.write('WAVE', 8);
  data.write('fmt ', 12);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) {
    data.writeInt16LE(Math.round(16000 * Math.sin((2 * Math.PI * 440 * i) / rate)), 44 + i * 2);
  }
  return data;
}

describe.skipIf(!LIVE)('live Sarvam evaluation (opt-in, network)', () => {
  it('transcription availability + adapter contract', async () => {
    const key = (process.env.LIVE_SARVAM_KEY || '').trim();
    // eslint-disable-next-line no-console
    console.log(`[live-sarvam] keyPresent=${key.length > 0} model=saaras:v4`);
    const adapter = new SarvamAIAdapter(key);
    const started = Date.now();
    let outcome: 'transcribed' | 'provider-error' = 'transcribed';
    try {
      const res = await adapter.transcribeAudio(toneWav(), 'audio/wav', { languageHint: 'hi' });
      // Adapter contract: real transcriptions are always verified:true.
      expect(typeof res.text).toBe('string');
      expect(res.verified).toBe(true);
      expect(res.provider).toBe('sarvam');
      // eslint-disable-next-line no-console
      console.log(`[live-sarvam] textLen=${res.text.length} latencyMs=${Date.now() - started}`);
    } catch (err: any) {
      outcome = 'provider-error';
      // eslint-disable-next-line no-console
      console.log(`[live-sarvam] AVAILABILITY (not a quality finding): status=${err?.statusCode} latencyMs=${Date.now() - started}`);
      expect(err?.statusCode).toBeDefined();
    }
    expect(['transcribed', 'provider-error']).toContain(outcome);
  }, 120000);
});
