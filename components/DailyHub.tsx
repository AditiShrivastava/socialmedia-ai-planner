import React, { useState, useEffect, useCallback } from 'react';
import { 
    SparklesIcon, MusicIcon, FileTextIcon, RefreshCwIcon, 
    CalendarIcon, SpinnerIcon, ImageIcon, CheckIcon, AlertTriangleIcon,
    LinkIcon, GlobeIcon, KeyIcon
} from './icons';
import { imageDB, DailyPick, StoredImage } from '../services/dbService';
import { generateDailyPick, fetchFromGoogleDrive } from '../services/geminiService';

const DailyHub: React.FC = () => {
    const [todayPick, setTodayPick] = useState<DailyPick | null>(null);
    const [pickedImage, setPickedImage] = useState<StoredImage | null>(null);
    const [previewUrl, setPreviewUrl] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [status, setStatus] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [history, setHistory] = useState<DailyPick[]>([]);
    
    // Automation Settings
    const [gdriveUrl, setGdriveUrl] = useState(() => localStorage.getItem('dailyPick_gdriveUrl') || '');
    const [gdriveApiKey, setGdriveApiKey] = useState(() => localStorage.getItem('dailyPick_gdriveApiKey') || '');
    const [isAutoSyncEnabled, setIsAutoSyncEnabled] = useState(() => {
        const saved = localStorage.getItem('dailyPick_autoSync');
        return saved === 'true'; // Default is OFF (false) to prevent slowing down the app
    });
    const [isTestingEmail, setIsTestingEmail] = useState(false);

    useEffect(() => {
        localStorage.setItem('dailyPick_gdriveUrl', gdriveUrl);
    }, [gdriveUrl]);

    useEffect(() => {
        localStorage.setItem('dailyPick_gdriveApiKey', gdriveApiKey);
    }, [gdriveApiKey]);

    useEffect(() => {
        localStorage.setItem('dailyPick_autoSync', String(isAutoSyncEnabled));
    }, [isAutoSyncEnabled]);
    
    const todayStr = new Date().toISOString().split('T')[0];

    const handleTestEmail = async () => {
        setIsTestingEmail(true);
        try {
            const res = await fetch('/api/automation/trigger', { method: 'POST' });
            if (!res.ok) throw new Error('Failed to trigger email automation');
            alert('Automation triggered! Check your email soon.');
        } catch (err: any) {
            alert('Testing failed: ' + err.message);
        } finally {
            setIsTestingEmail(false);
        }
    };

    const fetchPicks = useCallback(async () => {
        const pick = await imageDB.getDailyPick(todayStr);
        if (pick) {
            setTodayPick(pick);
            const images = await imageDB.getImages();
            const found = images.find(img => img.id === pick.imageId);
            if (found) {
                setPickedImage(found);
                setPreviewUrl(URL.createObjectURL(found.file));
            }
        }
        const allPicks = await imageDB.getAllDailyPicks();
        setHistory(allPicks.filter(h => h.date !== todayStr));
    }, [todayStr]);

    useEffect(() => {
        fetchPicks();
        return () => {
            if (previewUrl) URL.revokeObjectURL(previewUrl);
        };
    }, [fetchPicks]);

    const runDailyJob = async () => {
        setIsLoading(true);
        setError(null);
        setStatus('Initializing daily job...');
        try {
            // Step 1: Auto-Sync if enabled
            if (isAutoSyncEnabled && gdriveUrl && gdriveApiKey) {
                setStatus('Extracting latest pictures from Drive...');
                const files = await fetchFromGoogleDrive(gdriveUrl, gdriveApiKey, (p) => setStatus(p.message));
                for (const file of files) {
                    await imageDB.addImage(file);
                }
                setStatus('Sync complete. Analyzing gems...');
            }

            const allImages = await imageDB.getImages();
            if (allImages.length === 0) {
                throw new Error("No images found in your gallery. Add some photos or connect Drive to get your Daily Pick!");
            }

            setStatus('Curation in progress...');
            // Take the 12 most recent images for a better pick
            const recentImages = allImages.slice(0, 12);
            const files = recentImages.map(img => img.file);
            const indices = recentImages.map(img => img.id);

            const result = await generateDailyPick(files, indices);
            
            const newPick: DailyPick = {
                date: todayStr,
                imageId: result.actualImageIndex,
                caption: result.caption,
                music: result.music,
                analytics: {
                    reason: result.reason,
                    score: result.score
                }
            };

            await imageDB.saveDailyPick(newPick);
            setStatus('Your pick is ready!');
            await fetchPicks();
        } catch (err: any) {
            console.error("Daily job failed:", err);
            setError(err.message || "Failed to generate your Daily Pick. Try again later.");
        } finally {
            setIsLoading(false);
            setTimeout(() => setStatus(null), 3000);
        }
    };

    return (
        <div className="max-w-4xl mx-auto space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-700">
            {/* Header */}
            <div className="text-center space-y-2">
                <h2 className="text-3xl font-bold text-white flex items-center justify-center gap-3">
                    <CalendarIcon className="w-8 h-8 text-blue-400" />
                    Daily Hub
                </h2>
                <p className="text-slate-400">Your automated daily content curation.</p>
            </div>

            {/* Today's Section */}
            <div className="relative group">
                <div className="absolute -inset-1 bg-gradient-to-r from-blue-600 to-teal-500 rounded-2xl blur opacity-25 group-hover:opacity-40 transition duration-1000 group-hover:duration-200"></div>
                <div className="relative bg-slate-800 border border-slate-700 rounded-2xl p-6 md:p-8 overflow-hidden">
                    {!todayPick ? (
                        <div className="flex flex-col items-center justify-center py-12 space-y-6">
                            <div className="bg-slate-900 p-4 rounded-full border border-slate-700">
                                <SparklesIcon className="w-12 h-12 text-blue-400 animate-pulse" />
                            </div>
                            <div className="text-center space-y-2">
                                <h3 className="text-xl font-semibold text-white">Generate Today's Pick</h3>
                                <p className="text-slate-400 max-w-sm mx-auto">
                                    Our AI will analyze your recent uploads to find the perfect shot for today's post.
                                </p>
                            </div>
                            <button
                                onClick={runDailyJob}
                                disabled={isLoading}
                                className="px-8 py-3 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-full transition-all flex items-center gap-2 shadow-lg shadow-blue-900/40 disabled:opacity-50"
                            >
                                {isLoading ? <SpinnerIcon className="w-5 h-5 animate-spin" /> : <RefreshCwIcon className="w-5 h-5" />}
                                {isLoading ? 'Planning...' : 'Start Daily Analysis'}
                            </button>
                            {status && (
                                <p className="text-blue-400 text-sm font-medium animate-pulse">
                                    {status}
                                </p>
                            )}
                            {error && (
                                <div className="bg-red-900/20 border border-red-500/30 rounded-xl p-4 max-w-lg mx-auto">
                                    <div className="flex gap-3">
                                        <AlertTriangleIcon className="w-5 h-5 text-red-500 shrink-0" />
                                        <div className="space-y-1">
                                            <p className="text-red-400 text-sm font-semibold">
                                                {error.includes("Sharing Setting Error") ? "Action Required: Update Permissions" : "Error Occurred"}
                                            </p>
                                            {error.includes("Sharing Setting Error") ? (
                                                <ul className="text-red-400/80 text-xs list-disc list-inside space-y-1">
                                                    {error.split(':').slice(1).join(':').split('.').map((step, i) => (
                                                        step.trim() ? <li key={i}>{step.trim()}.</li> : null
                                                    ))}
                                                </ul>
                                            ) : (
                                                <p className="text-red-400/80 text-xs">{error}</p>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-8 items-start">
                            {/* Image Part */}
                            <div className="space-y-4">
                                <div className="aspect-[4/5] bg-slate-900 rounded-xl overflow-hidden border border-slate-700 shadow-2xl relative">
                                    {previewUrl ? (
                                        <img
                                            src={previewUrl}
                                            alt="Picture of the day"
                                            className="w-full h-full object-cover"
                                        />
                                    ) : (
                                        <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-center text-slate-400 p-6">
                                            <p className="text-sm">Preview unavailable for this pick.</p>
                                            <p className="text-xs text-slate-500">Tap Regenerate to refresh today's pick.</p>
                                        </div>
                                    )}
                                    <div className="absolute top-4 left-4 bg-blue-600/90 backdrop-blur-md px-4 py-1 rounded-full text-xs font-bold text-white shadow-lg">
                                        TODAY'S PICK
                                    </div>
                                    <div className="absolute bottom-4 right-4 bg-slate-900/80 backdrop-blur-md px-3 py-1 rounded-lg text-xs font-mono text-slate-300">
                                        Score: {todayPick.analytics.score}%
                                    </div>
                                </div>
                                <div className="bg-slate-900/50 p-4 rounded-xl border border-slate-700/50">
                                    <p className="text-xs text-slate-500 uppercase tracking-widest mb-1">Curation Logic</p>
                                    <p className="text-sm text-slate-300 italic">"{todayPick.analytics.reason}"</p>
                                </div>
                            </div>

                            {/* Details Choice */}
                            <div className="space-y-6">
                                <div className="space-y-3">
                                    <h4 className="text-lg font-bold text-white flex items-center gap-2">
                                        <FileTextIcon className="w-5 h-5 text-teal-400" />
                                        Instagram Ready
                                    </h4>
                                    <div className="bg-slate-900 p-4 rounded-xl border border-slate-700 group/caption relative">
                                        <p className="text-slate-200 leading-relaxed text-sm whitespace-pre-wrap">{todayPick.caption}</p>
                                        <button 
                                            onClick={() => navigator.clipboard.writeText(todayPick.caption)}
                                            className="absolute top-2 right-2 p-2 bg-slate-800 hover:bg-slate-700 rounded-md transition-colors opacity-0 group-hover/caption:opacity-100"
                                        >
                                            <CheckIcon className="w-4 h-4 text-slate-400" />
                                        </button>
                                    </div>
                                </div>

                                <div className="space-y-3">
                                    <h4 className="text-lg font-bold text-white flex items-center gap-2">
                                        <MusicIcon className="w-5 h-5 text-blue-400" />
                                        Suggested Audio
                                    </h4>
                                    <div className="grid grid-cols-1 gap-2">
                                        {todayPick.music.map((song, i) => (
                                            <div key={i} className="flex items-center justify-between bg-slate-900/80 p-3 rounded-lg border border-slate-700 hover:border-blue-500/50 transition-colors">
                                                <span className="text-sm text-slate-300 font-medium">{song}</span>
                                                <div className="w-2 h-2 rounded-full bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.5)]"></div>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                <div className="flex gap-4 pt-4">
                                    <button 
                                        onClick={runDailyJob}
                                        className="flex-1 py-3 bg-slate-700 hover:bg-slate-600 rounded-xl text-white font-semibold transition-all flex items-center justify-center gap-2"
                                    >
                                        <RefreshCwIcon className="w-4 h-4" />
                                        Regenerate
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* History Section */}
            <div className="pt-8 border-t border-slate-700/50">
                <div className="flex items-center justify-between mb-6">
                    <h3 className="text-xl font-bold text-white flex items-center gap-2">
                        <GlobeIcon className="w-5 h-5 text-indigo-400" />
                        Automation Settings
                    </h3>
                </div>
                <div className="bg-slate-800/40 border border-slate-700 rounded-xl p-6 space-y-4">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-white font-medium">Daily Auto-Sync</p>
                            <p className="text-xs text-slate-400">Extract images from Drive before picking the best shot.</p>
                        </div>
                        <button 
                            onClick={() => setIsAutoSyncEnabled(!isAutoSyncEnabled)}
                            className={`w-12 h-6 rounded-full transition-colors relative ${isAutoSyncEnabled ? 'bg-blue-600' : 'bg-slate-600'}`}
                        >
                            <div className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${isAutoSyncEnabled ? 'left-7' : 'left-1'}`}></div>
                        </button>
                    </div>

                    {isAutoSyncEnabled && (
                        <div className="space-y-4 pt-4 border-t border-slate-700/50 animate-in fade-in zoom-in-95 duration-300">
                             {/* How to use with Google Photos Guide */}
                             <div className="p-4 bg-blue-900/10 border border-blue-500/20 rounded-xl space-y-3">
                                <h4 className="text-[10px] font-bold text-blue-400 uppercase tracking-widest flex items-center gap-1">
                                    <AlertTriangleIcon className="w-3 h-3" />
                                    Google Drive vs Photos
                                </h4>
                                <p className="text-xs text-slate-300 leading-relaxed">
                                    This app works with <strong>Google Drive Folders</strong>. Since Google Photos is strictly private, the best workflow is:
                                </p>
                                <ul className="text-xs text-slate-400 list-decimal list-inside space-y-2">
                                    <li>Create a folder on <a href="https://drive.google.com" target="_blank" rel="noreferrer" className="text-blue-400 underline">Google Drive</a> (e.g., "Ready to Post").</li>
                                    <li>Right Click Folder → Share → Set to <strong>Anyone with link</strong>.</li>
                                    <li>Copy that URL and paste it below.</li>
                                    <li>In Google Photos, just select the ones you love and <strong>"Save to Drive"</strong> into that folder!</li>
                                </ul>
                            </div>

                             <div className="space-y-2">
                                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                                    <LinkIcon className="w-3 h-3" />
                                    Google Drive Folder URL
                                </label>
                                <input
                                    type="text"
                                    value={gdriveUrl}
                                    onChange={(e) => setGdriveUrl(e.target.value)}
                                    placeholder="https://drive.google.com/drive/folders/..."
                                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-sm text-slate-200 focus:outline-none focus:border-blue-500 transition-colors"
                                />
                            </div>
                            <div className="space-y-2">
                                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                                    <KeyIcon className="w-3 h-3" />
                                    Google Drive Access Key
                                </label>
                                <input
                                    type="password"
                                    value={gdriveApiKey}
                                    onChange={(e) => setGdriveApiKey(e.target.value)}
                                    placeholder="Enter your Google Cloud API Key"
                                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-4 py-2 text-sm text-slate-200 focus:outline-none focus:border-blue-500 transition-colors"
                                />
                                <p className="text-[10px] text-slate-500">This is the same API key you used for the Image Selector. It gives the app permission to find your photos.</p>
                            </div>
                            
                            <div className="pt-2">
                                <button
                                    onClick={handleTestEmail}
                                    disabled={isTestingEmail}
                                    className="w-full py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-lg transition-colors flex items-center justify-center gap-2"
                                >
                                    {isTestingEmail ? <SpinnerIcon className="w-3 h-3 animate-spin" /> : <RefreshCwIcon className="w-3 h-3" />}
                                    Test Daily Email Now
                                </button>
                                <p className="text-[10px] text-slate-500 mt-2 text-center">Requires RESEND_API_KEY in Settings.</p>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {history.length > 0 && (
                <div className="space-y-4">
                    <h3 className="text-xl font-bold text-white">Past Picks</h3>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                        {history.map((pick, i) => (
                            <div key={i} className="bg-slate-800 rounded-xl border border-slate-700 p-3 flex flex-col gap-2 hover:border-blue-500/50 transition-colors">
                                <div className="text-xs font-mono text-slate-500">{pick.date}</div>
                                <div className="text-sm font-medium text-slate-300 line-clamp-1">{pick.analytics.reason}</div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export default DailyHub;
