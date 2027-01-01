import { useCallback, useEffect, useRef } from 'react';
import { formatBytes, formatDb, formatDuration } from '../lib/dspMath';
import { MAX_IR_FILE_BYTES, type CaptureResult } from '../types';

interface WaveformViewerProps {
  capture: CaptureResult | null;
}

export function WaveformViewer({ capture }: WaveformViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    canvas.height = Math.max(1, Math.floor(rect.height * dpr));

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    const midY = h / 2;

    ctx.clearRect(0, 0, w, h);

    // Subtle editorial studio grid
    ctx.strokeStyle = '#1f1f26';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const x = (w / 4) * i;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Center zero line
    ctx.strokeStyle = '#2d2d36';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    if (!capture || capture.waveform_peaks.length === 0) {
      return;
    }

    const peaks = capture.waveform_peaks;
    const step = w / peaks.length;
    const barW = Math.max(1, step * 0.68);
    const maxAmp = h * 0.44;

    ctx.fillStyle = '#f4f4f5';
    for (let i = 0; i < peaks.length; i++) {
      const amp = Math.max(1, peaks[i] * maxAmp);
      const x = i * step + (step - barW) / 2;
      ctx.fillRect(x, midY - amp, barW, amp * 2);
    }
  }, [capture]);

  useEffect(() => {
    draw();
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => draw());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [draw]);

  const overSizeLimit = capture ? capture.file_size_bytes > MAX_IR_FILE_BYTES : false;

  return (
    <section className="rounded-lg border border-vault-border bg-vault-surface p-5">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-3">
        <div>
          <h2 className="text-xs font-semibold tracking-wide text-vault-text">
            Impulse Response
          </h2>
          {capture ? (
            <div className="flex items-baseline gap-3 mt-1">
              <span className="font-serif text-3xl leading-none text-vault-text tabular-nums">
                {capture.rt60_seconds.toFixed(2)}s
              </span>
              <span className="font-mono text-[10px] uppercase tracking-wider text-vault-muted border border-vault-border-strong rounded px-1.5 py-0.5">
                RT60 · {capture.rt60_method}
              </span>
            </div>
          ) : (
            <p className="font-serif text-2xl text-vault-dim mt-1">Ready to Capture</p>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 text-right">
          <div>
            <p className="font-mono text-[9.5px] uppercase tracking-wider text-vault-dim">Duration</p>
            <p className="font-mono text-xs text-vault-text tabular-nums">
              {capture ? formatDuration(capture.duration_seconds) : '—'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[9.5px] uppercase tracking-wider text-vault-dim">Peak</p>
            <p className="font-mono text-xs text-vault-text tabular-nums">
              {capture ? formatDb(capture.peak_db) : '—'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[9.5px] uppercase tracking-wider text-vault-dim">Format</p>
            <p className="font-mono text-xs text-vault-text tabular-nums">
              {capture ? `${capture.sample_rate / 1000}k / 24b / ${capture.channels}ch` : '—'}
            </p>
          </div>
          <div>
            <p className="font-mono text-[9.5px] uppercase tracking-wider text-vault-dim">Size</p>
            <p
              className={`font-mono text-xs tabular-nums ${
                overSizeLimit ? 'text-red-400' : 'text-vault-text'
              }`}
            >
              {capture ? formatBytes(capture.file_size_bytes) : '—'}
            </p>
          </div>
        </div>
      </div>

      {/* Monochrome waveform canvas */}
      <div className="relative h-36 w-full rounded border border-vault-border bg-vault-bg overflow-hidden">
        <canvas ref={canvasRef} className="h-full w-full block" />
        {!capture && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="text-xs text-vault-dim">
              Choose a reverb plugin and click Capture Impulse Response
            </span>
          </div>
        )}
      </div>

      {capture && (
        <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-vault-dim">
          <span>0.00 s</span>
          <span>Latency aligned · -80 dBFS tail trim · 30 ms fade</span>
          <span>{formatDuration(capture.duration_seconds)}</span>
        </div>
      )}
    </section>
  );
}
