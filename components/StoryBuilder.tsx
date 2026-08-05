import React, { useState, useEffect, useCallback, useRef } from 'react';
import { imageDB } from '../services/dbService';
import { generateStory, GeneratedStory } from '../services/geminiService';
import { SparklesIcon, SpinnerIcon, ImageIcon, RefreshCwIcon, AlertTriangleIcon } from './icons';
import StoryScene from './story/StoryScene';
import StoryFrame from './story/StoryFrame';

/** A top photo pulled (read-only) from the Image Selector's saved results. */
interface TopPhoto {
  file: File;
  previewUrl: string;
  reason?: string;
}

interface PersistedTopImage {
  index: number;
  reason?: string;
  score?: number;
}

/**
 * The Story tab — a standalone scroll-driven storyteller.
 *
 * It reads the top photos the Image Selector already saved (never writing to or
 * altering that feature), asks the AI for a content-aware narrative, then plays
 * it as alternating immersive panels and split-seam reveals.
 */
const StoryBuilder: React.FC = () => {
  const [topPhotos, setTopPhotos] = useState<TopPhoto[]>([]);
  const [captionHints, setCaptionHints] = useState<string[]>([]);
  const [story, setStory] = useState<GeneratedStory | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isAutoPlaying, setIsAutoPlaying] = useState(true);

  const photosRef = useRef<TopPhoto[]>([]);
  photosRef.current = topPhotos;

  // Auto-play engine refs.
  const playerRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef(0);
  const cancelRef = useRef(true);

  const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  const updateBar = useCallback(() => {
    const p = playerRef.current;
    if (!p || !barRef.current) return;
    const max = p.scrollHeight - window.innerHeight;
    barRef.current.style.width = `${max > 0 ? Math.min(100, (p.scrollTop / max) * 100) : 0}%`;
  }, []);

  const stopAutoplay = useCallback(() => {
    cancelRef.current = true;
    clearInterval(timerRef.current);
  }, []);

  /**
   * Drives the scroll position through each scene automatically: a gentle drift
   * that lingers on each photo (so text is read and the Ken Burns move breathes),
   * then an eased glide to the next scene's focal point. Reuses every scroll-driven
   * effect the scenes already have, so the whole story simply plays itself.
   */
  const startAutoplay = useCallback(() => {
    if (!playerRef.current) return;
    stopAutoplay();
    cancelRef.current = false;

    const GLIDE = 2000;
    const DRIFT = 30;

    type Frame = { top: number; hold: number };
    let frames: Frame[] | null = null;
    let i = 0;
    let phase: 'hold' | 'glide' = 'hold';
    let fromTop = 0;
    let phaseStart = 0;

    // Driven by setInterval, not requestAnimationFrame: rAF is paused in
    // background/hidden tabs, which would freeze the slideshow. An interval keeps
    // firing. The live node is read every tick, since React can swap it on remount,
    // and frame positions are computed lazily once the scenes are actually laid out.
    const step = () => {
      if (cancelRef.current) return;
      const player = playerRef.current;
      if (!player) return;
      const vh = window.innerHeight;

      if (!frames) {
        if (player.scrollHeight <= vh * 1.5) return; // scenes not laid out yet
        const sections = Array.from(player.querySelectorAll('section')) as HTMLElement[];
        if (sections.length === 0) return;
        frames = sections.map((sec, idx) => {
          if (idx === 0) return { top: 0, hold: 1900 };
          const focal = Math.max(0, Math.round(sec.offsetTop + 0.46 * (sec.offsetHeight + vh) - vh));
          return { top: focal, hold: idx === sections.length - 1 ? 2800 : 1600 };
        });
        i = 0;
        for (let k = 0; k < frames.length; k++) if (frames[k].top <= player.scrollTop + 4) i = k;
        phase = Math.abs(player.scrollTop - frames[i].top) < 12 ? 'hold' : 'glide';
        fromTop = player.scrollTop;
        phaseStart = performance.now();
      }

      const now = performance.now();
      const f = frames[i];
      const elapsed = now - phaseStart;

      if (phase === 'hold') {
        player.scrollTop = f.top + Math.min(elapsed / f.hold, 1) * DRIFT;
        if (elapsed >= f.hold) {
          if (i + 1 >= frames.length) { stopAutoplay(); setIsAutoPlaying(false); updateBar(); return; }
          phase = 'glide'; fromTop = player.scrollTop; phaseStart = now;
        }
      } else {
        const next = frames[i + 1];
        if (!next) { stopAutoplay(); setIsAutoPlaying(false); return; }
        const t = Math.min(elapsed / GLIDE, 1);
        player.scrollTop = fromTop + (next.top - fromTop) * easeInOut(t);
        if (t >= 1) { i += 1; phase = 'hold'; phaseStart = now; }
      }
      updateBar();
    };

    timerRef.current = window.setInterval(step, 1000 / 60);
  }, [stopAutoplay, updateBar]);

  // Load the saved top images + any saved story. Read-only — nothing here writes
  // to the results the Image Selector owns, except this tab's own 'story' key.
  const loadTopPhotos = useCallback(async () => {
    setError(null);
    try {
      const saved = await imageDB.getResult<PersistedTopImage[]>('finalTopImages');
      if (!saved || saved.length === 0) {
        setTopPhotos(current => {
          current.forEach(p => URL.revokeObjectURL(p.previewUrl));
          return [];
        });
        return;
      }
      const storedImages = await imageDB.getImages();
      const rebuilt: TopPhoto[] = saved
        .map((item): TopPhoto | null => {
          const source = storedImages[item.index];
          return source
            ? { file: source.file, previewUrl: URL.createObjectURL(source.file), reason: item.reason }
            : null;
        })
        .filter((p): p is TopPhoto => p !== null);

      setTopPhotos(current => {
        current.forEach(p => URL.revokeObjectURL(p.previewUrl));
        return rebuilt;
      });

      const savedCaptions = await imageDB.getResult<Record<number, string>>('captions');
      if (savedCaptions) {
        setCaptionHints(saved.map(item => savedCaptions[item.index] || ''));
      }
    } catch (err) {
      console.error('Failed to load top photos for story:', err);
      setError('Could not load your top photos. Try running an analysis first.');
    }
  }, []);

  useEffect(() => {
    loadTopPhotos();
    imageDB.getResult<GeneratedStory>('story').then(saved => {
      if (saved) setStory(saved);
    });
    return () => {
      photosRef.current.forEach(p => URL.revokeObjectURL(p.previewUrl));
    };
  }, [loadTopPhotos]);

  // Lock body scroll to the story while the immersive player is open.
  useEffect(() => {
    if (isPlaying) {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => { document.body.style.overflow = prev; };
    }
  }, [isPlaying]);

  // Reset to auto-playing every time the player opens.
  useEffect(() => {
    if (isPlaying) setIsAutoPlaying(true);
  }, [isPlaying]);

  // Wire manual interaction (which pauses auto-play) and keep the progress bar in sync.
  useEffect(() => {
    if (!isPlaying) return;
    const player = playerRef.current;
    const pause = () => {
      if (!cancelRef.current) { stopAutoplay(); setIsAutoPlaying(false); }
    };
    const onScroll = () => updateBar();
    player?.addEventListener('wheel', pause, { passive: true });
    player?.addEventListener('touchstart', pause, { passive: true });
    player?.addEventListener('pointerdown', pause, { passive: true });
    player?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('keydown', pause);
    updateBar();
    return () => {
      stopAutoplay();
      player?.removeEventListener('wheel', pause);
      player?.removeEventListener('touchstart', pause);
      player?.removeEventListener('pointerdown', pause);
      player?.removeEventListener('scroll', onScroll);
      window.removeEventListener('keydown', pause);
    };
  }, [isPlaying, stopAutoplay, updateBar]);

  // Start or stop the drive when auto-play toggles (respects reduced-motion).
  useEffect(() => {
    if (!isPlaying || !story) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (isAutoPlaying && !reduce) {
      const id = window.setTimeout(startAutoplay, 120);
      return () => window.clearTimeout(id);
    }
    stopAutoplay();
  }, [isAutoPlaying, isPlaying, story, startAutoplay, stopAutoplay]);

  const toggleAutoplay = () => setIsAutoPlaying(v => !v);

  const handleGenerate = async () => {
    if (topPhotos.length === 0) return;
    setIsLoading(true);
    setError(null);
    try {
      const result = await generateStory(topPhotos.map(p => p.file), captionHints);
      // Guard the model's indices so a bad response can't crash the player.
      result.scenes = result.scenes
        .filter(s => s.imageIndex >= 0 && s.imageIndex < topPhotos.length)
        .slice(0, topPhotos.length);
      if (result.scenes.length === 0) {
        throw new Error('The story came back empty. Please try again.');
      }
      setStory(result);
      await imageDB.saveResult('story', result);
      setIsPlaying(true);
    } catch (err: any) {
      console.error('Story generation failed:', err);
      setError(err.message || 'Could not create the story. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  // ---- The immersive player ----
  if (isPlaying && story) {
    return (
      <div ref={playerRef} className="story-player fixed inset-0 z-50 bg-[#0a080f] overflow-y-auto overflow-x-hidden">
        {/* Progress bar */}
        <div className="fixed top-0 left-0 right-0 h-1 z-[60] bg-white/10">
          <div ref={barRef} className="h-full bg-indigo-400 transition-[width] duration-75" style={{ width: '0%' }} />
        </div>

        <button
          onClick={() => setIsPlaying(false)}
          className="fixed top-4 right-4 z-[60] px-4 py-2 rounded-full bg-white/10 backdrop-blur-md text-white text-sm font-semibold hover:bg-white/20 transition-colors border border-white/15"
        >
          Close story
        </button>

        {/* Play / pause auto-advance */}
        <button
          onClick={toggleAutoplay}
          aria-label={isAutoPlaying ? 'Pause auto-play' : 'Play auto-play'}
          className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[60] inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-white/10 backdrop-blur-md text-white text-sm font-semibold hover:bg-white/20 transition-colors border border-white/15"
        >
          {isAutoPlaying ? (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
              Pause
            </>
          ) : (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
              Play
            </>
          )}
        </button>

        {/* Cover */}
        <section className="h-screen w-full relative overflow-hidden flex items-center justify-center">
          {topPhotos[0] && (
            <img src={topPhotos[0].previewUrl} alt="" className="absolute inset-0 w-full h-full object-cover scale-110 opacity-40" />
          )}
          <div className="absolute inset-0 bg-gradient-to-b from-black/50 via-black/30 to-[#0a080f]" />
          <div className="relative text-center px-8">
            <span className="font-mono text-xs tracking-[0.4em] text-indigo-300/80">A SCROLL STORY</span>
            <h1 className="font-display text-5xl sm:text-7xl font-bold text-white mt-6 mb-5 leading-[1.02]" style={{ letterSpacing: '-0.03em' }}>
              {story.title}
            </h1>
            <p className="text-lg sm:text-xl text-white/75 max-w-lg mx-auto">{story.subtitle}</p>
            <div className="mt-16 flex flex-col items-center gap-2 text-white/50 animate-pulse">
              <span className="text-xs tracking-widest uppercase">Scroll</span>
              <span className="text-2xl leading-none">↓</span>
            </div>
          </div>
        </section>

        {/* Alternating immersive panels and split-seam reveals. */}
        {story.scenes.map((scene, i) => {
          const photo = topPhotos[scene.imageIndex];
          if (!photo) return null;
          // Alternate two whole-photo layouts for rhythm — an immersive full-bleed
          // panel and a framed card — never splitting a photo in two.
          const framed = i % 2 === 1;
          return framed ? (
            <StoryFrame
              key={i}
              imageUrl={photo.previewUrl}
              heading={scene.heading}
              narration={scene.narration}
              chapter={i + 1}
              total={story.scenes.length}
            />
          ) : (
            <StoryScene
              key={i}
              imageUrl={photo.previewUrl}
              heading={scene.heading}
              narration={scene.narration}
              chapter={i + 1}
              align={i % 4 === 0 ? 'left' : 'right'}
            />
          );
        })}

        {/* Closing */}
        <section className="min-h-screen w-full relative overflow-hidden flex items-center justify-center">
          {topPhotos[topPhotos.length - 1] && (
            <img src={topPhotos[topPhotos.length - 1].previewUrl} alt="" aria-hidden="true" className="absolute inset-0 w-full h-full object-cover scale-110 opacity-25 blur-xl" />
          )}
          <div className="absolute inset-0 bg-[#0a080f]/80" />
          <div className="relative text-center px-8 max-w-lg">
            <p className="font-display text-3xl sm:text-4xl font-semibold text-white leading-snug" style={{ letterSpacing: '-0.02em' }}>
              {story.closing}
            </p>
            <button
              onClick={() => { setIsPlaying(false); window.scrollTo(0, 0); }}
              className="mt-10 inline-flex items-center gap-2 px-6 py-3 rounded-full bg-white text-[#0a080f] font-semibold hover:bg-white/90 transition-colors"
            >
              Back to Story studio
            </button>
          </div>
        </section>
      </div>
    );
  }

  // ---- The studio (setup) view ----
  return (
    <div className="max-w-4xl mx-auto space-y-8">
      <div className="text-center space-y-3">
        <h2 className="text-3xl font-bold text-slate-100">Scroll Story</h2>
        <p className="text-slate-400 max-w-xl mx-auto">
          Turn your top photos into an immersive, scroll-driven story — full-screen panels and
          framed moments, each photo whole and narrated from what it actually shows.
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
            Run an analysis in the <strong className="text-slate-300">Image Selector</strong> tab first.
            Your ranked photos will appear here, ready to become a story.
          </p>
          <button
            onClick={loadTopPhotos}
            className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 bg-slate-700 hover:bg-slate-600 text-slate-200 font-semibold rounded-lg transition-colors"
          >
            <RefreshCwIcon className="w-4 h-4" />
            Refresh
          </button>
        </div>
      ) : (
        <div className="bg-slate-800/50 rounded-xl border border-slate-700 p-6 shadow-lg space-y-6">
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <p className="text-slate-300">
              <span className="font-mono font-semibold text-blue-500">{topPhotos.length}</span> top photos ready
            </p>
            <button
              onClick={loadTopPhotos}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 text-sm font-semibold rounded-lg transition-colors"
            >
              <RefreshCwIcon className="w-4 h-4" />
              Refresh photos
            </button>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2">
            {topPhotos.map((p, i) => (
              <div key={i} className="relative aspect-square rounded-lg overflow-hidden bg-slate-900">
                <img src={p.previewUrl} alt="" className="w-full h-full object-cover" loading="lazy" />
                <span className="absolute top-1 left-1 font-mono text-[10px] font-semibold text-white bg-black/60 rounded px-1.5 py-0.5">
                  {i + 1}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              onClick={handleGenerate}
              disabled={isLoading}
              className="flex-1 inline-flex items-center justify-center gap-2 px-6 py-3 bg-blue-600 font-bold rounded-lg hover:bg-blue-500 transition-colors disabled:opacity-50"
            >
              {isLoading ? <SpinnerIcon className="w-5 h-5 animate-spin" /> : <SparklesIcon className="w-5 h-5" />}
              {isLoading ? 'Writing your story…' : story ? 'Regenerate story' : 'Create Scroll Story'}
            </button>
            {story && !isLoading && (
              <button
                onClick={() => setIsPlaying(true)}
                className="inline-flex items-center justify-center gap-2 px-6 py-3 bg-slate-700 hover:bg-slate-600 text-slate-100 font-semibold rounded-lg transition-colors"
              >
                ▶ Play saved story
              </button>
            )}
          </div>
          {story && (
            <p className="text-xs text-slate-500 text-center">
              Saved story: <span className="text-slate-400 font-medium">“{story.title}”</span> — {story.scenes.length} scenes
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default StoryBuilder;
