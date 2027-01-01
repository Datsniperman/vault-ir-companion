import { Disc3, Loader2 } from 'lucide-react';
import type { CaptureMethod, ChannelMode, ProgressPayload, SampleRate } from '../types';

interface CapturePanelProps {
  method: CaptureMethod;
  sweepSeconds: 5 | 10;
  tailSeconds: number;
  sampleRate: SampleRate;
  channelMode: ChannelMode;
  outputChannels: 1 | 2;
  capturing: boolean;
  progress: ProgressPayload | null;
  hasLoadedPlugin: boolean;
  onChangeMethod: (m: CaptureMethod) => void;
  onChangeSweepSeconds: (s: 5 | 10) => void;
  onChangeTailSeconds: (t: number) => void;
  onChangeSampleRate: (sr: SampleRate) => void;
  onChangeChannelMode: (mode: ChannelMode) => void;
  onChangeOutputChannels: (ch: 1 | 2) => void;
  onCapture: () => void;
}

export function CapturePanel({
  method,
  sweepSeconds,
  tailSeconds,
  sampleRate,
  channelMode,
  outputChannels,
  capturing,
  progress,
  hasLoadedPlugin,
  onChangeMethod,
  onChangeSweepSeconds,
  onChangeTailSeconds,
  onChangeSampleRate,
  onChangeChannelMode,
  onChangeOutputChannels,
  onCapture,
}: CapturePanelProps) {
  return (
    <section className="rounded-lg border border-vault-border bg-vault-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="font-mono text-[10px] uppercase tracking-[0.2em] text-vault-dim">
            01 / Offline Capture Parameters
          </h2>
          <p className="text-xs text-vault-muted mt-0.5">
            Faster-than-real-time deconvolution with automatic latency compensation &amp; -0.3 dBFS normalization.
          </p>
        </div>

        <button
          onClick={onCapture}
          disabled={!hasLoadedPlugin || capturing}
          className="flex items-center gap-2 rounded bg-vault-text px-4 py-2 text-xs font-semibold text-vault-bg hover:bg-white disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
        >
          {capturing ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Capturing...
            </>
          ) : (
            <>
              <Disc3 className="h-3.5 w-3.5" />
              Capture Impulse Response
            </>
          )}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
        {/* Method */}
        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
            Excitation
          </label>
          <div className="grid grid-cols-2 gap-1 rounded border border-vault-border bg-vault-bg p-0.5">
            <button
              type="button"
              onClick={() => onChangeMethod('sweep')}
              className={`rounded-[3px] px-2 py-1.5 text-[11px] font-medium transition-colors ${
                method === 'sweep'
                  ? 'bg-vault-elevated text-vault-text'
                  : 'text-vault-dim hover:text-vault-muted'
              }`}
            >
              Log Sweep
            </button>
            <button
              type="button"
              onClick={() => onChangeMethod('dirac')}
              className={`rounded-[3px] px-2 py-1.5 text-[11px] font-medium transition-colors ${
                method === 'dirac'
                  ? 'bg-vault-elevated text-vault-text'
                  : 'text-vault-dim hover:text-vault-muted'
              }`}
            >
              Dirac
            </button>
          </div>
          <p className="text-[10px] text-vault-dim">
            {method === 'sweep' ? 'Farina 20 Hz–20 kHz (+6 dB/oct inv)' : 'Direct unit impulse'}
          </p>
        </div>

        {/* Sweep Length */}
        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
            Sweep Length
          </label>
          <div className="grid grid-cols-2 gap-1 rounded border border-vault-border bg-vault-bg p-0.5">
            {([5, 10] as const).map((sec) => (
              <button
                key={sec}
                type="button"
                disabled={method === 'dirac'}
                onClick={() => onChangeSweepSeconds(sec)}
                className={`rounded-[3px] px-2 py-1.5 font-mono text-[11px] transition-colors disabled:opacity-35 ${
                  sweepSeconds === sec && method === 'sweep'
                    ? 'bg-vault-elevated text-vault-text'
                    : 'text-vault-dim hover:text-vault-muted'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>
          <p className="text-[10px] text-vault-dim">Higher = cleaner SNR floor</p>
        </div>

        {/* Tail Length */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="font-mono text-[10px] uppercase tracking-wider text-vault-dim">
              Tail Window
            </label>
            <span className="font-mono text-[11px] text-vault-text tabular-nums">{tailSeconds}s</span>
          </div>
          <div className="h-[34px] flex items-center px-1">
            <input
              type="range"
              min={2}
              max={15}
              step={1}
              value={tailSeconds}
              onChange={(e) => onChangeTailSeconds(Number(e.target.value))}
              className="studio-slider"
            />
          </div>
          <p className="text-[10px] text-vault-dim">Auto-trimmed below -80 dBFS</p>
        </div>

        {/* Sample Rate */}
        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
            Sample Rate
          </label>
          <div className="grid grid-cols-3 gap-1 rounded border border-vault-border bg-vault-bg p-0.5">
            {([44100, 48000, 96000] as const).map((sr) => (
              <button
                key={sr}
                type="button"
                onClick={() => onChangeSampleRate(sr)}
                className={`rounded-[3px] px-1 py-1.5 font-mono text-[10.5px] tabular-nums transition-colors ${
                  sampleRate === sr
                    ? 'bg-vault-elevated text-vault-text'
                    : 'text-vault-dim hover:text-vault-muted'
                }`}
              >
                {sr / 1000}k
              </button>
            ))}
          </div>
          <p className="text-[10px] text-vault-dim">24-bit PCM WAV output</p>
        </div>

        {/* Channel Mode */}
        <div className="space-y-1.5">
          <label className="block font-mono text-[10px] uppercase tracking-wider text-vault-dim">
            Routing
          </label>
          <div className="grid grid-cols-2 gap-1 rounded border border-vault-border bg-vault-bg p-0.5">
            <button
              type="button"
              onClick={() => {
                onChangeChannelMode('stereo');
                onChangeOutputChannels(2);
              }}
              className={`rounded-[3px] px-1.5 py-1.5 text-[10.5px] font-medium transition-colors ${
                channelMode === 'stereo'
                  ? 'bg-vault-elevated text-vault-text'
                  : 'text-vault-dim hover:text-vault-muted'
              }`}
            >
              St → St
            </button>
            <button
              type="button"
              onClick={() => onChangeChannelMode('mono_to_stereo')}
              className={`rounded-[3px] px-1.5 py-1.5 text-[10.5px] font-medium transition-colors ${
                channelMode === 'mono_to_stereo'
                  ? 'bg-vault-elevated text-vault-text'
                  : 'text-vault-dim hover:text-vault-muted'
              }`}
            >
              Mono → St
            </button>
          </div>
          {channelMode === 'mono_to_stereo' ? (
            <div className="flex items-center gap-2 text-[10px] font-mono text-vault-dim">
              <span>OUT:</span>
              <button
                type="button"
                onClick={() => onChangeOutputChannels(1)}
                className={outputChannels === 1 ? 'text-vault-text underline underline-offset-2' : 'hover:text-vault-muted'}
              >
                1ch
              </button>
              <button
                type="button"
                onClick={() => onChangeOutputChannels(2)}
                className={outputChannels === 2 ? 'text-vault-text underline underline-offset-2' : 'hover:text-vault-muted'}
              >
                2ch
              </button>
            </div>
          ) : (
            <p className="text-[10px] text-vault-dim">True stereo 2-channel</p>
          )}
        </div>
      </div>

      {/* Live progress bar */}
      {capturing && (
        <div className="mt-4 pt-3 border-t border-vault-border">
          <div className="flex items-center justify-between text-[11px] font-mono mb-1.5">
            <span className="text-vault-muted">{progress?.stage ?? 'Initializing capture...'}</span>
            <span className="text-vault-text tabular-nums">{Math.round(progress?.percent ?? 0)}%</span>
          </div>
          <div className="h-1 w-full rounded-full bg-vault-bg overflow-hidden">
            <div
              className="h-full bg-vault-text transition-all duration-150 ease-out"
              style={{ width: `${Math.max(4, progress?.percent ?? 4)}%` }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
