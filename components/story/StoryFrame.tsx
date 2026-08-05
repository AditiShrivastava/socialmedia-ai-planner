import React from 'react';
import { useScrollProgress, rangeProgress } from './useScrollProgress';

interface StoryFrameProps {
  imageUrl: string;
  heading: string;
  narration: string;
  chapter: number;
  total: number;
}

/**
 * A framed, whole-photo scene — the non-breaking replacement for the old
 * split-seam. The complete photo sits as a card on a blurred backdrop of itself,
 * and the caption lives in its own readable panel BELOW the photo, never over
 * faces and never cutting the image in two. Consistent with the carousel slides.
 */
const StoryFrame: React.FC<StoryFrameProps> = ({ imageUrl, heading, narration, chapter, total }) => {
  const { ref, progress } = useScrollProgress<HTMLDivElement>();

  const appear = rangeProgress(progress, 0.14, 0.4);
  const leave = 1 - rangeProgress(progress, 0.78, 0.96);
  const vis = Math.min(appear, leave);
  const scale = 0.92 + appear * 0.08;

  return (
    <section ref={ref} className="relative" style={{ height: '185vh' }}>
      <div className="sticky top-0 h-screen w-full overflow-hidden flex flex-col bg-[#0a080f]">
        {/* Blurred backdrop from the same photo, so the letterbox area is never dead. */}
        <img
          src={imageUrl}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-30"
        />
        <div className="absolute inset-0 bg-[#0a080f]/55" />

        {/* The complete, uncropped photo as a framed card. */}
        <div className="relative flex-1 flex items-end justify-center px-6 pt-[7vh] pb-5">
          <img
            src={imageUrl}
            alt={heading}
            className="max-h-[60vh] max-w-[88vw] w-auto object-contain rounded-2xl shadow-2xl border border-white/10"
            style={{ transform: `scale(${scale})`, opacity: vis }}
          />
        </div>

        {/* Caption panel — its own space, below the photo. */}
        <div
          className="relative px-8 pb-[8vh] text-center"
          style={{ opacity: vis, transform: `translateY(${(1 - appear) * 24}px)` }}
        >
          <span className="font-mono text-xs tracking-[0.3em] text-indigo-300/80">
            {String(chapter).padStart(2, '0')} / {String(total).padStart(2, '0')}
          </span>
          <h2 className="font-display text-3xl sm:text-4xl font-semibold text-white mt-3 mb-3" style={{ letterSpacing: '-0.02em' }}>
            {heading}
          </h2>
          <p className="text-base sm:text-lg text-white/85 leading-relaxed max-w-md mx-auto">
            {narration}
          </p>
        </div>
      </div>
    </section>
  );
};

export default StoryFrame;
