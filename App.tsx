import React, { useState } from 'react';
import { ImageIcon, SparklesIcon, VideoIcon, CalendarIcon } from './components/icons';
import ImageSelector from './components/ImageSelector';
import VideoCaptioner from './components/VideoCaptioner';
import ImageTimeline from './components/ImageTimeline';
import DailyHub from './components/DailyHub';

type ActiveTab = 'dailyHub' | 'imageSelector' | 'videoCaptioner' | 'imageTimeline';

// Decorative "stickers" scattered around the edges of the page.
const STICKERS: { e: string; pos: React.CSSProperties }[] = [
  { e: '📷', pos: { top: '7%', left: '5%', ['--s' as any]: '54px', ['--r' as any]: '-12deg', ['--d' as any]: '0s' } },
  { e: '✨', pos: { top: '15%', right: '7%', ['--s' as any]: '40px', ['--r' as any]: '10deg', ['--d' as any]: '1.2s' } },
  { e: '🎨', pos: { top: '40%', left: '4%', ['--s' as any]: '46px', ['--r' as any]: '8deg', ['--d' as any]: '0.6s' } },
  { e: '🎬', pos: { top: '60%', right: '4%', ['--s' as any]: '44px', ['--r' as any]: '-8deg', ['--d' as any]: '1.8s' } },
  { e: '⭐', pos: { top: '80%', left: '8%', ['--s' as any]: '34px', ['--r' as any]: '6deg', ['--d' as any]: '0.9s' } },
  { e: '🎵', pos: { top: '28%', left: '13%', ['--s' as any]: '32px', ['--r' as any]: '-6deg', ['--d' as any]: '2.1s' } },
  { e: '💜', pos: { top: '70%', right: '13%', ['--s' as any]: '30px', ['--r' as any]: '12deg', ['--d' as any]: '1.5s' } },
  { e: '🌸', pos: { top: '48%', right: '9%', ['--s' as any]: '38px', ['--r' as any]: '-10deg', ['--d' as any]: '0.3s' } },
  { e: '📸', pos: { bottom: '6%', right: '20%', ['--s' as any]: '40px', ['--r' as any]: '9deg', ['--d' as any]: '2.4s' } },
  { e: '🪩', pos: { bottom: '9%', left: '18%', ['--s' as any]: '38px', ['--r' as any]: '-7deg', ['--d' as any]: '1.1s' } },
];

const StickerLayer = () => (
  <div className="sticker-layer" aria-hidden="true">
    {STICKERS.map((s, i) => (
      <span key={i} className="sticker" style={s.pos}>{s.e}</span>
    ))}
  </div>
);

const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    try {
      const saved = localStorage.getItem('activeTab');
      return (saved as ActiveTab) || 'dailyHub';
    } catch (e) {
      console.warn("localStorage is not available:", e);
      return 'dailyHub';
    }
  });

  const handleTabChange = (tab: ActiveTab) => {
    setActiveTab(tab);
    try {
      localStorage.setItem('activeTab', tab);
    } catch (e) {
      console.warn("Failed to save to localStorage:", e);
    }
  };

  const TabButton = ({ icon, label, isActive, onClick }: { icon: React.ReactNode, label: string, isActive: boolean, onClick: () => void }) => (
    <button
      onClick={onClick}
      className={`flex items-center gap-2 px-5 py-2.5 rounded-full font-semibold text-base transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 ${
        isActive
          ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/30'
          : 'text-slate-500 hover:text-slate-900 hover:bg-white/70'
      }`}
      aria-current={isActive ? 'page' : undefined}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="relative min-h-screen bg-slate-900 text-slate-200 font-sans overflow-hidden">
      <StickerLayer />
      <main className="relative z-10 container mx-auto px-4 py-8 md:py-12">
        <header className="text-center mb-9">
          <div className="inline-flex items-center gap-3 mb-3">
            <span className="grid place-items-center w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-400 to-teal-400 shadow-lg shadow-blue-500/30 rotate-[-6deg]">
              <SparklesIcon className="w-7 h-7 text-white" />
            </span>
            <h1 className="text-4xl md:text-5xl font-extrabold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-blue-500 via-blue-400 to-teal-400">
              AI Content Assistant
            </h1>
          </div>
          <p className="text-lg text-slate-400 max-w-2xl mx-auto">
            Pick your best shots, write the captions, cue the music — your whole content studio in one place. ✨
          </p>
        </header>

        <nav
          className="w-full max-w-3xl mx-auto mb-10 flex justify-center flex-wrap gap-1.5 p-1.5 rounded-full bg-slate-800/60 border border-slate-700 backdrop-blur-md shadow-sm"
          aria-label="Main navigation"
        >
          <TabButton
            icon={<SparklesIcon className="w-5 h-5" />}
            label="Today's Pick"
            isActive={activeTab === 'dailyHub'}
            onClick={() => handleTabChange('dailyHub')}
          />
          <TabButton
            icon={<ImageIcon className="w-5 h-5" />}
            label="Image Selector"
            isActive={activeTab === 'imageSelector'}
            onClick={() => handleTabChange('imageSelector')}
          />
          <TabButton
            icon={<CalendarIcon className="w-5 h-5" />}
            label="Image Timeline"
            isActive={activeTab === 'imageTimeline'}
            onClick={() => handleTabChange('imageTimeline')}
          />
          <TabButton
            icon={<VideoIcon className="w-5 h-5" />}
            label="Video Captioner"
            isActive={activeTab === 'videoCaptioner'}
            onClick={() => handleTabChange('videoCaptioner')}
          />
        </nav>

        <div>
          <div className={activeTab === 'dailyHub' ? '' : 'hidden'}>
            <DailyHub />
          </div>
          <div className={activeTab === 'imageSelector' ? '' : 'hidden'}>
            <ImageSelector />
          </div>
          <div className={activeTab === 'imageTimeline' ? '' : 'hidden'}>
            <ImageTimeline />
          </div>
          <div className={activeTab === 'videoCaptioner' ? '' : 'hidden'}>
            <VideoCaptioner />
          </div>
        </div>
      </main>
    </div>
  );
};

export default App;
