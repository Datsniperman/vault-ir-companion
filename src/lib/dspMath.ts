import { MAX_IR_FILE_BYTES, type PluginEntry } from '../types';

/**
 * Exact Farina inverse filter envelope (+6 dB/oct increasing over time).
 * Matches engine/src/DspCore.cpp:
 *   env(t) = exp((t / T - 1.0) * ln(f2 / f1))
 */
export function farinaInverseEnvelope(t: number, duration: number, f1 = 20, f2 = 20000): number {
  return Math.exp((t / duration - 1.0) * Math.log(f2 / f1));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0.00 s';
  return `${seconds.toFixed(2)} s`;
}

export function formatDb(db: number): string {
  if (!Number.isFinite(db)) return '-∞ dB';
  return `${db >= 0 ? '+' : ''}${db.toFixed(1)} dBFS`;
}

export function slugifyFilename(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${base || 'vault-ir'}.wav`;
}

export function validateIrUpload(fileSizeBytes: number, sampleRate: number, channels: number, filename: string): string | null {
  if (!filename.toLowerCase().endsWith('.wav')) {
    return 'Filename must end in .wav';
  }
  if (fileSizeBytes <= 0) {
    return 'WAV file is empty';
  }
  if (fileSizeBytes > MAX_IR_FILE_BYTES) {
    return `File exceeds 25 MiB limit (${formatBytes(fileSizeBytes)})`;
  }
  if (![44100, 48000, 96000].includes(sampleRate)) {
    return 'Sample rate must be 44100, 48000, or 96000 Hz';
  }
  if (![1, 2].includes(channels)) {
    return 'Channels must be 1 or 2';
  }
  return null;
}

/**
 * Lightweight fuzzy scorer for instant plugin search.
 * Returns -1 when query does not match; higher score is better match.
 */
export function fuzzyScorePlugin(plugin: PluginEntry, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 0;

  const name = plugin.name.toLowerCase();
  const vendor = plugin.vendor.toLowerCase();
  const haystack = `${name} ${vendor} ${plugin.format.toLowerCase()}`;

  if (name === q) return 1000;
  if (name.startsWith(q)) return 800;
  const idx = name.indexOf(q);
  if (idx !== -1) return 600 - idx;
  if (vendor.includes(q)) return 400;

  // Subsequence match on haystack
  let qi = 0;
  let score = 100;
  let consecutive = 0;
  for (let i = 0; i < haystack.length && qi < q.length; i++) {
    if (haystack[i] === q[qi]) {
      qi++;
      consecutive++;
      score += 10 + consecutive * 5;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : -1;
}

export interface DecodedJwtPreview {
  token_type?: string;
  scope?: string;
  exp?: number;
  sub?: string;
  isExpired: boolean;
}

export function decodeJwtPreview(token: string | null): DecodedJwtPreview | null {
  if (!token) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = atob(padded);
    const payload = JSON.parse(json) as {
      token_type?: string;
      scope?: string;
      exp?: number;
      sub?: string;
    };
    const isExpired = typeof payload.exp === 'number' ? payload.exp * 1000 < Date.now() : false;
    return { ...payload, isExpired };
  } catch {
    return null;
  }
}

export function parseDeepLinkAuthToken(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'mixingvault:' && parsed.hostname === 'auth') {
      const token = parsed.searchParams.get('token');
      return token && token.trim() ? token.trim() : null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Normalizes any Tauri IPC binary response into a standalone ArrayBuffer.
 * Handles ArrayBuffer, TypedArray views (Uint8Array), plain number[] JSON arrays,
 * and wrapped objects without throwing `Cannot read properties of undefined (reading 'slice')`.
 */
export function normalizeToArrayBuffer(raw: unknown): ArrayBuffer {
  if (raw instanceof ArrayBuffer) {
    return raw.slice(0);
  }
  if (ArrayBuffer.isView(raw)) {
    const view = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy.buffer;
  }
  if (Array.isArray(raw)) {
    return Uint8Array.from(raw as number[]).buffer;
  }
  if (typeof raw === 'string' && raw.length > 0) {
    const bin = atob(raw);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out.buffer;
  }
  throw new Error(`Unsupported binary IPC payload type: ${typeof raw}`);
}

export function compareSemver(a: string, b: string): number {
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}
