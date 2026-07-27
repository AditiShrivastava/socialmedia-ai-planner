// services/dbService.ts

const DB_NAME = 'ai-image-selector-db';
const DB_VERSION = 3;
const STORE_NAME = 'images';
const RESULTS_STORE = 'results';
const DAILY_PICKS_STORE = 'daily_picks';

export const IMAGES_CHANGED_EVENT = 'images-changed';
export const RESULTS_CHANGED_EVENT = 'results-changed';
export const DAILY_PICK_CHANGED_EVENT = 'daily-pick-changed';

export interface StoredImage {
    id: number;
    file: File;
    timestamp: number;
}

export interface DailyPick {
    date: string; // YYYY-MM-DD
    imageId: number;
    caption: string;
    music: string[];
    teSong?: string; // Telugu song if specified
    analytics: {
        reason: string;
        score: number;
    };
}

class ImageDBService {
    private dbPromise: Promise<IDBDatabase>;

    constructor() {
        this.dbPromise = new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = () => {
                console.error("IndexedDB error:", request.error);
                reject(new Error("Failed to open IndexedDB."));
            };

            request.onupgradeneeded = (event) => {
                const db = (event.target as IDBOpenDBRequest).result;
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    const store = db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
                    store.createIndex('timestamp', 'timestamp', { unique: false });
                }
                if (!db.objectStoreNames.contains(RESULTS_STORE)) {
                    db.createObjectStore(RESULTS_STORE, { keyPath: 'key' });
                }
                if (!db.objectStoreNames.contains(DAILY_PICKS_STORE)) {
                    db.createObjectStore(DAILY_PICKS_STORE, { keyPath: 'date' });
                }
            };

            request.onsuccess = (event) => {
                resolve((event.target as IDBOpenDBRequest).result);
            };
        });
    }

    private async getStore(storeName: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
        const db = await this.dbPromise;
        return db.transaction(storeName, mode).objectStore(storeName);
    }

    async addImage(file: File): Promise<number> {
        const store = await this.getStore(STORE_NAME, 'readwrite');
        // Deconstruct the File object into a plain object to avoid DataCloneError on some platforms.
        const storable = {
            name: file.name,
            type: file.type,
            lastModified: file.lastModified,
            blob: file, // The File object is a Blob and should be cloneable this way.
            timestamp: Date.now(),
        };
        return new Promise((resolve, reject) => {
            const request = store.add(storable);
            request.onsuccess = () => {
                window.dispatchEvent(new CustomEvent(IMAGES_CHANGED_EVENT));
                resolve(request.result as number);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async getImages(): Promise<StoredImage[]> {
        const store = await this.getStore(STORE_NAME, 'readonly');
        return new Promise((resolve, reject) => {
            const request = store.getAll();
            request.onsuccess = () => {
                const result = (request.result as any[]).map(item => {
                    // Reconstruct the File object from the stored parts.
                    const file = new File([item.blob], item.name, {
                        type: item.type,
                        lastModified: item.lastModified,
                    });
                    // Return an object that matches the StoredImage interface.
                    return {
                        id: item.id,
                        file: file,
                        timestamp: item.timestamp,
                    };
                }).sort((a, b) => b.timestamp - a.timestamp);
                resolve(result);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async deleteImage(id: number): Promise<void> {
        const store = await this.getStore(STORE_NAME, 'readwrite');
        return new Promise((resolve, reject) => {
            const request = store.delete(id);
            request.onsuccess = () => {
                window.dispatchEvent(new CustomEvent(IMAGES_CHANGED_EVENT));
                resolve();
            };
            request.onerror = () => reject(request.error);
        });
    }

    async clearImages(): Promise<void> {
        const store = await this.getStore(STORE_NAME, 'readwrite');
        return new Promise((resolve, reject) => {
            const request = store.clear();
            request.onsuccess = () => {
                window.dispatchEvent(new CustomEvent(IMAGES_CHANGED_EVENT));
                resolve();
            };
            request.onerror = () => reject(request.error);
        });
    }

    async saveResult(key: string, data: any): Promise<void> {
        const store = await this.getStore(RESULTS_STORE, 'readwrite');
        return new Promise((resolve, reject) => {
            const request = store.put({ key, data, timestamp: Date.now() });
            request.onsuccess = () => {
                window.dispatchEvent(new CustomEvent(RESULTS_CHANGED_EVENT));
                resolve();
            };
            request.onerror = () => reject(request.error);
        });
    }

    async getResult<T>(key: string): Promise<T | null> {
        const store = await this.getStore(RESULTS_STORE, 'readonly');
        return new Promise((resolve, reject) => {
            const request = store.get(key);
            request.onsuccess = () => {
                resolve(request.result ? request.result.data : null);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async deleteResult(key: string): Promise<void> {
        const store = await this.getStore(RESULTS_STORE, 'readwrite');
        return new Promise((resolve, reject) => {
            const request = store.delete(key);
            request.onsuccess = () => {
                window.dispatchEvent(new CustomEvent(RESULTS_CHANGED_EVENT));
                resolve();
            };
            request.onerror = () => reject(request.error);
        });
    }

    async saveDailyPick(pick: DailyPick): Promise<void> {
        const store = await this.getStore(DAILY_PICKS_STORE, 'readwrite');
        return new Promise((resolve, reject) => {
            const request = store.put(pick);
            request.onsuccess = () => {
                window.dispatchEvent(new CustomEvent(DAILY_PICK_CHANGED_EVENT));
                resolve();
            };
            request.onerror = () => reject(request.error);
        });
    }

    async getDailyPick(date: string): Promise<DailyPick | null> {
        const store = await this.getStore(DAILY_PICKS_STORE, 'readonly');
        return new Promise((resolve, reject) => {
            const request = store.get(date);
            request.onsuccess = () => {
                resolve(request.result || null);
            };
            request.onerror = () => reject(request.error);
        });
    }

    async getAllDailyPicks(): Promise<DailyPick[]> {
        const store = await this.getStore(DAILY_PICKS_STORE, 'readonly');
        return new Promise((resolve, reject) => {
            const request = store.getAll();
            request.onsuccess = () => {
                resolve((request.result as DailyPick[]).sort((a, b) => b.date.localeCompare(a.date)));
            };
            request.onerror = () => reject(request.error);
        });
    }
}

export const imageDB = new ImageDBService();