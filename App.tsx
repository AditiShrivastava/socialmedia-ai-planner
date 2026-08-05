import React, { useState } from 'react';
import { ImageIcon, SparklesIcon, VideoIcon, CalendarIcon, BookOpenIcon, FilmIcon } from './components/icons';
import ImageSelector from './components/ImageSelector';
import VideoCaptioner from './components/VideoCaptioner';
import ImageTimeline from './components/ImageTimeline';
import DailyHub from './components/DailyHub';
import StoryBuilder from './components/StoryBuilder';
import SeamlessCarousel from './components/SeamlessCarousel';

type ActiveTab = 'dailyHub' | 'imageSelector' | 'videoCaptioner' | 'imageTimeline' | 'story' | 'seamlessCarousel';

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
      className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium text-sm transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 ${
        isActive
          ? 'bg-blue-500 text-white shadow-sm'
          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-700/60'
      }`}
      aria-current={isActive ? 'page' : undefined}
    >
      {icon}
      <span>{label}</span>
    </button>
  );

  return (
    <div className="relative min-h-screen bg-slate-900 text-slate-200 font-sans">
      <main className="relative z-10 container mx-auto max-w-5xl px-4 py-10 md:py-16">
        <header className="mb-10">
          <div className="flex items-center gap-3 mb-5">
            <span className="grid place-items-center w-10 h-10 rounded-xl bg-blue-500 shadow-lg shadow-blue-500/20">
              <SparklesIcon className="w-5 h-5 text-white" />
            </span>
            <div className="flex flex-col leading-tight">
              <span className="font-display text-lg font-semibold tracking-tight text-slate-100">AI Content Assistant</span>
              <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-slate-500">Aditi Shrivastava</span>
            </div>
          </div>
          <h1 className="font-display text-3xl md:text-5xl font-semibold tracking-tight text-slate-100 max-w-2xl">
            From a full roll to the frame worth posting.
          </h1>
          <p className="mt-4 text-base md:text-lg text-slate-400 max-w-xl leading-relaxed">
            Cull, score, caption, and cue the music — a grading console for the shots you actually ship.
          </p>
        </header>

        <nav
          className="w-full mb-10 flex flex-wrap gap-1 p-1 rounded-xl bg-slate-800/70 border border-slate-700 backdrop-blur-md"
          aria-label="Main navigation"
        >
          <TabButton
            icon={<SparklesIcon className="w-4 h-4" />}
            label="Today's Pick"
            isActive={activeTab === 'dailyHub'}
            onClick={() => handleTabChange('dailyHub')}
          />
          <TabButton
            icon={<ImageIcon className="w-4 h-4" />}
            label="Image Selector"
            isActive={activeTab === 'imageSelector'}
            onClick={() => handleTabChange('imageSelector')}
          />
          <TabButton
            icon={<CalendarIcon className="w-4 h-4" />}
            label="Image Timeline"
            isActive={activeTab === 'imageTimeline'}
            onClick={() => handleTabChange('imageTimeline')}
          />
          <TabButton
            icon={<BookOpenIcon className="w-4 h-4" />}
            label="Scroll Story"
            isActive={activeTab === 'story'}
            onClick={() => handleTabChange('story')}
          />
          <TabButton
            icon={<FilmIcon className="w-4 h-4" />}
            label="Seamless Carousel"
            isActive={activeTab === 'seamlessCarousel'}
            onClick={() => handleTabChange('seamlessCarousel')}
          />
          <TabButton
            icon={<VideoIcon className="w-4 h-4" />}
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
          <div className={activeTab === 'story' ? '' : 'hidden'}>
            <StoryBuilder />
          </div>
          <div className={activeTab === 'seamlessCarousel' ? '' : 'hidden'}>
            <SeamlessCarousel />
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
