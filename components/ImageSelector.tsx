import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import JSZip from 'jszip';
import { 
    ImageIcon, LightbulbIcon, SparklesIcon, AlertTriangleIcon, UploadCloudIcon, 
    CopyIcon, DownloadIcon, RefreshCwIcon, MusicIcon, CheckIcon, VideoIcon, 
    FileTextIcon, LinkIcon, GlobeIcon, SpinnerIcon, KeyIcon, CheckSquareIcon, CameraIcon
} from './icons';
import Loader, { Step } from './Loader';
import { analyzeImages, generateCaptionForImage, generatePostCaption, generateSongSuggestions, fetchFromGoogleDrive, isHeicFile, convertHeicToJpegFile, analyzeContentTheme, generateReelPlan } from '../services/geminiService';
import type { ContentProfile, ReelAsset } from '../services/geminiService';
import { AnalyzedImage } from '../types';
import { imageDB, IMAGES_CHANGED_EVENT, RESULTS_CHANGED_EVENT } from '../services/dbService';
import { createReel, isReelSupported } from '../services/reelService';

// Stored image with DB id
interface StoredImageFile {
    id: number;
    file: File;
    previewUrl: string;
}
// Extend AnalyzedImage to include a preview URL for rendering
interface DisplayableAnalyzedImage extends AnalyzedImage {
  previewUrl: string;
}

// Add jsPDF and html2canvas to window interface for PDF generation
declare global {
    interface Window {
        jspdf: any;
        html2canvas: any;
    }
}

const ImageDropzone = ({ onFilesAdded, disabled }: { onFilesAdded: (files: File[]) => void, disabled?: boolean }) => {
    const [isDragging, setIsDragging] = useState(false);
    const fileInputRef = React.useRef<HTMLInputElement>(null);

    const handleDrag = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled) return;
        if (e.type === 'dragenter' || e.type === 'dragover') {
            setIsDragging(true);
        } else if (e.type === 'dragleave') {
            setIsDragging(false);
        }
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled) return;
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            onFilesAdded(Array.from(e.dataTransfer.files));
        }
    };

    const handleClick = () => {
        if (disabled) return;
        fileInputRef.current?.click();
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files.length > 0) {
            onFilesAdded(Array.from(e.target.files));
            e.target.value = ''; // Reset for re-uploading the same file
        }
    };

    return (
        <div
            onClick={handleClick}
            onDragEnter={handleDrag}
            onDragLeave={handleDrag}
            onDragOver={handleDrag}
            onDrop={handleDrop}
            className={`w-full p-6 border-2 border-dashed rounded-md text-center transition-colors duration-200
                ${disabled ? 'cursor-not-allowed bg-slate-800/60 border-slate-700' : 'cursor-pointer'}
                ${isDragging ? 'border-blue-500 bg-slate-800' : 'border-slate-600 hover:border-blue-500 hover:bg-slate-800/50'}`}
        >
            <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleFileChange}
                disabled={disabled}
            />
            <div className={`flex flex-col items-center justify-center gap-3 ${disabled ? 'text-slate-500' : 'text-slate-400'}`}>
                <UploadCloudIcon className="w-10 h-10" />
                <p className={`font-semibold ${disabled ? 'text-slate-400' : 'text-slate-300'}`}>
                    Click to upload or drag and drop
                </p>
                <p className="text-sm">Supports PNG, JPG, GIF, iPhone HEIC & RAW (.nef, .cr2, .arw)</p>
            </div>
        </div>
    );
};

const ImageModal = ({ image, onClose }: { image: DisplayableAnalyzedImage, onClose: () => void }) => {
    useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          onClose();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);
  
    return (
      <div
        className="fixed inset-0 bg-black/90 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
      >
        <style>{`
            @keyframes fade-in {
                from { opacity: 0; }
                to { opacity: 1; }
            }
            .animate-fade-in { animation: fade-in 0.2s ease-out; }
        `}</style>
        <button
          onClick={onClose}
          className="absolute top-4 right-4 text-white/70 hover:text-white text-5xl font-light z-50 transition-colors"
          aria-label="Close image view"
        >
          &times;
        </button>
        <div className="relative max-w-5xl max-h-[90vh] w-full" onClick={(e) => e.stopPropagation()}>
          <img
            src={image.previewUrl}
            alt={`Full view of ranked image`}
            className="w-full h-auto max-h-[90vh] object-contain rounded-lg shadow-2xl"
          />
        </div>
      </div>
    );
  };

const CameraModal = ({ onCapture, onClose }: { onCapture: (file: File) => void, onClose: () => void }) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [stream, setStream] = useState<MediaStream | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const startCamera = async () => {
            try {
                const mediaStream = await navigator.mediaDevices.getUserMedia({ video: true });
                setStream(mediaStream);
                if (videoRef.current) {
                    videoRef.current.srcObject = mediaStream;
                }
            } catch (err: any) {
                console.error("Error accessing camera:", err);
                setError("Could not access camera. Please check permissions.");
            }
        };

        startCamera();

        return () => {
            if (stream) {
                stream.getTracks().forEach(track => track.stop());
            }
        };
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const handleCapture = () => {
        if (videoRef.current && canvasRef.current) {
            const video = videoRef.current;
            const canvas = canvasRef.current;
            
            // Set canvas dimensions to match video stream
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            
            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                canvas.toBlob((blob) => {
                    if (blob) {
                        const file = new File([blob], `selfie-${Date.now()}.jpg`, { type: 'image/jpeg' });
                        onCapture(file);
                        onClose();
                    }
                }, 'image/jpeg', 0.95);
            }
        }
    };

    return (
        <div className="fixed inset-0 bg-black/90 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in">
             <div className="bg-slate-800 rounded-xl overflow-hidden max-w-lg w-full border border-slate-700 shadow-2xl relative">
                <div className="p-4 border-b border-slate-700 flex justify-between items-center">
                     <h3 className="text-xl font-semibold text-slate-100">Take a Photo</h3>
                     <button onClick={onClose} className="text-slate-400 hover:text-white text-2xl">&times;</button>
                </div>
                <div className="relative aspect-video bg-black flex items-center justify-center">
                    {error ? (
                        <p className="text-red-400 p-4 text-center">{error}</p>
                    ) : (
                        <video ref={videoRef} autoPlay playsInline className="w-full h-full object-cover transform scale-x-[-1]" />
                    )}
                    <canvas ref={canvasRef} className="hidden" />
                </div>
                <div className="p-4 flex justify-center gap-4 bg-slate-900/50">
                    <button 
                        onClick={onClose}
                        className="px-6 py-2 bg-slate-700 text-slate-200 rounded-full hover:bg-slate-600 transition-colors"
                    >
                        Cancel
                    </button>
                    <button 
                        onClick={handleCapture}
                        className="px-6 py-2 bg-blue-600 text-white rounded-full hover:bg-blue-500 transition-colors flex items-center gap-2"
                        disabled={!!error}
                    >
                        <CameraIcon className="w-5 h-5" />
                        Capture
                    </button>
                </div>
             </div>
        </div>
    );
};


const ImageSelector: React.FC = () => {
  const [imageFiles, setImageFiles] = useState<StoredImageFile[]>([]);
  const [selectedImageIds, setSelectedImageIds] = useState<Set<number>>(new Set());
  const [rejectedFiles, setRejectedFiles] = useState<{name: string, reason: string}[]>([]);
  const [prompt, setPrompt] = useState<string>('Select the best images based on visual appeal, composition, and emotional impact. The ranking criteria should prioritize photos that would look great as a high-quality social media post, have viral potential, or are visually striking. Prefer photos with good lighting and clear subjects.');
  const [captionPrompt, setCaptionPrompt] = useState<string>('A casual, first-person Instagram caption (e.g., using "I", "me", "we"). It should sound like I\'m posting it myself to my followers. Keep it trendy, relatable, and not formal at all. Use a mix of emojis. End with 3-5 relevant viral hashtags.');
  const [finalTopImages, setFinalTopImages] = useState<DisplayableAnalyzedImage[]>([]);
  const [postCaption, setPostCaption] = useState<string | null>(null);
  const [captions, setCaptions] = useState<Record<number, string>>({});
  const [songSuggestions, setSongSuggestions] = useState<string[] | null>(null);
  const [isGeneratingCaption, setIsGeneratingCaption] = useState<Record<number, boolean>>({});
  const [isGeneratingPostCaption, setIsGeneratingPostCaption] = useState<boolean>(false);
  const [postCaptionCopied, setPostCaptionCopied] = useState<boolean>(false);
  const [isGeneratingSongs, setIsGeneratingSongs] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadingSteps, setLoadingSteps] = useState<Step[]>([]);
  const [analysisComplete, setAnalysisComplete] = useState(false);
  const [isZipping, setIsZipping] = useState<boolean>(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);
  const [isCreatingVideo, setIsCreatingVideo] = useState<boolean>(false);
  const [videoCreationStatus, setVideoCreationStatus] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [songError, setSongError] = useState<string | null>(null);
  const [zoomedImage, setZoomedImage] = useState<DisplayableAnalyzedImage | null>(null);
  const stopRequested = useRef(false);
  const [elapsedTime, setElapsedTime] = useState<number | null>(null);
  const [analysisStarted, setAnalysisStarted] = useState(false);
  const [analysisMode, setAnalysisMode] = useState<'none' | 'batch' | 'full'>('none');
  const [currentBatch, setCurrentBatch] = useState(0); // 0-based index for batches
  
  const [gdriveUrl, setGdriveUrl] = useState<string>(() => localStorage.getItem('dailyPick_gdriveUrl') || '');
  const [gdriveApiKey, setGdriveApiKey] = useState<string>(() => localStorage.getItem('dailyPick_gdriveApiKey') || '');
  const [isImportingGdrive, setIsImportingGdrive] = useState<boolean>(false);
  const [gdriveImportStatus, setGdriveImportStatus] = useState<string>('');

  const [isFfmpegLoading, setIsFfmpegLoading] = useState(true);
  const [ffmpegError, setFfmpegError] = useState<string | null>(null);

  // Video clips to weave into the reel alongside the AI-picked photos. Held in
  // memory only — clips are large, and IndexedDB is reserved for the photo library.
  const [reelClips, setReelClips] = useState<{ id: number; file: File; previewUrl: string }[]>([]);
  const reelClipInputRef = useRef<HTMLInputElement>(null);

  // What the selected photos are actually of. Derived once per result set and
  // fed into every generator, so captions, songs and the reel all talk about the
  // same subject rather than falling back on generic wording.
  const [contentProfile, setContentProfile] = useState<ContentProfile | null>(null);
  const [isProfiling, setIsProfiling] = useState(false);
  const captionPromptTouched = useRef(false);

  // Natural-language brief for the reel edit.
  const [reelPrompt, setReelPrompt] = useState('');
  const [reelPlanMood, setReelPlanMood] = useState<string | null>(null);

  // New state for reference image
  const [referenceImage, setReferenceImage] = useState<File | null>(null);
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const refFileInputRef = useRef<HTMLInputElement>(null);

  const BATCH_SIZE = 30;
  const MIN_TOP_COUNT = 1;
  const MAX_TOP_COUNT = 30;

  // How many top images the analysis surfaces. Defaults to 10; user-adjustable.
  const [topCount, setTopCount] = useState<number>(() => {
    const saved = parseInt(localStorage.getItem('topImageCount') || '', 10);
    return Number.isFinite(saved) && saved >= MIN_TOP_COUNT && saved <= MAX_TOP_COUNT ? saved : 10;
  });

  const updateTopCount = (value: number) => {
    const clamped = Math.max(MIN_TOP_COUNT, Math.min(MAX_TOP_COUNT, Math.round(value)));
    setTopCount(clamped);
    try { localStorage.setItem('topImageCount', String(clamped)); } catch { /* ignore */ }
  };

  const selectedImages = useMemo(() => imageFiles.filter(img => selectedImageIds.has(img.id)), [imageFiles, selectedImageIds]);
  const totalBatches = useMemo(() => Math.ceil(selectedImages.length / BATCH_SIZE), [selectedImages.length]);
  
  const imageFilesRef = useRef<StoredImageFile[]>([]);
  imageFilesRef.current = imageFiles;

  const analysisResult = useMemo(() => {
    if (finalTopImages.length === 0 || isLoading) {
        return null;
    }
    const topN = Math.min(finalTopImages.length, topCount);
    return { topImages: finalTopImages.slice(0, topN) };
  }, [finalTopImages, isLoading, topCount]);

    const fetchAndSetImages = useCallback(() => {
        imageDB.getImages().then(storedImages => {
            const filesWithUrls = storedImages.map(({ id, file }) => ({
                id,
                file,
                previewUrl: URL.createObjectURL(file)
            }));
            
            setImageFiles(currentFiles => {
                currentFiles.forEach(f => URL.revokeObjectURL(f.previewUrl));
                return filesWithUrls;
            });
        }).catch(err => {
            console.error("Failed to load images from DB:", err);
            setError("Could not load previously saved images.");
        });
    }, []);

    // Load images and results from DB on mount, listen for changes, and handle cleanup
    useEffect(() => {
        fetchAndSetImages();
        
        // Load persisted results. The stored previewUrls are blob URLs from a past
        // session and no longer resolve after reload, so rebuild them from the images
        // still in the library (matched by their stored index).
        imageDB.getResult<DisplayableAnalyzedImage[]>('finalTopImages').then(async res => {
            if (res && res.length > 0) {
                const storedImages = await imageDB.getImages();
                const rehydrated = res.map(r => {
                    const source = storedImages[r.index];
                    // No source left in the library means the stale blob URL would
                    // render as a black box; blank it so the card shows a placeholder.
                    return { ...r, previewUrl: source ? URL.createObjectURL(source.file) : '' };
                });
                setFinalTopImages(rehydrated);
                setAnalysisComplete(true);
            }
        });
        imageDB.getResult<string>('postCaption').then(res => {
            if (res) setPostCaption(res);
        });
        imageDB.getResult<string[]>('songSuggestions').then(res => {
            if (res) setSongSuggestions(res);
        });
        imageDB.getResult<Record<number, string>>('captions').then(res => {
            if (res) setCaptions(res);
        });

        window.addEventListener(IMAGES_CHANGED_EVENT, fetchAndSetImages);
        return () => {
            window.removeEventListener(IMAGES_CHANGED_EVENT, fetchAndSetImages);
            // Cleanup object URLs on unmount using the ref
            imageFilesRef.current.forEach(image => URL.revokeObjectURL(image.previewUrl));
        };
    }, [fetchAndSetImages]);

    // Reel rendering uses built-in browser APIs, so there is nothing to download —
    // we only need to know whether this browser can record a canvas stream.
    useEffect(() => {
        setIsFfmpegLoading(false);
        if (!isReelSupported()) {
            setFfmpegError("This browser can't record video. Try Chrome, Edge, or Safari.");
        }
    }, []);


  const resetAnalysisState = () => {
    setFinalTopImages([]);
    setPostCaption(null);
    setSongSuggestions(null);
    setSongError(null);
    setElapsedTime(null);
    setAnalysisComplete(false);
    setAnalysisStarted(false);
    setCurrentBatch(0);
    setAnalysisMode('none');
    // A new photo set means the old content profile no longer describes it.
    setContentProfile(null);
    setReelPlanMood(null);

    // Clear persisted results
    imageDB.deleteResult('finalTopImages');
    imageDB.deleteResult('postCaption');
    imageDB.deleteResult('songSuggestions');
    imageDB.deleteResult('captions');
  };
  
  const handleStopAnalysis = () => {
    stopRequested.current = true;
    setIsLoading(false);
    setAnalysisStarted(false);
    setLoadingSteps([]);
    setAnalysisMode('none');
    setError(null);
  };

  const handleFilesAdded = async (newFiles: File[]) => {
    const accepted: File[] = [];
    const rejected: {name: string, reason: string}[] = [];
    // HEIC/HEIF (iPhone) often arrives with an empty MIME type, so match on extension too.
    const SUPPORTED_RAW_EXTENSIONS = ['.nef', '.cr2', '.arw', '.heic', '.heif'];

    // Create a set of existing file signatures for quick lookup
    const existingFileSignatures = new Set(imageFiles.map(f => `${f.file.name}-${f.file.size}`));

    newFiles.forEach(file => {
        const extension = `.${file.name.split('.').pop()?.toLowerCase()}`;
        if ((file.type && file.type.startsWith('image/')) || SUPPORTED_RAW_EXTENSIONS.includes(extension)) {
            const signature = `${file.name}-${file.size}`;
            if (!existingFileSignatures.has(signature)) {
                accepted.push(file);
            }
        } else {
            rejected.push({ name: file.name, reason: 'Unsupported file format.' });
        }
    });
    
    setRejectedFiles(rejected);
    setError(null);

    if (accepted.length > 0) {
        const newIds: number[] = [];
        for (const file of accepted) {
            try {
                // iPhone HEIC can't be shown by most browsers, so store a JPEG instead.
                const storable = isHeicFile(file) ? await convertHeicToJpegFile(file) : file;
                const id = await imageDB.addImage(storable);
                newIds.push(id);
            } catch (err) {
                console.error("Failed to save image to DB:", err);
                setError("Could not save one or more images.");
            }
        }
        
        if (newIds.length > 0) {
            setSelectedImageIds(prev => {
                const newSet = new Set(prev);
                newIds.forEach(id => newSet.add(id));
                return newSet;
            });
        }
        resetAnalysisState();
    }
  };

  const handleImportFromGdrive = async () => {
    if (!gdriveUrl || !gdriveApiKey || isImportingGdrive) {
        if (!gdriveApiKey) {
            setError("Google Drive API key is required for this feature.");
        }
        return;
    }

    setIsImportingGdrive(true);
    setError(null);
    setGdriveImportStatus('');

    try {
        const onProgress = ({ message, value, total }: { message: string, value?: number, total?: number }) => {
            if (value !== undefined && total !== undefined) {
                setGdriveImportStatus(`${message} (${value}/${total})`);
            } else {
                setGdriveImportStatus(message);
            }
        };

        const files = await fetchFromGoogleDrive(gdriveUrl, gdriveApiKey, onProgress);
        await handleFilesAdded(files); // Reuse the same logic to add and save files
    } catch (err: any) {
        setError(err.message || 'Failed to import from Google Drive.');
    } finally {
        setIsImportingGdrive(false);
        setGdriveImportStatus('');
    }
};

    const handleRemoveImage = async (idToRemove: number) => {
        setSelectedImageIds(prev => {
            const newSet = new Set(prev);
            newSet.delete(idToRemove);
            return newSet;
        });
        try {
            await imageDB.deleteImage(idToRemove);
            resetAnalysisState();
        } catch (err) {
            console.error("Failed to delete image from DB:", err);
            setError("Could not remove the selected image.");
        }
    };

    const handleToggleSelection = (id: number) => {
        setSelectedImageIds(prev => {
            const newSet = new Set(prev);
            if (newSet.has(id)) {
                newSet.delete(id);
            } else {
                newSet.add(id);
            }
            return newSet;
        });
        resetAnalysisState();
    };

    const handleSelectAll = () => {
        setSelectedImageIds(new Set(imageFiles.map(img => img.id)));
        resetAnalysisState();
    };

    const handleDeselectAll = () => {
        setSelectedImageIds(new Set());
        resetAnalysisState();
    };

    const handleClearLibrary = async () => {
        if (!window.confirm("Are you sure you want to clear all images from your library?")) return;
        try {
            await imageDB.clearImages();
            setSelectedImageIds(new Set());
            resetAnalysisState();
        } catch (err) {
            console.error("Failed to clear library:", err);
            setError("Could not clear images from library.");
        }
    };

    const handleRefFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files.length > 0) {
            setReferenceImage(e.target.files[0]);
            e.target.value = '';
        }
    };
  
  const handleBatchAnalysis = useCallback(async () => {
    if (isLoading || selectedImages.length === 0) return;

    let batchToAnalyze = currentBatch;
    if (analysisMode !== 'batch') {
        batchToAnalyze = 0;
        finalTopImages.forEach(image => URL.revokeObjectURL(image.previewUrl));
        setFinalTopImages([]);
        setPostCaption(null);
        setSongSuggestions(null);
    }

    if (batchToAnalyze >= totalBatches) return;
    
    stopRequested.current = false;
    setIsLoading(true);
    setAnalysisMode('batch');
    setAnalysisStarted(true);
    setError(null);
    setAnalysisComplete(false);
    const startTime = performance.now();

    try {
        setLoadingSteps([
            { text: `Analyzing Batch ${batchToAnalyze + 1} of ${totalBatches}...`, status: 'active' },
            { text: 'Processing results', status: 'pending' },
        ]);

        const startIndex = batchToAnalyze * BATCH_SIZE;
        const filesForBatch = selectedImages.slice(startIndex, startIndex + BATCH_SIZE);
        const filesWithOriginalIndices = filesForBatch.map((storedFile) => ({
            file: storedFile.file,
            originalIndex: imageFiles.findIndex(f => f.id === storedFile.id)
        }));

        const batchResult = await analyzeImages(filesWithOriginalIndices, prompt, () => {}, referenceImage || undefined);

        if (stopRequested.current) return;

        batchResult.sort((a, b) => b.score - a.score);
        const topFromBatch = batchResult.slice(0, topCount);

        finalTopImages.forEach(image => URL.revokeObjectURL(image.previewUrl));

        const displayableImages = topFromBatch.map(image => ({
            ...image,
            previewUrl: URL.createObjectURL(imageFiles[image.index].file)
        }));
        
        setFinalTopImages(displayableImages);
        imageDB.saveResult('finalTopImages', displayableImages);
        setCurrentBatch(batchToAnalyze + 1);
        setAnalysisComplete(true);
        setLoadingSteps([
            { text: `Analyzed Batch ${batchToAnalyze + 1}`, status: 'done' },
            { text: 'Results are ready!', status: 'done' },
        ]);
    } catch (err: any) {
        if (stopRequested.current) return;
        let errorMessage = `An error occurred during batch ${batchToAnalyze + 1} analysis.`;
        if (err instanceof Error) {
            errorMessage = err.message.toLowerCase().includes('failed to fetch')
                ? 'A network error occurred. Please check your internet connection and try again.'
                : err.message;
        } else if (typeof err === 'string') {
            errorMessage = err;
        }
        setError(errorMessage);
        setAnalysisComplete(true);
    } finally {
        setIsLoading(false);
        if (!stopRequested.current) {
            const endTime = performance.now();
            setElapsedTime((endTime - startTime) / 1000);
        }
    }
  }, [isLoading, imageFiles, selectedImages, prompt, currentBatch, BATCH_SIZE, analysisMode, finalTopImages, totalBatches, referenceImage, topCount]);


  const handleOverallAnalysis = useCallback(async () => {
    if (isLoading) return;

    if (selectedImages.length === 0) {
      setError('Please select at least one image to analyze.');
      return;
    }
    if (!prompt) {
      setError('Please provide analysis criteria.');
      return;
    }

    stopRequested.current = false;
    finalTopImages.forEach(image => URL.revokeObjectURL(image.previewUrl));
    setFinalTopImages([]);
    setIsLoading(true);
    setAnalysisMode('full');
    setCurrentBatch(0);
    setAnalysisStarted(true);
    setAnalysisComplete(false);
    setError(null);
    setPostCaption(null);
    setPostCaptionCopied(false);
    setCaptions({});
    setIsGeneratingCaption({});
    setSongSuggestions(null);
    setSongError(null);
    setElapsedTime(0);
    const startTime = performance.now();

    let topCandidatesFromBatches: AnalyzedImage[] = [];

    try {
      setLoadingSteps([
        { text: `Analyzing all ${totalBatches} batches in parallel...`, status: 'active' },
        { text: 'Running final analysis on top candidates...', status: 'pending' },
        { text: 'Processing final results', status: 'pending' },
      ]);

      const batchPromises = [];
      for (let i = 0; i < totalBatches; i++) {
        const startIndex = i * BATCH_SIZE;
        const filesForBatch = selectedImages.slice(startIndex, startIndex + BATCH_SIZE);
        const filesWithOriginalIndices = filesForBatch.map((storedFile) => ({
          file: storedFile.file,
          originalIndex: imageFiles.findIndex(f => f.id === storedFile.id)
        }));

        batchPromises.push(analyzeImages(filesWithOriginalIndices, prompt, () => {}, referenceImage || undefined));
      }

      const batchResults = await Promise.all(batchPromises);
      
      if (stopRequested.current) return;

      for (const batchResult of batchResults) {
        batchResult.sort((a, b) => b.score - a.score);
        // Keep at least `topCount` candidates per batch so the final ranking can
        // actually reach the requested number even from a single batch.
        const topFromBatch = batchResult.slice(0, topCount);
        topCandidatesFromBatches.push(...topFromBatch);
      }

      if (stopRequested.current) return;

      if (topCandidatesFromBatches.length === 0) {
        throw new Error("No suitable image candidates were found in the initial analysis.");
      }

      let finalAnalyzedImages: AnalyzedImage[] = [];
      const finalTotalBatches = Math.ceil(topCandidatesFromBatches.length / BATCH_SIZE);

      setLoadingSteps([
          { text: `Analyzed all ${totalBatches} batches.`, status: 'done' },
          { text: `Running final analysis on ${topCandidatesFromBatches.length} candidates in parallel...`, status: 'active' },
          { text: 'Processing final results', status: 'pending' },
      ]);

      const finalBatchPromises = [];
      for (let i = 0; i < finalTotalBatches; i++) {
        const startIndex = i * BATCH_SIZE;
        const candidatesForBatch = topCandidatesFromBatches.slice(startIndex, startIndex + BATCH_SIZE);
        
        const candidateFilesWithOriginalIndices = candidatesForBatch.map(candidate => ({
            file: imageFiles[candidate.index].file,
            originalIndex: candidate.index
        }));

        finalBatchPromises.push(analyzeImages(candidateFilesWithOriginalIndices, prompt, () => {}, referenceImage || undefined));
      }

      const finalBatchResults = await Promise.all(finalBatchPromises);

      if (stopRequested.current) return;
      
      for (const finalBatchResult of finalBatchResults) {
          finalAnalyzedImages.push(...finalBatchResult);
      }

      finalAnalyzedImages.sort((a, b) => b.score - a.score);
      const finalTopImagesResult = finalAnalyzedImages.slice(0, topCount);

      const displayableFinalImages = finalTopImagesResult.map(image => ({
        ...image,
        previewUrl: URL.createObjectURL(imageFiles[image.index].file)
      }));

      setFinalTopImages(displayableFinalImages);
      imageDB.saveResult('finalTopImages', displayableFinalImages);

      setLoadingSteps([
        { text: `Analyzed all ${totalBatches} batches`, status: 'done' },
        { text: `Final analysis on ${topCandidatesFromBatches.length} candidates complete`, status: 'done' },
        { text: 'Results are ready!', status: 'done' },
      ]);
      setAnalysisComplete(true);

    } catch (err: any) {
        if (stopRequested.current) return;
        let errorMessage = 'An unknown error occurred during the automated analysis.';
        if (err instanceof Error) {
             errorMessage = err.message.toLowerCase().includes('failed to fetch')
                ? 'A network error occurred. Please check your internet connection and try again.'
                : err.message;
        } else if (typeof err === 'string') {
            errorMessage = err;
        }
        setError(errorMessage);
        setAnalysisComplete(true);
    } finally {
      setIsLoading(false);
      if (!stopRequested.current) {
        const endTime = performance.now();
        setElapsedTime((endTime - startTime) / 1000);
      }
    }
  }, [imageFiles, selectedImages, prompt, isLoading, BATCH_SIZE, totalBatches, finalTopImages, referenceImage, topCount]);


  const handleGenerateCaption = useCallback(async (image: DisplayableAnalyzedImage) => {
    setIsGeneratingCaption(prev => ({ ...prev, [image.index]: true }));
    setError(null);
    try {
        const originalFile = imageFiles[image.index].file;
        const caption = await generateCaptionForImage(originalFile, image.reason, captionPrompt, contentProfile);
        setCaptions(prev => {
            const newCaptions = { ...prev, [image.index]: caption };
            imageDB.saveResult('captions', newCaptions);
            return newCaptions;
        });
    } catch (err: any) {
        setError(`Failed to generate caption: ${err.message}`);
    } finally {
        setIsGeneratingCaption(prev => ({ ...prev, [image.index]: false }));
    }
  }, [imageFiles, captionPrompt, contentProfile]);

  const handleGeneratePostCaption = useCallback(async () => {
    if (!analysisResult) return;

    setIsGeneratingPostCaption(true);
    setPostCaptionCopied(false);
    setError(null); // Clear any main errors

    try {
        const topImagesData = analysisResult.topImages.map(({ reason, score }) => ({ reason, score }));
        const topImageFiles = analysisResult.topImages.map(img => imageFiles[img.index].file);
        const newCaption = await generatePostCaption(topImagesData, prompt, captionPrompt, topImageFiles, contentProfile);
        setPostCaption(newCaption);
        imageDB.saveResult('postCaption', newCaption);
    } catch (captionError: any) {
        console.error("Failed to generate post caption:", captionError);
        setPostCaption("Could not generate the caption. Please try again.");
    } finally {
        setIsGeneratingPostCaption(false);
    }
  }, [analysisResult, prompt, captionPrompt, contentProfile]);
  
  const handleGenerateSongs = useCallback(async () => {
    if (!analysisResult) return;

    setIsGeneratingSongs(true);
    setSongError(null);

    try {
        const topImagesData = analysisResult.topImages.map(({ reason, score }) => ({ reason, score }));
        const topImageFiles = analysisResult.topImages.map(img => imageFiles[img.index].file);
        const songs = await generateSongSuggestions(topImagesData, prompt, topImageFiles, contentProfile);
        setSongSuggestions(songs);
        imageDB.saveResult('songSuggestions', songs);
    } catch (err: any) {
        console.error("Failed to generate song suggestions:", err);
        setSongError(err.message || "Could not generate song suggestions. Please try again.");
        setSongSuggestions(null);
    } finally {
        setIsGeneratingSongs(false);
    }
  }, [analysisResult, prompt, imageFiles, contentProfile]);
  
  const handleDownloadZip = async () => {
    if (!analysisResult || analysisResult.topImages.length === 0) return;

    setIsZipping(true);
    setError(null);

    try {
        const zip = new JSZip();
        const imagePromises = analysisResult.topImages.map(async (image, i) => {
            const originalFile = imageFiles[image.index].file;
            const rank = String(i + 1).padStart(2, '0');
            const newFilename = `${rank}-${originalFile.name}`;
            return { name: newFilename, data: originalFile };
        });

        const imagesToZip = await Promise.all(imagePromises);
        imagesToZip.forEach(img => zip.file(img.name, img.data));

        const zipBlob = await zip.generateAsync({ type: 'blob' });
        
        const link = document.createElement('a');
        link.href = URL.createObjectURL(zipBlob);
        link.download = 'ai-selected-images.zip';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(link.href);

    } catch (err) {
        console.error("Failed to create zip file:", err);
        setError("Could not create the zip file. Please try again.");
    } finally {
        setIsZipping(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (!analysisResult) return;

    if (!window.jspdf || !window.html2canvas) {
        setError("PDF generation library is not available. Please check your connection and refresh.");
        return;
    }

    setIsGeneratingPdf(true);
    setError(null);

    try {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'p', unit: 'px', format: 'a4' });
        
        const pageWidth = doc.internal.pageSize.getWidth();
        const pageHeight = doc.internal.pageSize.getHeight();
        const margin = 40;
        const contentWidth = pageWidth - margin * 2;
        let yPos = margin;

        const addHeader = () => {
          doc.setFontSize(24).setFont('helvetica', 'bold');
          doc.text('Smart Photo Analysis', pageWidth / 2, yPos, { align: 'center' });
          yPos += 40;
        };

        addHeader();

        doc.setFontSize(14).setFont('helvetica', 'bold');
        doc.text('Analysis Criteria:', margin, yPos);
        yPos += 20;

        doc.setFontSize(10).setFont('helvetica', 'normal');
        const criteriaLines = doc.splitTextToSize(prompt, contentWidth);
        doc.text(criteriaLines, margin, yPos);
        yPos += criteriaLines.length * 12 + 20;

        for (let i = 0; i < analysisResult.topImages.length; i++) {
            const image = analysisResult.topImages[i];
            const originalFile = imageFiles[image.index].file;
            const filename = `${String(i + 1).padStart(2, '0')}-${originalFile.name}`;
            
            let caption = 'Caption could not be generated.';
            try {
                caption = await generateCaptionForImage(originalFile, image.reason, captionPrompt, contentProfile);
            } catch (captionError) {
                console.error(`Failed to generate caption for PDF (Image index ${image.index}):`, captionError);
            }

            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.src = image.previewUrl;
            await new Promise((resolve, reject) => { 
                img.onload = resolve;
                img.onerror = (err) => reject(new Error(`Failed to load image for PDF: ${err}`));
            });

            const thumbWidth = 150;
            const thumbHeight = (img.height / img.width) * thumbWidth;
            const scale = 3;

            const canvas = document.createElement('canvas');
            canvas.width = thumbWidth * scale;
            canvas.height = thumbHeight * scale;
            const ctx = canvas.getContext('2d');

            if (!ctx) {
                throw new Error("Could not get canvas context for PDF generation");
            }

            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

            const dataUrl = canvas.toDataURL('image/jpeg', 0.95);
            
            const availableTextWidth = contentWidth - thumbWidth - 30;
            const reasonLines = doc.splitTextToSize(`Reason: ${image.reason}`, availableTextWidth);
            doc.setFontSize(9);
            const filenameLines = doc.splitTextToSize(filename, availableTextWidth);
            
            doc.setFontSize(10);
            const captionHeader = 'Generated Caption:';
            const captionLines = doc.splitTextToSize(caption, availableTextWidth);
            
            const textBlockHeight = 
                20 + // Rank/Score line
                (filenameLines.length * 10 + 8) + // Filename lines
                (reasonLines.length * 12 + 10) + // Reason lines + spacing
                12 + // Caption header line
                (captionLines.length * 12); // Caption lines
            const blockHeight = Math.max(thumbHeight, textBlockHeight) + 20;

            if (yPos + blockHeight > pageHeight - margin) {
                doc.addPage();
                yPos = margin;
                addHeader();
            }

            doc.addImage(dataUrl, 'JPEG', margin, yPos, thumbWidth, thumbHeight);
            
            const textX = margin + thumbWidth + 20;
            let textY = yPos + 5;

            doc.setFontSize(12).setFont('helvetica', 'bold');
            doc.text(`Rank #${i + 1} - Score: ${image.score}`, textX, textY);
            textY += 18;

            doc.setFontSize(9).setFont('helvetica', 'italic');
            doc.text(filenameLines, textX, textY);
            textY += (filenameLines.length * 10) + 8;

            doc.setFontSize(10).setFont('helvetica', 'normal');
            doc.text(reasonLines, textX, textY);
            textY += (reasonLines.length * 12) + 10;

            doc.setFont('helvetica', 'bold');
            doc.text(captionHeader, textX, textY);
            textY += 12;

            doc.setFont('helvetica', 'normal');
            doc.text(captionLines, textX, textY);

            yPos += blockHeight;
        }

        doc.save('ai-image-analysis-report.pdf');

    } catch (err: any) {
        console.error("Failed to generate PDF:", err);
        setError("Could not generate the PDF report. An unexpected error occurred.");
    } finally {
        setIsGeneratingPdf(false);
    }
  };
  
  /**
   * Works out what the top photos actually depict, once per result set.
   *
   * The default caption style is generic on purpose — it has to be, before we
   * know what the photos are. Once we do, we replace it with a style tailored to
   * the content (wedding photos get wedding language, landscapes get landscape
   * language), unless the user has already typed their own.
   */
  useEffect(() => {
    if (finalTopImages.length === 0 || contentProfile || isProfiling) return;

    let cancelled = false;
    const files = finalTopImages
        .map(img => imageFiles[img.index]?.file)
        .filter((f): f is File => !!f);
    if (files.length === 0) return;

    setIsProfiling(true);
    analyzeContentTheme(files)
        .then(profile => {
            if (cancelled) return;
            setContentProfile(profile);
            if (!captionPromptTouched.current && profile.captionStyle) {
                setCaptionPrompt(profile.captionStyle);
            }
        })
        .catch(err => {
            // Non-fatal: every generator still works without a profile.
            console.warn('Could not profile photo content:', err);
        })
        .finally(() => { if (!cancelled) setIsProfiling(false); });

    return () => { cancelled = true; };
  }, [finalTopImages, imageFiles, contentProfile, isProfiling]);

  const handleReelClipsAdded = (files: File[]) => {
    const clips = files.filter(f => f.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(f.name));
    const rejected = files.length - clips.length;
    if (rejected > 0) {
        setError(`${rejected} file${rejected > 1 ? 's were' : ' was'} not a video and was skipped.`);
    }
    if (clips.length === 0) return;
    setReelClips(prev => [
        ...prev,
        ...clips.map((file, i) => ({
            id: Date.now() + i,
            file,
            previewUrl: URL.createObjectURL(file),
        })),
    ]);
  };

  const handleRemoveReelClip = (id: number) => {
    setReelClips(prev => {
        const target = prev.find(c => c.id === id);
        if (target) URL.revokeObjectURL(target.previewUrl);
        return prev.filter(c => c.id !== id);
    });
  };

  // Release clip preview URLs when the component goes away.
  useEffect(() => {
    return () => {
        reelClips.forEach(c => URL.revokeObjectURL(c.previewUrl));
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Spreads the video clips evenly through the AI-picked photos so the reel
   * alternates between stills and motion instead of showing all photos, then all
   * clips.
   */
  const buildReelPlaylist = (photos: File[], clips: File[]): File[] => {
    if (clips.length === 0) return photos;
    if (photos.length === 0) return clips;

    const out: File[] = [];
    const gap = photos.length / (clips.length + 1);
    let nextClip = 0;
    for (let i = 0; i < photos.length; i++) {
        out.push(photos[i]);
        // Drop a clip in once we pass each evenly spaced slot.
        while (nextClip < clips.length && i + 1 >= Math.round(gap * (nextClip + 1))) {
            out.push(clips[nextClip]);
            nextClip++;
        }
    }
    while (nextClip < clips.length) out.push(clips[nextClip++]);
    return out;
  };

  const handleCreateVideo = async () => {
    if (!analysisResult) return;

    setIsCreatingVideo(true);
    setError(null);
    try {
        const topPhotos = analysisResult.topImages.map(img => imageFiles[img.index].file);
        const playlist = buildReelPlaylist(topPhotos, reelClips.map(c => c.file));

        // Ask the model for an edit plan, then render it deterministically. The
        // plan is advisory: if it fails or comes back unusable, the renderer
        // falls back to playlist order rather than failing the export.
        let plan = null;
        const photoReasons = new Map<File, string>(
            analysisResult.topImages.map(img => [imageFiles[img.index].file, img.reason] as [File, string]),
        );
        try {
            setVideoCreationStatus('Planning the edit...');
            const assets: ReelAsset[] = playlist.map((file, index) => ({
                index,
                kind: file.type.startsWith('video/') ? 'video' : 'photo',
                name: file.name,
                note: photoReasons.get(file),
            }));
            plan = await generateReelPlan(reelPrompt, assets, contentProfile);
            setReelPlanMood(plan?.mood ?? null);
        } catch (planError) {
            console.warn('Reel planning failed; using the default edit.', planError);
            setReelPlanMood(null);
        }

        const { blob, extension } = await createReel(playlist, ({ message }) => {
            setVideoCreationStatus(message);
        }, plan);

        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `instagram-reel.${extension}`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

    } catch (e: any) {
        console.error("Reel creation failed:", e);
        setError(e.message || "Could not create the reel. Please try again.");
    } finally {
        setIsCreatingVideo(false);
        setVideoCreationStatus('');
    }
  };


  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  }

  const handleCopyPostCaption = () => {
    if (!postCaption) return;
    navigator.clipboard.writeText(postCaption).then(() => {
        setPostCaptionCopied(true);
        setTimeout(() => setPostCaptionCopied(false), 2000);
    });
  }

  const renderBatchButtonText = () => {
    if (isLoading && analysisMode === 'batch') return 'Analyzing...';
    if (analysisMode === 'batch' && currentBatch >= totalBatches && selectedImages.length > 0) return 'All Batches Analyzed';
    if (analysisMode === 'batch' && currentBatch > 0) return `Analyze Next Batch (${currentBatch + 1}/${totalBatches})`;
    return `Start Batch Analysis (${selectedImages.length})`;
  };


  return (
    <div className="max-w-4xl mx-auto grid grid-cols-1 gap-8">
        <style>{`
            @keyframes card-enter {
                from { opacity: 0; transform: scale(0.95) translateY(10px); }
                to { opacity: 1; transform: scale(1) translateY(0); }
            }
            .card-enter-animation { 
                animation: card-enter 0.5s ease-out forwards;
            }
            @keyframes fade-in-down {
                0% { opacity: 0; transform: translateY(-20px); }
                100% { opacity: 1; transform: translateY(0); }
            }
            .analysis-complete-banner { 
                animation: fade-in-down 0.5s ease-in-out forwards;
            }
        `}</style>

        {isCameraOpen && <CameraModal onCapture={setReferenceImage} onClose={() => setIsCameraOpen(false)} />}

        {/* Step 1: Image Upload */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
            <div className="flex items-center gap-3 mb-4">
                <div className="bg-blue-500/10 text-blue-400 p-2 rounded-full">
                    <ImageIcon className="w-6 h-6" />
                </div>
                <h2 className="text-2xl font-semibold text-slate-100">Step 1: Add Images</h2>
            </div>
            
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <ImageDropzone onFilesAdded={handleFilesAdded} disabled={isImportingGdrive} />

                <div className="flex flex-col gap-4 justify-center">
                    <div>
                        <div className="flex items-center gap-3 mb-2">
                            <GlobeIcon className="w-5 h-5 text-slate-400" />
                            <label htmlFor="gdrive-url" className="text-slate-300 font-medium">Import from Google Drive</label>
                        </div>
                        <input
                            id="gdrive-url"
                            type="url"
                            value={gdriveUrl}
                            onChange={(e) => setGdriveUrl(e.target.value)}
                            disabled={isImportingGdrive}
                            placeholder="Paste public Google Drive folder link here"
                            className="w-full p-2 bg-slate-900 border border-slate-600 rounded-md focus:ring-2 focus:ring-blue-500 focus:outline-none transition-shadow text-slate-300 disabled:opacity-50"
                            aria-label="Google Drive folder URL"
                        />
                    </div>
                    
                    <div>
                        <div className="flex items-center gap-3 mb-2">
                            <KeyIcon className="w-5 h-5 text-slate-400" />
                            <label htmlFor="gdrive-api-key" className="text-slate-300 font-medium">Google Drive API Key</label>
                        </div>
                        <input
                            id="gdrive-api-key"
                            type="password"
                            value={gdriveApiKey}
                            onChange={(e) => setGdriveApiKey(e.target.value)}
                            disabled={isImportingGdrive}
                            placeholder="Enter your Google Cloud API Key"
                            className="w-full p-2 bg-slate-900 border border-slate-600 rounded-md focus:ring-2 focus:ring-blue-500 focus:outline-none transition-shadow text-slate-300 disabled:opacity-50"
                            aria-label="Google Drive API Key"
                        />
                    </div>

                    <button
                        onClick={handleImportFromGdrive}
                        disabled={isImportingGdrive || !gdriveUrl || !gdriveApiKey}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-700 text-slate-200 font-semibold rounded-md hover:bg-slate-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        {isImportingGdrive ? <SpinnerIcon className="w-5 h-5 animate-spin" /> : <LinkIcon className="w-5 h-5" />}
                        <span>{isImportingGdrive ? 'Importing...' : 'Import from Drive'}</span>
                    </button>
                </div>
            </div>

            {gdriveImportStatus && (
                <div className="mt-4 text-sm text-blue-300 bg-blue-900/30 p-2 rounded-md">{gdriveImportStatus}</div>
            )}

            {rejectedFiles.length > 0 && (
                <div className="mt-4 bg-yellow-900/50 border border-yellow-700 text-yellow-300 p-3 rounded-lg">
                    <h4 className="font-bold flex items-center gap-2">
                        <AlertTriangleIcon className="w-5 h-5 text-yellow-400" />
                        <span>Some files were ignored</span>
                    </h4>
                    <ul className="list-disc list-inside text-sm mt-1 pl-2">
                        {rejectedFiles.map((file, index) => (
                            <li key={index}><strong>{file.name}</strong>: {file.reason}</li>
                        ))}
                    </ul>
                </div>
            )}
            
            <div className="mt-6 pt-4 border-t border-slate-700">
                <div className="bg-slate-900/50 p-3 rounded-md text-center">
                    <p className="text-slate-400 text-sm">
                        Images are saved in your browser. View all your stored images in the <strong className="text-slate-300">'Image Timeline'</strong> tab.
                    </p>
                </div>
            </div>

        </div>

        {/* Step 2: Select from Library */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
            <div className="flex items-center gap-3 mb-4">
                 <div className="bg-blue-500/10 text-blue-500 p-2 rounded-full">
                    <CheckSquareIcon className="w-6 h-6" />
                </div>
                <h2 className="text-2xl font-semibold text-slate-100">Step 2: Select Images from Library</h2>
            </div>
             <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mb-4 p-4 bg-slate-900/50 rounded-lg border border-slate-700">
                <p className="text-slate-300 font-semibold text-lg">
                    <span className="text-indigo-400">{selectedImageIds.size}</span> / {imageFiles.length} images selected
                </p>
                 <div className="flex flex-wrap items-center gap-3">
                    <button onClick={handleSelectAll} disabled={imageFiles.length === 0} className="px-4 py-2 bg-slate-700 text-slate-200 font-semibold rounded-md hover:bg-slate-600 transition-colors disabled:opacity-50">Select All</button>
                    <button onClick={handleDeselectAll} disabled={selectedImageIds.size === 0} className="px-4 py-2 bg-slate-700 text-slate-200 font-semibold rounded-md hover:bg-slate-600 transition-colors disabled:opacity-50">Deselect All</button>
                    <button onClick={handleClearLibrary} disabled={imageFiles.length === 0} className="px-4 py-2 bg-red-900/60 hover:bg-red-800 text-red-200 font-semibold rounded-md transition-colors disabled:opacity-50 flex items-center gap-1.5">Clear Library</button>
                 </div>
            </div>
            {imageFiles.length > 0 ? (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3 max-h-96 overflow-y-auto pr-2">
                    {imageFiles.map(image => (
                         <div
                            key={image.id}
                            className="relative aspect-square cursor-pointer group rounded-lg overflow-hidden"
                            onClick={() => handleToggleSelection(image.id)}
                        >
                            <img
                                src={image.previewUrl}
                                alt={image.file.name}
                                className={`w-full h-full object-cover transition-all duration-300 group-hover:scale-110 ${selectedImageIds.has(image.id) ? 'scale-110' : ''}`}
                                loading="lazy"
                            />
                            {selectedImageIds.has(image.id) ? (
                                <>
                                    <div className="absolute inset-0 bg-blue-600/60 border-4 border-blue-400 rounded-lg"></div>
                                    <div className="absolute top-1.5 right-1.5 bg-blue-500 text-white rounded-full w-6 h-6 flex items-center justify-center shadow-lg">
                                        <CheckIcon className="w-4 h-4" />
                                    </div>
                                </>
                            ) : (
                                <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity"></div>
                            )}
                             <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveImage(image.id);
                                }}
                                className="absolute bottom-1 right-1 bg-red-600/80 text-white rounded-full w-5 h-5 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 hover:bg-red-500 transition-transform hover:scale-110"
                                aria-label={`Remove ${image.file.name}`}
                            >
                                &times;
                            </button>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="text-center py-8 text-slate-500">
                    <ImageIcon className="w-12 h-12 mx-auto mb-2" />
                    <p>Your uploaded images will appear here.</p>
                </div>
            )}
        </div>

        {/* New Step: Target Subject */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
             <div className="flex items-center gap-3 mb-4">
                <div className="bg-blue-500/10 text-blue-500 p-2 rounded-full">
                    <CameraIcon className="w-6 h-6" />
                </div>
                <h2 className="text-2xl font-semibold text-slate-100">Step 3: Target Specific Subject (Optional)</h2>
            </div>
            <p className="text-slate-400 mb-6">
                Upload a photo or take a selfie to help the AI identify and prioritize a specific person in the group.
            </p>
            
            {!referenceImage ? (
                <div className="flex flex-col sm:flex-row gap-4 justify-center">
                    <input
                        ref={refFileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={handleRefFileChange}
                    />
                    <button 
                        onClick={() => refFileInputRef.current?.click()}
                        className="flex items-center justify-center gap-2 px-6 py-3 bg-slate-700 hover:bg-slate-600 rounded-lg text-slate-200 font-semibold transition-all"
                    >
                        <UploadCloudIcon className="w-5 h-5" />
                        Upload Reference Photo
                    </button>
                    <button 
                        onClick={() => setIsCameraOpen(true)}
                        className="flex items-center justify-center gap-2 px-6 py-3 bg-slate-700 hover:bg-slate-600 rounded-lg text-slate-200 font-semibold transition-all"
                    >
                        <CameraIcon className="w-5 h-5" />
                        Take Selfie
                    </button>
                </div>
            ) : (
                <div className="flex flex-col items-center">
                    <div className="relative group">
                        <img 
                            src={URL.createObjectURL(referenceImage)} 
                            alt="Reference" 
                            className="w-48 h-48 object-cover rounded-full border-4 border-blue-500/50 shadow-lg"
                        />
                        <button
                            onClick={() => setReferenceImage(null)}
                            className="absolute top-0 right-0 bg-red-600 hover:bg-red-500 text-white rounded-full p-2 shadow-lg transition-transform hover:scale-110"
                        >
                            &times;
                        </button>
                    </div>
                    <p className="mt-3 text-blue-500 font-medium flex items-center gap-2">
                        <CheckIcon className="w-4 h-4" />
                        Target Set: {referenceImage.name}
                    </p>
                </div>
            )}
        </div>


        {/* Step 4: Criteria */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
            <div className="flex items-center gap-3 mb-4">
                <div className="bg-blue-500/10 text-blue-500 p-2 rounded-full">
                    <LightbulbIcon className="w-6 h-6" />
                </div>
                <h2 className="text-2xl font-semibold text-slate-100">Step 4: Define Image Criteria</h2>
            </div>
            <p className="text-slate-400 mb-4">
                Tell the AI what makes a "good" image. Be specific! Think about mood, composition, colors, and purpose.
            </p>
            <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g., A professional photo for a corporate website"
                className="w-full p-3 bg-slate-900 border border-slate-600 rounded-md focus:ring-2 focus:ring-blue-500 focus:outline-none transition-shadow text-slate-300 h-28"
            />
        </div>

        {/* Step 5: Caption Style */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
            <div className="flex items-center gap-3 mb-4">
                <div className="bg-blue-500/10 text-blue-500 p-2 rounded-full">
                    <SparklesIcon className="w-6 h-6" />
                </div>
                <h2 className="text-2xl font-semibold text-slate-100">Step 5: Describe Caption Style</h2>
            </div>
            <p className="text-slate-400 mb-4">
                Provide a style for the AI-generated captions for your images and for the overall post.
            </p>
            <input
                type="text"
                value={captionPrompt}
                onChange={(e) => { captionPromptTouched.current = true; setCaptionPrompt(e.target.value); }}
                placeholder="e.g., Short and engaging, with 3 hashtags"
                className="w-full p-3 bg-slate-900 border border-slate-600 rounded-md focus:ring-2 focus:ring-blue-500 focus:outline-none transition-shadow text-slate-300"
            />
        </div>
        
        {/* Step 6: Analysis Method */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
            <div className="flex items-center gap-3 mb-4">
                <div className="bg-blue-500/10 text-blue-500 p-2 rounded-full">
                    <SparklesIcon className="w-6 h-6" />
                </div>
                <h2 className="text-2xl font-semibold text-slate-100">Step 6: Choose Analysis Method</h2>
            </div>

            {/* How many top images to surface */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6 p-4 bg-slate-900/50 rounded-lg border border-slate-700">
                <div>
                    <label htmlFor="top-count" className="text-slate-200 font-semibold">Number of top images</label>
                    <p className="text-xs text-slate-400 mt-0.5">How many of the best shots to surface. Default 10.</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <button
                        onClick={() => updateTopCount(topCount - 1)}
                        disabled={topCount <= MIN_TOP_COUNT}
                        className="w-9 h-9 rounded-lg bg-slate-700 text-slate-200 font-bold text-lg hover:bg-slate-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        aria-label="Fewer images"
                    >
                        &minus;
                    </button>
                    <input
                        id="top-count"
                        type="number"
                        min={MIN_TOP_COUNT}
                        max={MAX_TOP_COUNT}
                        value={topCount}
                        onChange={(e) => updateTopCount(parseInt(e.target.value, 10) || MIN_TOP_COUNT)}
                        className="w-16 text-center bg-slate-900 border border-slate-600 rounded-lg px-2 py-1.5 text-slate-100 font-mono font-semibold focus:outline-none focus:border-blue-500 transition-colors"
                    />
                    <button
                        onClick={() => updateTopCount(topCount + 1)}
                        disabled={topCount >= MAX_TOP_COUNT}
                        className="w-9 h-9 rounded-lg bg-slate-700 text-slate-200 font-bold text-lg hover:bg-slate-600 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        aria-label="More images"
                    >
                        +
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="bg-slate-900/50 p-4 rounded-lg border border-slate-700 flex flex-col">
                    <h3 className="font-semibold text-slate-200 text-lg">Review Batch by Batch</h3>
                    <p className="text-sm text-slate-400 mb-4 mt-1 flex-grow">Analyze images in groups and review the top images from each batch. Ideal for very large collections or quick checks.</p>
                    
                    {imageFiles.length > 0 && selectedImageIds.size === 0 && (
                        <p className="text-xs text-blue-400 mb-2 font-medium italic">Select images in Step 2 to enable</p>
                    )}

                    <button
                        onClick={handleBatchAnalysis}
                        disabled={isLoading || selectedImages.length === 0 || (analysisMode === 'batch' && currentBatch >= totalBatches)}
                        className="w-full mt-auto inline-flex items-center justify-center gap-2 px-4 py-3 bg-gradient-to-r from-slate-600 to-slate-700 text-white font-semibold rounded-lg shadow-lg hover:shadow-slate-600/50 transform hover:scale-105 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed disabled:scale-100"
                    >
                        <SparklesIcon className="w-5 h-5" />
                        {renderBatchButtonText()}
                    </button>
                </div>
                <div className="bg-slate-900/50 p-4 rounded-lg border border-slate-700 flex flex-col">
                    <h3 className="font-semibold text-slate-200 text-lg">Find Overall Best</h3>
                    <p className="text-sm text-slate-400 mb-4 mt-1 flex-grow">Run a comprehensive, two-phase analysis on all selected images to find the definitive top {topCount}.</p>
                    
                    {imageFiles.length > 0 && selectedImageIds.size === 0 && (
                        <p className="text-xs text-blue-400 mb-2 font-medium italic">Select images in Step 2 to enable</p>
                    )}

                    <button
                        onClick={handleOverallAnalysis}
                        disabled={isLoading || selectedImages.length === 0}
                        className="w-full mt-auto inline-flex items-center justify-center gap-2 px-4 py-3 bg-gradient-to-r from-blue-500 to-blue-600 text-white font-semibold rounded-lg shadow-lg hover:shadow-blue-500/50 transform hover:scale-105 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed disabled:scale-100"
                    >
                        <SparklesIcon className="w-5 h-5" />
                        {isLoading && analysisMode === 'full' ? 'Analyzing...' : `Analyze ${selectedImages.length} Images`}
                    </button>
                </div>
            </div>
        </div>

        {/* Results Section */}
        <div className="mt-8 space-y-8">
            {isLoading && <Loader steps={loadingSteps} onStop={handleStopAnalysis} />}
            
            {error && !isLoading && (
                <div className="bg-red-900/50 border border-red-700 text-red-300 p-4 rounded-lg flex items-center gap-3">
                    <AlertTriangleIcon className="w-6 h-6 text-red-400 flex-shrink-0" />
                    <div>
                        <h3 className="font-bold">An Error Occurred</h3>
                        <p>{error}</p>
                    </div>
                </div>
            )}
            {analysisComplete && !isLoading && !error && (
                <div className="analysis-complete-banner bg-green-900/50 border border-green-700 text-green-300 p-4 rounded-lg flex items-center justify-center gap-3 text-xl font-semibold">
                    <CheckIcon className="w-8 h-8 text-green-400" />
                    Analysis Complete!
                </div>
            )}
            
            {!isLoading && (finalTopImages.length > 0 || (analysisComplete && !error)) && (
                <div className="space-y-8">
                    <div className="text-center">
                        <h2 className="text-3xl font-bold text-slate-100">
                            {analysisMode === 'batch' && totalBatches > 0
                                ? `Results for Batch ${currentBatch} of ${totalBatches}`
                                : 'Overall Analysis Results'
                            }
                        </h2>
                        <p className="text-slate-400 mt-1">The top images selected by the AI, sorted by rank.</p>
                        {elapsedTime !== null && elapsedTime > 0 && (
                            <p className="text-sm text-slate-500 mt-2">
                                Last analysis took: {elapsedTime.toFixed(2)} seconds.
                            </p>
                        )}
                    </div>

                    {/* --- Overall Caption, Download & Songs (only show if results are final) --- */}
                    {analysisResult && (
                        <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
                            <div className="lg:col-span-3 bg-slate-800/50 rounded-xl border border-slate-700 p-6 shadow-lg">
                                <h3 className="text-2xl font-bold text-teal-400 mb-3">Overall Post Caption</h3>
                                {!postCaption && !isGeneratingPostCaption && (
                                    <div>
                                        <p className="text-slate-400 text-sm mb-4">Generate a single caption for a carousel post using the top images.</p>
                                        <button
                                            onClick={handleGeneratePostCaption}
                                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-teal-600/50 text-teal-200 font-semibold rounded-md hover:bg-teal-600/70 transition-colors"
                                        >
                                            <SparklesIcon className="w-5 h-5" />
                                            Generate Post Caption
                                        </button>
                                    </div>
                                )}

                                {isGeneratingPostCaption && (
                                    <div className="flex items-center gap-2 text-slate-400">
                                        <div className="w-4 h-4 border-2 border-dashed rounded-full animate-spin border-slate-400"></div>
                                        <span>Generating caption...</span>
                                    </div>
                                )}
                                
                                {postCaption && !isGeneratingPostCaption && (
                                    <div className="relative bg-slate-900/70 p-4 rounded-md">
                                        <p className="text-slate-300 whitespace-pre-wrap pr-12">{postCaption}</p>
                                        <div className="absolute top-4 right-4 flex flex-col gap-2">
                                            <button
                                                onClick={handleCopyPostCaption}
                                                disabled={postCaptionCopied}
                                                className="p-1.5 bg-slate-700/50 rounded-md text-slate-400 hover:text-white hover:bg-slate-700 transition-colors disabled:text-green-400 disabled:cursor-default"
                                                aria-label={postCaptionCopied ? "Copied!" : "Copy post caption"}
                                            >
                                                {postCaptionCopied ? <CheckIcon className="w-5 h-5" /> : <CopyIcon className="w-5 h-5" />}
                                            </button>
                                            <button
                                                onClick={handleGeneratePostCaption}
                                                disabled={isGeneratingPostCaption}
                                                className="p-1.5 bg-slate-700/50 rounded-md text-slate-400 hover:text-white hover:bg-slate-700 transition-colors disabled:opacity-50"
                                                aria-label="Regenerate post caption"
                                            >
                                                <RefreshCwIcon className="w-5 h-5" />
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                            <div className="lg:col-span-2 space-y-6">
                                <div className="bg-slate-800/50 rounded-xl border border-slate-700 p-6 shadow-lg">
                                    <h3 className="text-xl font-bold text-slate-100 mb-3">Download Results</h3>
                                    <p className="text-slate-400 text-sm mb-4">Get a ZIP file of images or a detailed PDF report.</p>
                                    <div className="flex flex-col sm:flex-row gap-4">
                                        <button
                                            onClick={handleDownloadZip}
                                            disabled={isZipping}
                                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-700 text-slate-200 font-semibold rounded-md hover:bg-slate-600 transition-colors disabled:opacity-50"
                                        >
                                            <DownloadIcon className="w-5 h-5" />
                                            {isZipping ? 'Zipping...' : '.zip'}
                                        </button>
                                        <button
                                            onClick={handleDownloadPdf}
                                            disabled={isGeneratingPdf}
                                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-700 text-slate-200 font-semibold rounded-md hover:bg-slate-600 transition-colors disabled:opacity-50"
                                        >
                                            <FileTextIcon className="w-5 h-5" />
                                            {isGeneratingPdf ? 'Generating...' : '.pdf'}
                                        </button>
                                    </div>
                                </div>

                                <div className="bg-slate-800/50 rounded-xl border border-slate-700 p-6 shadow-lg">
                                    <div className="flex items-center gap-3 mb-3">
                                        <MusicIcon className="w-6 h-6 text-purple-400" />
                                        <h3 className="text-xl font-bold text-slate-100">Song Suggestions</h3>
                                    </div>
                                    {!songSuggestions && !isGeneratingSongs && !songError && (
                                        <div>
                                            <p className="text-slate-400 text-sm mb-4">Get trending song ideas for your Instagram Reel or post.</p>
                                            <button
                                                onClick={handleGenerateSongs}
                                                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-purple-600/50 text-purple-200 font-semibold rounded-md hover:bg-purple-600/70 transition-colors"
                                            >
                                                <SparklesIcon className="w-5 h-5" />
                                                Suggest Songs
                                            </button>
                                        </div>
                                    )}
                                    {isGeneratingSongs && (
                                        <div className="flex items-center gap-2 text-slate-400">
                                            <div className="w-4 h-4 border-2 border-dashed rounded-full animate-spin border-slate-400"></div>
                                            <span>Finding trendy music...</span>
                                        </div>
                                    )}
                                    {songError && (
                                        <div className="text-red-400 text-sm">
                                            <p>{songError}</p>
                                        </div>
                                    )}
                                    {songSuggestions && (
                                        <div>
                                            <ul className="space-y-2">
                                                {songSuggestions.map((song, i) => (
                                                    <li key={i} className="flex items-start gap-2 text-slate-300">
                                                        <MusicIcon className="w-4 h-4 mt-1 flex-shrink-0 text-purple-400" />
                                                        <span>{song}</span>
                                                    </li>
                                                ))}
                                            </ul>
                                            <button
                                                onClick={handleGenerateSongs}
                                                disabled={isGeneratingSongs}
                                                className="w-full mt-4 inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-700 text-slate-300 font-semibold text-sm rounded-md hover:bg-slate-600 transition-colors"
                                            >
                                                <RefreshCwIcon className="w-4 h-4" />
                                                Regenerate
                                            </button>
                                        </div>
                                    )}
                                </div>
                                
                                <div className="bg-slate-800/50 rounded-xl border border-slate-700 p-6 shadow-lg">
                                    <div className="flex items-center gap-3 mb-3">
                                        <VideoIcon className="w-6 h-6 text-blue-500" />
                                        <h3 className="text-xl font-bold text-slate-100">Instagram Reel</h3>
                                    </div>
                                    <p className="text-slate-400 text-sm mb-4">
                                        Build a vertical 1080&times;1920 reel from your top photos — nothing cropped.
                                        Describe the edit you want and the AI plans the cut.
                                    </p>

                                    <label htmlFor="reel-prompt" className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">
                                        Describe your reel
                                    </label>
                                    <textarea
                                        id="reel-prompt"
                                        value={reelPrompt}
                                        onChange={(e) => setReelPrompt(e.target.value)}
                                        disabled={isCreatingVideo}
                                        placeholder={contentProfile
                                            ? `e.g. A punchy ${contentProfile.mood.toLowerCase()} edit — quick cuts, build to the best shot`
                                            : 'e.g. Slow romantic montage, soft transitions, end on the group photo'}
                                        className="w-full p-3 mb-3 h-20 bg-slate-900 border border-slate-600 rounded-md text-sm text-slate-200 focus:ring-2 focus:ring-blue-500 focus:outline-none transition-shadow disabled:opacity-50"
                                    />

                                    {contentProfile && (
                                        <p className="text-[11px] text-slate-500 mb-3 -mt-1">
                                            Detected: <span className="text-slate-400">{contentProfile.occasion}</span>
                                            {' — '}captions, music and the edit are tuned to this.
                                        </p>
                                    )}

                                    <input
                                        ref={reelClipInputRef}
                                        type="file"
                                        accept="video/*"
                                        multiple
                                        className="hidden"
                                        onChange={(e) => {
                                            if (e.target.files?.length) handleReelClipsAdded(Array.from(e.target.files));
                                            e.target.value = '';
                                        }}
                                    />

                                    {reelClips.length > 0 && (
                                        <ul className="mb-3 space-y-2">
                                            {reelClips.map(clip => (
                                                <li key={clip.id} className="flex items-center gap-3 bg-slate-900/60 border border-slate-700 rounded-lg p-2">
                                                    <video
                                                        src={clip.previewUrl}
                                                        muted
                                                        playsInline
                                                        preload="metadata"
                                                        className="w-12 h-12 object-cover rounded-md bg-slate-900 shrink-0"
                                                    />
                                                    <span className="text-xs text-slate-300 truncate flex-grow">{clip.file.name}</span>
                                                    <button
                                                        onClick={() => handleRemoveReelClip(clip.id)}
                                                        disabled={isCreatingVideo}
                                                        className="text-slate-500 hover:text-red-400 transition-colors px-2 text-lg leading-none disabled:opacity-40"
                                                        aria-label={`Remove ${clip.file.name}`}
                                                    >
                                                        &times;
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}

                                    <button
                                        onClick={() => reelClipInputRef.current?.click()}
                                        disabled={isCreatingVideo}
                                        className="w-full mb-3 inline-flex items-center justify-center gap-2 px-4 py-2 bg-slate-700 text-slate-200 font-semibold rounded-md hover:bg-slate-600 transition-colors disabled:opacity-50"
                                    >
                                        <UploadCloudIcon className="w-5 h-5" />
                                        {reelClips.length > 0 ? 'Add more clips' : 'Add video clips (optional)'}
                                    </button>

                                    <button
                                        onClick={handleCreateVideo}
                                        disabled={isCreatingVideo || !!ffmpegError}
                                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 font-semibold rounded-md hover:bg-blue-500 transition-colors disabled:opacity-50"
                                    >
                                        {isCreatingVideo ? <SpinnerIcon className="w-5 h-5 animate-spin" /> : <VideoIcon className="w-5 h-5" />}
                                        {isCreatingVideo ? 'Building reel...' : ffmpegError ? 'Not supported' : 'Create Reel'}
                                    </button>
                                    {isCreatingVideo && videoCreationStatus && (
                                        <p className="text-xs text-slate-400 mt-2 text-center font-mono">{videoCreationStatus}</p>
                                    )}
                                    {!isCreatingVideo && reelPlanMood && (
                                        <p className="text-[11px] text-slate-500 mt-2 text-center">
                                            Last edit: <span className="text-slate-400">{reelPlanMood}</span>
                                        </p>
                                    )}
                                    {isCreatingVideo && (
                                        <p className="text-[11px] text-slate-500 mt-2 text-center">
                                            Recording in real time — keep this tab open.
                                        </p>
                                    )}
                                    {ffmpegError && (
                                        <p className="text-xs text-red-400 mt-2 text-center">{ffmpegError}</p>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 pt-8 border-t border-slate-700 mt-8">
                        {finalTopImages.map((image, i) => (
                            <div 
                                key={image.index} 
                                className="bg-slate-800/50 rounded-xl border border-slate-700 overflow-hidden shadow-lg flex flex-col card-enter-animation"
                                style={{ animationDelay: `${i * 30}ms` }}
                             >
                                <div
                                    className={`relative group ${image.previewUrl ? 'cursor-pointer' : ''}`}
                                    onClick={() => image.previewUrl && setZoomedImage(image)}
                                >
                                    {image.previewUrl ? (
                                        <img
                                            src={image.previewUrl}
                                            alt={`Rank ${i + 1}`}
                                            className="w-full h-48 object-contain bg-slate-900"
                                        />
                                    ) : (
                                        <div className="w-full h-48 flex flex-col items-center justify-center gap-2 bg-slate-900 text-slate-500 px-4 text-center">
                                            <ImageIcon className="w-6 h-6" />
                                            <p className="text-xs">This photo is no longer in your library</p>
                                        </div>
                                    )}
                                    {image.previewUrl && <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                                       <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line><line x1="11" y1="8" x2="11" y2="14"></line><line x1="8" y1="11" x2="14" y2="11"></line></svg>
                                    </div>}
                                    <div className="absolute top-2 left-2 bg-black/70 backdrop-blur-sm text-white text-xs font-mono font-semibold px-2.5 py-1 rounded-md">
                                        #{i + 1}
                                    </div>
                                     <div className="absolute top-2 right-2 bg-blue-600 text-white text-xs font-mono font-semibold px-2.5 py-1 rounded-md">
                                        {image.score}
                                    </div>
                                </div>
                                <div className="p-4 flex-grow flex flex-col">
                                    <p className="text-slate-400 text-sm mb-4 flex-grow"><strong>Reason:</strong> {image.reason}</p>
                                    {captions[image.index] ? (
                                        <div className="relative bg-slate-900/70 p-3 rounded-md mt-auto">
                                            <p className="text-slate-300 text-sm whitespace-pre-wrap pr-10">{captions[image.index]}</p>
                                            <button onClick={() => copyToClipboard(captions[image.index]!)} className="absolute top-2 right-2 p-1.5 bg-slate-700/50 rounded-md text-slate-400 hover:text-white hover:bg-slate-700 transition-colors" aria-label="Copy caption">
                                                <CopyIcon className="w-4 h-4" />
                                            </button>
                                        </div>
                                    ) : (
                                        <button
                                            onClick={() => handleGenerateCaption(image)}
                                            disabled={isGeneratingCaption[image.index]}
                                            className="w-full mt-auto inline-flex items-center justify-center gap-2 px-4 py-2 bg-blue-600/50 text-blue-200 font-semibold rounded-md hover:bg-blue-600/70 transition-colors disabled:opacity-50"
                                        >
                                            {isGeneratingCaption[image.index] ? (
                                                <>
                                                    <SpinnerIcon className="w-5 h-5 animate-spin" />
                                                    <span>Generating...</span>
                                                </>
                                            ) : (
                                                <>
                                                    <SparklesIcon className="w-5 h-5" />
                                                    <span>Generate Caption</span>
                                                </>
                                            )}
                                        </button>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
        
        {zoomedImage && <ImageModal image={zoomedImage} onClose={() => setZoomedImage(null)} />}

    </div>
  );
};

export default ImageSelector;