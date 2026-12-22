import { describe, it, expect } from 'vitest';
import {
  validateAudioUpload,
  estimateAudioDurationSeconds,
  VOICE_UPLOAD_MAX_BYTES,
  VOICE_UPLOAD_MAX_DURATION_SECONDS,
} from '../src/routes/conversation.routes.js';

/** 512-byte buffers so the minimum-size gate never masks structural verdicts. */
function buf(fill?: (b: Buffer) => void): Buffer {
  const b = Buffer.alloc(512, 0);
  fill?.(b);
  return b;
}

describe('Voice structural validation (adversarial)', () => {
  it('rejects truncated and tiny buffers before any provider call', () => {
    expect(validateAudioUpload(Buffer.alloc(0)).ok).toBe(false);
    expect(validateAudioUpload(Buffer.alloc(16)).reason).toBe('too_small');
    // Full-size buffer with only a bare RIFF tag fails structurally, not on size.
    expect(validateAudioUpload(buf((b) => b.write('RIFF', 0))).reason).toBe('wav_missing_wave');
  });

  it('rejects malformed WAV variants', () => {
    // RIFF without WAVE marker.
    expect(validateAudioUpload(buf((b) => { b.write('RIFF', 0); b.write('XXXX', 8); b.write('fmt ', 12); })).ok).toBe(false);
    // WAVE without fmt chunk.
    expect(validateAudioUpload(buf((b) => { b.write('RIFF', 0); b.write('WAVE', 8); })).reason).toBe('wav_missing_fmt');
    // Valid minimal WAV passes.
    expect(validateAudioUpload(buf((b) => { b.write('RIFF', 0); b.write('WAVE', 8); b.write('fmt ', 12); })).ok).toBe(true);
  });

  it('rejects invalid WebM and Ogg structures', () => {
    // EBML without DocType.
    expect(validateAudioUpload(buf((b) => { b[0] = 0x1a; b[1] = 0x45; b[2] = 0xdf; b[3] = 0xa3; })).reason).toBe('ebml_missing_doctype');
    // Ogg with non-zero version.
    expect(validateAudioUpload(buf((b) => { b.write('OggS', 0); b[4] = 0x01; b.write('vorbis', 28); })).reason).toBe('ogg_bad_version');
    // Ogg without codec header.
    expect(validateAudioUpload(buf((b) => { b.write('OggS', 0); b[4] = 0x00; })).reason).toBe('ogg_missing_codec');
    // Valid Ogg Vorbis passes.
    expect(validateAudioUpload(buf((b) => { b.write('OggS', 0); b[4] = 0x00; b.write('vorbis', 28); })).ok).toBe(true);
  });

  it('rejects incorrect MP4 brands and sizes, bad FLAC and MP3 frames', () => {
    const ftyp = (b: Buffer) => { b.writeUInt32BE(512, 0); b.write('ftyp', 4); };
    // Unknown brand.
    expect(validateAudioUpload(buf((b) => { ftyp(b); b.write('XXXX', 8); })).reason).toBe('mp4_bad_brand');
    // Sane brand but impossible size.
    expect(validateAudioUpload(buf((b) => { b.writeUInt32BE(4, 0); b.write('ftyp', 4); b.write('M4A ', 8); })).reason).toBe('mp4_bad_size');
    // Valid M4A passes.
    expect(validateAudioUpload(buf((b) => { ftyp(b); b.write('M4A ', 8); })).ok).toBe(true);
    // FLAC without STREAMINFO marker.
    expect(validateAudioUpload(buf((b) => { b.write('fLaC', 0); b[4] = 0x00; })).reason).toBe('flac_bad_streaminfo');
    // MP3 with reserved version bits.
    expect(validateAudioUpload(buf((b) => { b[0] = 0xff; b[1] = 0xeb; b[2] = 0x00; })).reason).toBe('mp3_bad_frame');
    // Valid MP3 frame passes.
    expect(validateAudioUpload(buf((b) => { b[0] = 0xff; b[1] = 0xfb; b[2] = 0x90; b[3] = 0x00; })).ok).toBe(true);
  });

  it('rejects non-audio bytes masquerading as audio', () => {
    // PNG header with an audio MIME would previously pass naive checks.
    const png = buf((b) => { b.writeUInt32BE(0x89504e47, 0); });
    expect(validateAudioUpload(png).ok).toBe(false);
  });

  it('rejects oversized uploads and flags excessive durations', () => {
    const big = Buffer.alloc(VOICE_UPLOAD_MAX_BYTES + 1);
    big.write('RIFF', 0); big.write('WAVE', 8); big.write('fmt ', 12);
    expect(validateAudioUpload(big).reason).toBe('too_large');
    // A 15MB low-bitrate container estimates far beyond the duration ceiling,
    // so the route answers 413 before any provider spend.
    const webm = Buffer.alloc(VOICE_UPLOAD_MAX_BYTES);
    webm[0] = 0x1a; webm[1] = 0x45; webm[2] = 0xdf; webm[3] = 0xa3; webm.write('webm', 24);
    expect(validateAudioUpload(webm).ok).toBe(true);
    expect(estimateAudioDurationSeconds(webm, 'webm')!).toBeGreaterThan(VOICE_UPLOAD_MAX_DURATION_SECONDS);
    // A normal voice note is far below the ceiling.
    const note = Buffer.alloc(200_000);
    note.write('RIFF', 0); note.write('WAVE', 8); note.write('fmt ', 12);
    expect(estimateAudioDurationSeconds(note, 'wav')!).toBeLessThan(VOICE_UPLOAD_MAX_DURATION_SECONDS);
  });
});
