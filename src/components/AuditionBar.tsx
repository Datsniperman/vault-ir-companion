import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Play, Square } from 'lucide-react';
import { IrAuditioner } from '../lib/auditioner';
import { pickLocalWav, readFileBytes } from '../lib/tauri';
import type { DryLoopId } from '../types';

interface AuditionBarProps {
  capturedWavPath: string | null;
  onError: (msg: string) => void;
}

const LOOPS: { id: DryLoopId; label: string }[] = [
  { id: 'vocal', label: 'Vocal' },
  { id: 'snare', label: 'Snare' },
  { id: 'guitar', label: 'Guitar' },
];

export function AuditionBar({ capturedWavPath, onError }: AuditionBarProps) {
  const auditionerRef = useRef<IrAuditioner | null>(null);
  const [selectedLoop, setSelectedLoop] = useState<DryLoopId>('vocal');
  const [wetMix, setWetMix] = useState(0.35);
  const [isPlaying, setIsPlaying] = useState(false);
  const [irLoaded, setIrLoaded] = useState(false);
  const [customLoopName, setCustomLoopName] = useState<string | null>(null);

  useEffect(() => {
    auditionerRef.current = new IrAuditioner();
    return () => {
      auditionerRef.current?.dispose();
      auditionerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!capturedWavPath || !auditionerRef.current) {
      setIrLoaded(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const bytes = await readFileBytes(capturedWavPath);
        if (cancelled) return;
        await auditionerRef.current?.loadIrFromBytes(bytes);
        if (!cancelled) setIrLoaded(true);
      } catch (err) {
        if (!cancelled) onError(`Auditioner failed loading IR WAV: ${String(err)}`);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [capturedWavPath, onError]);

  const handleTogglePlay = async () => {
    const engine = auditionerRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.stop();
      setIsPlaying(false);
      return;
    }
    try {
      engine.setWetMix(wetMix);
      await engine.play(selectedLoop, true);
      setIsPlaying(true);
    } catch (err) {
      setIsPlaying(false);
      onError(`Playback failed: ${String(err)}`);
    }
  };

  const handleSelectLoop = async (id: DryLoopId) => {
    setSelectedLoop(id);
    if (isPlaying && auditionerRef.current) {
      try {
        await auditionerRef.current.play(id, true);
      } catch (err) {
        setIsPlaying(false);
        onError(String(err));
      }
    }
  };

  const handleLoadCustomLoop = async () => {
    try {
      const path = await pickLocalWav('Choose Local Dry Test Loop (.wav)');
      if (!path) return;
      const bytes = await readFileBytes(path);
      await auditionerRef.current?.loadCustomDryLoop(bytes);
      const basename = path.split(/[\\/]/).pop() ?? 'Custom WAV';
      setCustomLoopName(basename);
      setSelectedLoop('custom');
      if (isPlaying) {
        await auditionerRef.current?.play('custom', true);
      }
    } catch (err) {
      onError(`Failed loading custom loop: ${String(err)}`);
    }
  };

  const handleMixChange = (val: number) => {
    setWetMix(val);
    auditionerRef.current?.setWetMix(val);
  };

  return (
    <section className="rounded-lg border border-vault-border bg-vault-surface px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <button
          onClick={handleTogglePlay}
          className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors ${
            isPlaying
              ? 'bg-vault-text text-vault-bg'
              : 'border border-vault-border-strong bg-vault-bg text-vault-text hover:border-vault-text'
          }`}
          title={isPlaying ? 'Stop audition' : 'Play ConvolverNode audition'}
        >
          {isPlaying ? <Square className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5 fill-current ml-0.5" />}
        </button>

        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-vault-dim">
            Audition · {irLoaded ? 'Convolver Active' : 'Dry Preview'}
          </p>
          <div className="flex items-center gap-1 mt-1">
            {LOOPS.map((loop) => (
              <button
                key={loop.id}
                onClick={() => void handleSelectLoop(loop.id)}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors border ${
                  selectedLoop === loop.id
                    ? 'bg-vault-elevated text-vault-text border-vault-border-strong'
                    : 'text-vault-dim border-transparent hover:text-vault-muted'
                }`}
              >
                {loop.label}
              </button>
            ))}

            <button
              onClick={() => void handleLoadCustomLoop()}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors border flex items-center gap-1 ${
                selectedLoop === 'custom'
                  ? 'bg-vault-elevated text-vault-text border-vault-border-strong'
                  : 'text-vault-dim border-vault-border hover:text-vault-muted'
              }`}
              title="Override with a local dry .wav loop"
            >
              <FolderOpen className="h-3 w-3" />
              <span className="max-w-[110px] truncate">{customLoopName ?? 'Local WAV'}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3 min-w-[200px] flex-1 max-w-[280px]">
        <span className="font-mono text-[10px] text-vault-dim uppercase">Dry</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={wetMix}
          onChange={(e) => handleMixChange(Number(e.target.value))}
          className="studio-slider"
        />
        <span className="font-mono text-[10px] text-vault-text tabular-nums w-12 text-right">
          {Math.round(wetMix * 100)}% WET
        </span>
      </div>
    </section>
  );
}
