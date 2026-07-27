import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { imageDB, StoredImage, IMAGES_CHANGED_EVENT } from '../services/dbService';
import { AlertTriangleIcon, ImageIcon } from './icons';

interface DisplayableStoredImage extends StoredImage {
    previewUrl: string;
}

const ImageTimeline: React.FC = () => {
    const [images, setImages] = useState<DisplayableStoredImage[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const imagesRef = useRef<DisplayableStoredImage[]>([]);
    imagesRef.current = images;

    const fetchImages = useCallback(async () => {
        setLoading(true);
        try {
            const storedImages = await imageDB.getImages();

            const imagesWithUrls = storedImages.map(img => ({
                ...img,
                previewUrl: URL.createObjectURL(img.file)
            }));
            
            setImages(currentImages => {
                currentImages.forEach(img => URL.revokeObjectURL(img.previewUrl));
                return imagesWithUrls;
            });
        } catch (err) {
            console.error("Failed to load images from DB:", err);
            setError("Could not load stored images.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchImages();
        window.addEventListener(IMAGES_CHANGED_EVENT, fetchImages);

        return () => {
            window.removeEventListener(IMAGES_CHANGED_EVENT, fetchImages);
            // Cleanup object URLs on unmount using the ref to avoid stale closures
            imagesRef.current.forEach(image => URL.revokeObjectURL(image.previewUrl));
        };
    }, [fetchImages]);

    const handleRemoveImage = async (idToRemove: number) => {
        try {
            await imageDB.deleteImage(idToRemove);
            // State will be updated via the 'images-changed' event listener
        } catch (err) {
            console.error("Failed to delete image:", err);
            setError("Could not remove the selected image.");
        }
    };
    
    const handleClearAll = async () => {
        if (!window.confirm("Are you sure you want to clear all images from your timeline library?")) return;
        try {
            await imageDB.clearImages();
             // State will be updated via the 'images-changed' event listener
        } catch (err) {
            console.error("Failed to clear images:", err);
            setError("Could not clear all images from the database.");
        }
    };

    const groupedImages = useMemo(() => {
        const groups: { [key: string]: DisplayableStoredImage[] } = {};
        const today = new Date();
        const yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);
        
        const todayStr = today.toDateString();
        const yesterdayStr = yesterday.toDateString();

        const formatter = new Intl.DateTimeFormat('en-US', {
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });

        images.forEach(image => {
            const imageDate = new Date(image.timestamp);
            let key: string;
            if (imageDate.toDateString() === todayStr) {
                key = 'Today';
            } else if (imageDate.toDateString() === yesterdayStr) {
                key = 'Yesterday';
            } else {
                key = formatter.format(imageDate);
            }
            if (!groups[key]) {
                groups[key] = [];
            }
            groups[key].push(image);
        });
        return groups;
    }, [images]);

    if (loading && images.length === 0) {
        return <div className="text-center text-slate-400">Loading image timeline...</div>;
    }

    return (
        <div className="max-w-6xl mx-auto">
            <div className="bg-slate-800/50 rounded-xl p-6 border border-slate-700 shadow-lg">
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6 pb-4 border-b border-slate-700">
                    <div className="flex items-center gap-3">
                        <div className="bg-blue-500/10 text-blue-400 p-2 rounded-full">
                            <ImageIcon className="w-6 h-6" />
                        </div>
                        <h2 className="text-2xl font-semibold text-slate-100">Image Timeline</h2>
                    </div>
                    {images.length > 0 && (
                        <button 
                            onClick={handleClearAll} 
                            className="px-4 py-2 bg-red-800/60 hover:bg-red-800/80 rounded-md text-sm font-medium text-red-200 transition-colors"
                        >
                            Clear All Images
                        </button>
                    )}
                </div>
                
                {error && (
                    <div className="bg-red-900/50 border border-red-700 text-red-300 p-4 rounded-lg flex items-center gap-3 mb-4">
                        <AlertTriangleIcon className="w-6 h-6 text-red-400 flex-shrink-0" />
                        <p>{error}</p>
                    </div>
                )}

                {images.length === 0 && !loading ? (
                    <div className="text-center py-12">
                        <ImageIcon className="w-16 h-16 mx-auto text-slate-600 mb-4" />
                        <h3 className="text-xl font-semibold text-slate-300">Your timeline is empty.</h3>
                        <p className="text-slate-400 mt-2">Images you upload in the "Image Selector" tab will appear here.</p>
                    </div>
                ) : (
                    <div className="space-y-8">
                        {Object.entries(groupedImages).map(([date, imagesInGroup]) => (
                            <div key={date}>
                                <h3 className="text-lg font-semibold text-slate-300 pb-2 mb-4 border-b border-slate-700">
                                    {date}
                                </h3>
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                                    {/* Fix: Add type assertion as TypeScript compiler fails to infer the type of imagesInGroup. */}
                                    {(imagesInGroup as DisplayableStoredImage[]).map(image => (
                                        <div key={image.id} className="relative group aspect-square">
                                            <img
                                                src={image.previewUrl}
                                                alt={image.file.name}
                                                className="w-full h-full object-cover rounded-lg bg-slate-700 shadow-md"
                                                loading="lazy"
                                            />
                                            <div className="absolute inset-0 bg-black/70 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center p-2">
                                                <button
                                                    onClick={() => handleRemoveImage(image.id)}
                                                    className="absolute top-2 right-2 text-white bg-red-600/80 rounded-full w-7 h-7 flex items-center justify-center text-xl font-bold hover:bg-red-500 transition-transform hover:scale-110"
                                                    aria-label={`Remove ${image.file.name}`}
                                                >
                                                    &times;
                                                </button>
                                                <p className="text-xs text-white text-center truncate px-1">{image.file.name}</p>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};

export default ImageTimeline;
