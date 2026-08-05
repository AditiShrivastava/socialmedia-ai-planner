import React, { useState, useEffect, useCallback, useRef } from 'react';
import { imageDB } from '../services/dbService';
import {
  buildSeamlessCarousel, downloadSlidesZip,
  SeamlessResult, Ratio, SplitPlan,
} from '../services/seamlessCarouselService';
import { planSeamlessCarousel } from '../services/geminiService';
import { SparklesIcon, SpinnerIcon, ImageIcon, RefreshCwIcon, AlertTriangleIcon, DownloadIcon } from './icons';

interface TopPhoto { file: File; previewUrl: string; }
interface PersistedTopImage { index: number; reason?: string; }

/**
 * Seamless Carousel — AI decides how to split each photo into 4:5 slides that
 * swipe together into the complete photo. Photos are never stretched (cover-fit
 * at true proportions, subject-aware crop), high quality, static (no animation).
 * Export is a ZIP of slide_01.jpg … in order.
 *
 * Standalone/additive: reads the Image Selector's saved results read-only.
 */
const SeamlessCarousel: React.FC = () => {
  const [topPhotos, setTopPhotos] = useState<TopPhoto[]>([]);
  const [ratio, setRatio] = useState<Ratio>('4:5');
  const [result, setResult] = useState<SeamlessResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);

  const photosRef = useRef<TopPhoto[]>([]);
  photosRef.current = topPhotos;

  const loadTopPhotos = useCallback(async () => {
    setError(null);
    try {
      const saved = await imageDB.getResult<PersistedTopImage[]>('finalTopImages');
      if (!saved || saved.length === 0) {
        setTopPhotos(cur => { cur.forEach(p => URL.revokeObjectURL(p.previewUrl)); return []; });
        return;
      }
      const storedImages = await imageDB.getImages();
      const rebuilt: TopPhoto[] = saved
        .map((item): TopPhoto | null => {
          const source = storedImages[item.index];
          return source ? { file: source.file, previewUrl: URL.createObjectURL(source.file) } : null;
        })
        .filter((p): p is TopPhoto => p !== null);
      setTopPhotos(cur => { cur.forEach(p => URL.revokeObjectURL(p.previewUrl)); return rebuilt; });
    } catch (err) {
      console.error('Failed to load top photos:', err);
      setError('Could not load your top photos. Try running an analysis first.');
    }
  }, []);

  useEffect(() => {
    loadTopPhotos();
    return () => { photosRef.current.forEach(p => URL.revokeObjectURL(p.previewUrl)); };
  }, [loadTopPhotos]);

  const handleBuild = async () => {
    if (topPhotos.length === 0 || busy) return;
    setBusy(true); setError(null); setResult(null);
    try {
      const files = topPhotos.map(p => p.file);

      // Ask the AI how to split each photo; fall back to aspect ratio if it fails.
      let plans: (SplitPlan | undefined)[] = new Array(files.length).fill(undefined);
      try {
        setStatus('Analysing photos…');
        const ai = await planSeamlessCarousel(files);
        const byIndex = new Map(ai.map(p => [p.index, p]));
        plans = files.map((_, i) => {
          const p = byIndex.get(i);
          return p ? { slides: p.slides, focusX: p.focusX } : undefined;
        });
      } catch (e) {
        console.warn('AI split planning failed; using aspect-ratio fallback.', e);
      }

      const res = await buildSeamlessCarousel(files, { ratio, plans }, ({ message }) => setStatus(message));
      setResult(res);
    } catch (err: any) {
      setError(err.message || 'Could not build the carousel.');
    } finally {
      setBusy(false); setStatus('');
    }
  };

  const handleDownload = async () => {
    if (!result) return;
    try { await downloadSlidesZip(result.slides); }
    catch (err: any) { setError(err.message || 'Could not download the slides.'); }
  };

  const slideAspect = ratio === '1:1' ? 1 : 1080 / 1350;

  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <div className="text-center space-y-3">
        <h2 className="text-3xl font-bold text-slate-100">Seamless Carousel</h2>
        <p className="text-slate-400 max-w-xl mx-auto">
          The AI decides how to split each photo into slides — wide shots become a reveal you swipe
          through, single subjects stay whole. Nothing is stretched, and people are kept in frame.
        </p>
      </div>

      {error && (
        <div className="bg-red-900/50 border border-red-700 text-red-300 p-4 rounded-lg flex items-center gap-3">
          <AlertTriangleIcon className="w-6 h-6 text-red-400 flex-shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {topPhotos.length === 0 ? (
        <div className="bg-slate-800/50 rounded-xl border border-slate-700 p-10 text-center shadow-lg">
          <ImageIcon className="w-12 h-12 mx-auto text-slate-600 mb-4" />
          <h3 className="text-xl font-semibold text-slate-200">No top photos yet</h3>
          <p className="text-slate-400 mt-2 max-w-md mx-auto">
            Run an analysis in the <strong className="text-slate-300">Image Selector</strong> tab first —
            your ranked photos become carousel slides here.
          </p>
          <button onClick={loadTopPhotos} className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 bg-slate-700 hover:bg-slate-600 text-slate-200 font-semibold rounded-lg transition-colors">
            <RefreshCwIcon className="w-4 h-4" /> Refresh
          </button>
        </div>
      ) : (
        <div className="bg-slate-800/50 rounded-xl border border-slate-700 p-6 shadow-lg space-y-6">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <p className="text-slate-300"><span className="font-mono font-semibold text-blue-500">{topPhotos.length}</span> top photos</p>
            <button onClick={loadTopPhotos} className="inline-flex items-center gap-2 px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 text-sm font-semibold rounded-lg transition-colors">
              <RefreshCwIcon className="w-4 h-4" /> Refresh
            </button>
          </div>

          {/* Ratio */}
          <div className="bg-slate-900/50 rounded-lg border border-slate-700 p-4 max-w-xs">
            <p className="text-sm font-semibold text-slate-200 mb-3">Slide ratio</p>
            <div className="flex gap-2">
              {(['4:5', '1:1'] as Ratio[]).map(r => (
                <button
                  key={r}
                  onClick={() => setRatio(r)}
                  className={`flex-1 px-3 py-2 rounded-lg text-sm font-semibold transition-colors ${ratio === r ? 'bg-blue-600 text-white' : 'bg-slate-700 text-slate-300 hover:bg-slate-600'}`}
                >
                  {r === '4:5' ? 'Portrait 4:5' : 'Square 1:1'}
                </button>
              ))}
            </div>
          </div>

          <button
            onClick={handleBuild}
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 bg-blue-600 font-bold rounded-lg hover:bg-blue-500 transition-colors disabled:opacity-50"
          >
            {busy ? <SpinnerIcon className="w-5 h-5 animate-spin" /> : <SparklesIcon className="w-5 h-5" />}
            {busy ? 'Building…' : result ? 'Rebuild carousel' : 'Build Seamless Carousel'}
          </button>
          {busy && status && <p className="text-xs text-slate-400 text-center font-mono">{status}</p>}

          {result && !busy && (
            <div className="space-y-6 pt-2">
              {/* Slides, grouped by source photo so the reveal is clear */}
              <div>
                <p className="text-xs text-slate-500 uppercase tracking-wider mb-2">
                  {result.slideCount} slides — swipe through a photo's slides to complete it
                </p>
                <div className="flex gap-1.5 overflow-x-auto pb-2">
                  {result.slides.map((s, i) => {
                    const startsPhoto = i === 0 || result.slides[i - 1].photo !== s.photo;
                    return (
                      <React.Fragment key={s.index}>
                        {startsPhoto && i > 0 && <div className="shrink-0 w-3" aria-hidden />}
                        <div
                          className="shrink-0 relative rounded-lg overflow-hidden border border-slate-700 bg-black"
                          style={{ height: 300, aspectRatio: String(slideAspect) }}
                        >
                          <img src={s.dataUrl} alt={`Slide ${s.index + 1}`} className="w-full h-full object-cover" />
                          <span className="absolute top-1 left-1 font-mono text-[10px] font-semibold text-white bg-black/60 rounded px-1.5 py-0.5">{s.index + 1}</span>
                        </div>
                      </React.Fragment>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Gaps mark where a new photo begins.</p>
              </div>

              <button
                onClick={handleDownload}
                className="w-full inline-flex items-center justify-center gap-2 px-6 py-3 bg-slate-700 hover:bg-slate-600 text-slate-100 font-semibold rounded-lg transition-colors"
              >
                <DownloadIcon className="w-5 h-5" /> Download {result.slideCount} slides (ZIP)
              </button>
              <p className="text-[11px] text-slate-500 text-center">
                Upload to Instagram as a carousel in order (slide_01 → slide_{String(result.slideCount).padStart(2, '0')}).
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default SeamlessCarousel;
