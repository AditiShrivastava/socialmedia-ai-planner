import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { SparklesIcon, AlertTriangleIcon, UploadCloudIcon, CopyIcon, VideoIcon, CheckIcon } from './icons';
import Loader from './Loader';
import { generateCaptionForVideo } from '../services/geminiService';
import { imageDB } from '../services/dbService';

const VideoDropzone = ({ onFileAdded }: { onFileAdded: (file: File) => void }) => {
    const [isDragging, setIsDragging] = useState(false);
    const fileInputRef = React.useRef<HTMLInputElement>(null);

    const handleDrag = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === 'dragenter' || e.type === 'dragover') {
            setIsDragging(true);
        } else if (e.type === 'dragleave') {
            setIsDragging(false);
        }
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            onFileAdded(e.dataTransfer.files[0]);
        }
    };

    const handleClick = () => {
        fileInputRef.current?.click();
    };

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files.length > 0) {
            onFileAdded(e.target.files[0]);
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
            className={`w-full p-6 border-2 border-dashed rounded-md text-center cursor-pointer transition-colors duration-200
                ${isDragging ? 'border-blue-500 bg-slate-800' : 'border-slate-600 hover:border-blue-500 hover:bg-slate-800/50'}`}
        >
            <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={handleFileChange}
            />
            <div className="flex flex-col items-center justify-center gap-3 text-slate-400">
                <UploadCloudIcon className="w-10 h-10" />
                <p className="font-semibold text-slate-300">
                    Click to upload or drag and drop
                </p>
                <p className="text-sm">Supports MP4, MOV, WebM, etc. (Max 15MB)</p>
            </div>
        </div>
    );
};

const VideoCaptioner: React.FC = () => {
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [captionPrompt, setCaptionPrompt] = useState<string>('A short and punchy caption, around three or four lines, with relevant hashtags for TikTok.');
  const [generatedCaption, setGeneratedCaption] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Load persisted results on mount
  useEffect(() => {
    imageDB.getResult<string>('videoCaption').then(res => {
      if (res) setGeneratedCaption(res);
    });
  }, []);

  const previewUrl = useMemo(() => (videoFile ? URL.createObjectURL(videoFile) : null), [videoFile]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleFileAdded = async (file: File) => {
    setVideoFile(null);
    setGeneratedCaption(null);
    setError(null);

    if (!file.type.startsWith('video/')) {
        setError('Unsupported file format. Please upload a video file.');
        return;
    }

    const MAX_FILE_SIZE = 20 * 1024 * 1024; // Increased to 20 MB since we're not compressing

    if (file.size > MAX_FILE_SIZE) {
        setError(`Video is too large (${(file.size / 1024 / 1024).toFixed(1)}MB). Please use a smaller video (Max 20MB).`);
        return;
    }

    setVideoFile(file);
  };

  const removeVideo = () => {
    setVideoFile(null);
    setGeneratedCaption(null);
    setError(null);
    imageDB.deleteResult('videoCaption');
  }

  const handleGenerate = useCallback(async () => {
    if (!videoFile) {
      setError('Please upload a video file.');
      return;
    }
    if (!captionPrompt) {
      setError('Please provide a caption style prompt.');
      return;
    }

    setIsLoading(true);
    setError(null);
    setGeneratedCaption(null);
    setCopied(false);

    try {
      const caption = await generateCaptionForVideo(videoFile, captionPrompt);
      setGeneratedCaption(caption);
      imageDB.saveResult('videoCaption', caption);
    } catch (err: any) {
      setError(err.message || 'An unknown error occurred.');
    } finally {
      setIsLoading(false);
    }
  }, [videoFile, captionPrompt]);

   const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="max-w-4xl mx-auto grid grid-cols-1 gap-8">
        {/* Step 1: Upload Video */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
            <div className="flex items-center gap-3 mb-4">
                <div className="bg-blue-500/10 text-blue-400 p-2 rounded-full">
                    <VideoIcon className="w-6 h-6" />
                </div>
                <h2 className="text-2xl font-semibold text-slate-100">Step 1: Upload Your Video</h2>
            </div>
            {!videoFile && !isProcessing && (
                 <VideoDropzone onFileAdded={handleFileAdded} />
            )}
            {videoFile && (
                <div className="mt-4">
                    <div className="relative group">
                        <video src={previewUrl!} controls className="w-full rounded-md max-h-72"></video>
                        <button onClick={removeVideo} className="absolute top-2 right-2 bg-black/50 text-white rounded-full w-6 h-6 flex items-center justify-center text-sm opacity-0 group-hover:opacity-100 transition-opacity" aria-label={`Remove ${videoFile.name}`}>
                            &times;
                        </button>
                    </div>
                     <p className="text-sm text-slate-400 mt-2 text-center truncate">{videoFile.name} ({ (videoFile.size / 1024 / 1024).toFixed(2) } MB)</p>
                </div>
            )}
        </div>

        {/* Step 2: Caption Style */}
        <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
            <div className="flex items-center gap-3 mb-4">
                <div className="bg-blue-500/10 text-blue-500 p-2 rounded-full">
                    <SparklesIcon className="w-6 h-6" />
                </div>
                <h2 className="text-2xl font-semibold text-slate-100">Step 2: Describe Caption Style</h2>
            </div>
            <p className="text-slate-400 mb-4">
                Provide a style for the AI-generated caption. Be descriptive about the tone, length, and any desired hashtags.
            </p>
            <input
                type="text"
                value={captionPrompt}
                onChange={(e) => setCaptionPrompt(e.target.value)}
                placeholder="e.g., Short and engaging, with 3 hashtags"
                className="w-full p-3 bg-slate-900 border border-slate-600 rounded-md focus:ring-2 focus:ring-blue-500 focus:outline-none transition-shadow text-slate-300"
            />
        </div>

        {/* Action Button */}
        <div className="text-center">
             <button
                onClick={handleGenerate}
                disabled={isLoading || isProcessing || !videoFile}
                className="inline-flex items-center justify-center gap-2 px-8 py-4 bg-gradient-to-r from-blue-500 to-blue-600 text-white font-bold text-lg rounded-full shadow-lg hover:shadow-blue-500/50 transform hover:scale-105 transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed disabled:scale-100"
            >
                <SparklesIcon className="w-6 h-6" />
                {isLoading ? 'Generating...' : isProcessing ? 'Processing...' : 'Generate Caption'}
            </button>
        </div>

        {/* Results Section */}
        <div className="mt-8">
            {isLoading && <Loader steps={[{ text: 'AI is analyzing your video and writing a caption...', status: 'active' }]} />}
            {isProcessing && <Loader steps={[{ text: 'Processing video... This may take a moment.', status: 'active' }]} />}
            {error && (
                <div className="bg-red-900/50 border border-red-700 text-red-300 p-4 rounded-lg flex items-center gap-3">
                    <AlertTriangleIcon className="w-6 h-6 text-red-400 flex-shrink-0" />
                    <div>
                        <h3 className="font-bold">An Error Occurred</h3>
                        <p>{error}</p>
                    </div>
                </div>
            )}
            {generatedCaption && (
                 <div className="bg-slate-800/50 rounded-xl border border-slate-700 p-6 shadow-lg">
                    <h3 className="text-2xl font-bold text-teal-400 mb-3">Generated Video Caption</h3>
                    <div className="relative bg-slate-900/70 p-4 rounded-md">
                        <p className="text-slate-300 whitespace-pre-wrap pr-12">{generatedCaption}</p>
                        <button 
                            onClick={() => copyToClipboard(generatedCaption)}
                            disabled={copied}
                            className="absolute top-1/2 -translate-y-1/2 right-4 p-2 bg-slate-700/50 rounded-md text-slate-400 hover:text-white hover:bg-slate-700 transition-colors disabled:text-green-400 disabled:cursor-default" 
                            aria-label={copied ? "Copied to clipboard" : "Copy caption"}
                        >
                            {copied ? (
                                <CheckIcon className="w-5 h-5" />
                            ) : (
                                <CopyIcon className="w-5 h-5" />
                            )}
                        </button>
                    </div>
                </div>
            )}
        </div>
    </div>
  );
};

export default VideoCaptioner;