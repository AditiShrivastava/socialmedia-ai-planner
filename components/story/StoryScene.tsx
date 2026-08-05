import React from 'react';
import { useScrollProgress, rangeProgress } from './useScrollProgress';

interface StorySceneProps {
  imageUrl: string;
  heading: string;
  narration: string;
  /** 1-based index shown as a chapter marker. */
  chapter: number;
  /** Text sits on the left or right third of the frame. */
  align?: 'left' | 'right';
}

/**
 * Immersive scrollytelling panel: the photo pins to the viewport while the
 * narration fades and rises over it, then releases as the next scene arrives.
 * A slow Ken Burns scale keeps the image alive without cropping the subject
 * (object-cover on a full-bleed frame — the pan is gentle).
 */
const StoryScene: React.FC<StorySceneProps> = ({ imageUrl, heading, narration, chapter, align = 'left' }) => {
  const { ref, progress } = useScrollProgress<HTMLDivElement>();

  // Text eases in over the first third, holds, then eases out over the last fifth.
  const appear = rangeProgress(progress, 0.12, 0.34);
  const leave = 1 - rangeProgress(progress, 0.8, 0.98);
  const textOpacity = Math.min(appear, leave);
  const textShift = (1 - appear) * 40;

  // Gentle, uncropping Ken Burns: 1.12 → 1.0 across the scroll.
  const scale = 1.12 - progress * 0.12;

  return (
    <section ref={ref} className="relative" style={{ height: '170vh' }}>
      <div className="sticky top-0 h-screen w-full overflow-hidden">
        <img
          src={imageUrl}
          alt={heading}
          className="absolute inset-0 w-full h-full object-cover"
          style={{ transform: `scale(${scale})`, transformOrigin: 'center' }}
        />
        {/* Legibility scrim, heavier on the text side. */}
        <div
          className="absolute inset-0"
          style={{
            background:
              align === 'left'
                ? 'linear-gradient(90deg, rgba(10,8,15,0.92) 0%, rgba(10,8,15,0.68) 42%, rgba(10,8,15,0) 78%)'
                : 'linear-gradient(270deg, rgba(10,8,15,0.92) 0%, rgba(10,8,15,0.68) 42%, rgba(10,8,15,0) 78%)',
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-black/25" />

        <div
          className={`absolute inset-y-0 ${align === 'left' ? 'left-0 text-left items-start' : 'right-0 text-right items-end'} flex flex-col justify-center px-8 sm:px-14 max-w-xl`}
          style={{ opacity: textOpacity, transform: `translateY(${textShift}px)` }}
        >
          <span className="font-mono text-xs tracking-[0.35em] text-white/60 mb-4">
            {String(chapter).padStart(2, '0')}
          </span>
          <h2 className="font-display text-4xl sm:text-5xl font-semibold text-white leading-[1.05] mb-5" style={{ letterSpacing: '-0.02em', textShadow: '0 2px 24px rgba(0,0,0,0.6)' }}>
            {heading}
          </h2>
          <p className="text-lg sm:text-xl text-white/90 leading-relaxed max-w-md" style={{ textShadow: '0 1px 16px rgba(0,0,0,0.7)' }}>
            {narration}
          </p>
        </div>
      </div>
    </section>
  );
};

export default StoryScene;
