import { describe, expect, it } from 'vitest';
import {
  compareSemver,
  farinaInverseEnvelope,
  fuzzyScorePlugin,
  normalizeToArrayBuffer,
  parseDeepLinkAuthToken,
  slugifyFilename,
  validateIrUpload,
} from './dspMath';
import { MAX_IR_FILE_BYTES, type PluginEntry } from '../types';

describe('Farina inverse envelope', () => {
  it('increases monotonically at +6 dB/oct from f1/f2 to 1.0', () => {
    const T = 5.0;
    const f1 = 20;
    const f2 = 20000;
    const start = farinaInverseEnvelope(0, T, f1, f2);
    const mid = farinaInverseEnvelope(T / 2, T, f1, f2);
    const end = farinaInverseEnvelope(T, T, f1, f2);

    expect(start).toBeCloseTo(f1 / f2, 9);
    expect(end).toBeCloseTo(1.0, 9);
    expect(start).toBeLessThan(mid);
    expect(mid).toBeLessThan(end);
  });
});

describe('Mixing Vault API contract validators', () => {
  it('accepts valid 24-bit WAV parameters within 25 MiB', () => {
    expect(validateIrUpload(4_800_000, 48000, 2, 'plate.wav')).toBeNull();
    expect(validateIrUpload(MAX_IR_FILE_BYTES, 96000, 1, 'hall.wav')).toBeNull();
  });

  it('rejects oversized files, non-wav filenames, and unsupported rates', () => {
    expect(validateIrUpload(MAX_IR_FILE_BYTES + 1, 48000, 2, 'huge.wav')).toMatch(/25 MiB/);
    expect(validateIrUpload(1024, 48000, 2, 'plate.aiff')).toMatch(/\.wav/);
    expect(validateIrUpload(1024, 88200, 2, 'plate.wav')).toMatch(/44100/);
  });

  it('parses mixingvault://auth?token=<jwt> deep links', () => {
    expect(parseDeepLinkAuthToken('mixingvault://auth?token=abc.def.ghi')).toBe('abc.def.ghi');
    expect(parseDeepLinkAuthToken('mixingvault://other?token=abc')).toBeNull();
    expect(parseDeepLinkAuthToken('https://mixingvault.com/auth?token=abc')).toBeNull();
  });

  it('slugifies IR filenames safely', () => {
    expect(slugifyFilename('Warm Vocal Plate 1984')).toBe('warm-vocal-plate-1984.wav');
  });
});

describe('Plugin fuzzy search', () => {
  const plugin: PluginEntry = {
    id: '1',
    name: 'ValhallaVintageVerb',
    vendor: 'Valhalla DSP',
    path: 'C:/VST3/ValhallaVintageVerb.vst3',
    format: 'VST3',
    cached: true,
    custom_path: false,
  };

  it('scores prefix matches above fuzzy matches and rejects misses', () => {
    expect(fuzzyScorePlugin(plugin, 'Val')).toBeGreaterThan(fuzzyScorePlugin(plugin, 'vvv'));
    expect(fuzzyScorePlugin(plugin, 'valhalla dsp')).toBeGreaterThan(0);
    expect(fuzzyScorePlugin(plugin, 'zzzzz')).toBe(-1);
  });
});

describe('Binary IPC normalization and OTA semver', () => {
  it('converts ArrayBuffer, Uint8Array, number[], and base64 safely', () => {
    const bytes = [82, 73, 70, 70]; // "RIFF"
    expect(Array.from(new Uint8Array(normalizeToArrayBuffer(new Uint8Array(bytes).buffer)))).toEqual(bytes);
    expect(Array.from(new Uint8Array(normalizeToArrayBuffer(new Uint8Array(bytes))))).toEqual(bytes);
    expect(Array.from(new Uint8Array(normalizeToArrayBuffer(bytes)))).toEqual(bytes);
    expect(Array.from(new Uint8Array(normalizeToArrayBuffer(btoa('RIFF'))))).toEqual(bytes);
  });

  it('compares semver strings accurately', () => {
    expect(compareSemver('0.1.0', '0.1.2')).toBe(-1);
    expect(compareSemver('v0.2.0', '0.1.9')).toBe(1);
    expect(compareSemver('0.1.2', 'v0.1.2')).toBe(0);
  });
});
