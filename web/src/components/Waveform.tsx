import { useEffect, useRef, useState } from 'react';
import type { MediaAsset } from '../../../shared/types';

interface WaveformData {
  duration: number;
  peaks: number[];
}

const cache = new Map<string, Promise<WaveformData>>();

function fetchWaveform(asset: MediaAsset): Promise<WaveformData> {
  let p = cache.get(asset.id);
  if (!p) {
    p = fetch(`/api/media/waveform?path=${encodeURIComponent(asset.path)}&duration=${asset.duration}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('waveform'))))
      .catch(() => ({ duration: asset.duration, peaks: [] }));
    cache.set(asset.id, p);
  }
  return p;
}

export function Waveform({ asset, srcIn, duration, speed, isAudio }: {
  asset: MediaAsset; srcIn: number; duration: number; speed: number; isAudio: boolean;
}) {
  const [wf, setWf] = useState<WaveformData | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    fetchWaveform(asset).then((d) => {
      if (alive) setWf(d);
    });
    return () => { alive = false; };
  }, [asset]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !wf || wf.peaks.length === 0) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const totalSrc = asset.duration || wf.duration || 1;
    const startRatio = Math.max(0, Math.min(1, srcIn / totalSrc));
    const endRatio = Math.max(startRatio, Math.min(1, (srcIn + duration * speed) / totalSrc));
    const n = wf.peaks.length;
    const barW = isAudio ? 2 : 1.5;
    const gap = isAudio ? 1 : 0.6;
    const cols = Math.max(1, Math.floor(w / (barW + gap)));
    ctx.fillStyle = isAudio ? 'rgba(110, 231, 183, 0.8)' : 'rgba(191, 219, 254, 0.32)';

    for (let c = 0; c < cols; c++) {
      const frac = startRatio + ((endRatio - startRatio) * c) / Math.max(1, cols - 1);
      const idx = Math.min(n - 1, Math.floor(frac * n));
      const v = Math.max(0.06, wf.peaks[idx] ?? 0);
      const bh = v * (h - 2);
      ctx.fillRect(c * (barW + gap), (h - bh) / 2, barW, bh);
    }
  }, [wf, srcIn, duration, speed, isAudio]);

  if (isAudio) {
    return (
      <div className="waveform-audio-wrap">
        <canvas ref={canvasRef} className="waveform-canvas" />
      </div>
    );
  }
  return (
    <div className="waveform-bg-wrap">
      <canvas ref={canvasRef} className="waveform-canvas" />
    </div>
  );
}
