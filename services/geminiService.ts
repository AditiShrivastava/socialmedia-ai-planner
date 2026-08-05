import { GoogleGenAI, Type } from "@google/genai";
import type { ReelPlan } from "./reelService";
import { AnalysisResult, AnalyzedImage } from '../types';

// Declare LibRaw as it's loaded from a global script tag in index.html
declare const LibRaw: any;

// --- Primary API (Google Gemini) ---
let aiInstance: GoogleGenAI | null = null;

const getAI = () => {
  if (aiInstance) return aiInstance;
  
  const API_KEY = process.env.API_KEY || process.env.GEMINI_API_KEY;
  if (!API_KEY) {
    console.warn("Gemini API key is not set. Some features may not work.");
    // We don't throw here to allow the app to load even without a key
    return null;
  }
  
  try {
    aiInstance = new GoogleGenAI({ apiKey: API_KEY });
    return aiInstance;
  } catch (error) {
    console.error("Failed to initialize Gemini AI:", error);
    return null;
  }
};


// --- Fallback API (OpenRouter) ---
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const OPENROUTER_API_URL = "https://openrouter.ai/api/v1/chat/completions";
const OPENROUTER_FALLBACK_MODEL = "anthropic/claude-3-haiku";
const MAX_FALLBACK_PAYLOAD_SIZE = 25 * 1024 * 1024; // 25MB safety margin for fallback API payload size


const SUPPORTED_RAW_EXTENSIONS = ['.nef', '.cr2', '.arw'];
const SUPPORTED_HEIC_EXTENSIONS = ['.heic', '.heif'];

// --- RAW Image Conversion Logic ---

/**
 * A simple queue to process promises sequentially. This is crucial for
 * non-re-entrant WebAssembly libraries like libraw.
 */
class SerialPromiseQueue {
    private last: Promise<any> = Promise.resolve();

    add<T>(task: () => Promise<T>): Promise<T> {
        const newTask = this.last.catch(() => {}).then(task);
        this.last = newTask;
        return newTask;
    }
}
const rawConversionQueue = new SerialPromiseQueue();


// Use a singleton promise for LibRaw instantiation to avoid re-initialization.
let librawPromise: Promise<any> | null = null;
const getLibraw = () => {
    if (typeof LibRaw === 'undefined') {
        return Promise.reject(new Error("LibRaw library failed to load."));
    }
    if (!librawPromise) {
        librawPromise = LibRaw.create();
    }
    return librawPromise;
};

const convertRawToJpegFile = (rawFile: File): Promise<File> => {
    return rawConversionQueue.add(async () => {
        const libraw = await getLibraw();
        const buffer = await rawFile.arrayBuffer();
        let rawImage = null;
        try {
            rawImage = await libraw.decode(buffer);
            const rendered = await rawImage.render(); // This is an ImageData object

            const canvas = document.createElement('canvas');
            canvas.width = rendered.width;
            canvas.height = rendered.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error("Could not get canvas context");
            ctx.putImageData(rendered, 0, 0);

            return new Promise((resolve, reject) => {
                 canvas.toBlob(blob => {
                    if (!blob) {
                        reject(new Error("Canvas toBlob failed during conversion."));
                        return;
                    }
                    const newFileName = rawFile.name.replace(/\.[^/.]+$/, ".jpeg");
                    const jpegFile = new File([blob], newFileName, { type: 'image/jpeg' });
                    resolve(jpegFile);
                 }, 'image/jpeg', 0.92);
            });
        } finally {
            rawImage?.close(); // Important to release WASM memory
        }
    });
};

export const isHeicFile = (file: File): boolean => {
    const extension = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    return SUPPORTED_HEIC_EXTENSIONS.includes(extension) || /^image\/hei[cf]$/i.test(file.type);
};

// iPhone photos are HEIC/HEIF, which browsers other than Safari can't decode.
// Convert them to JPEG so previews render and the model can read them.
// Exported so uploads can normalize on ingest — that way the stored file is
// already web-safe and thumbnails work, not just the analysis call.
export const convertHeicToJpegFile = async (file: File): Promise<File> => {
    const { default: heic2any } = await import('heic2any');
    const converted = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.92 });
    const blob = Array.isArray(converted) ? converted[0] : converted;
    const jpegName = file.name.replace(/\.(heic|heif)$/i, '.jpg');
    return new File([blob as Blob], jpegName, { type: 'image/jpeg', lastModified: file.lastModified });
};

const ensureWebCompatibleImage = async (file: File): Promise<File> => {
    const extension = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
    if (SUPPORTED_RAW_EXTENSIONS.includes(extension)) {
        return convertRawToJpegFile(file);
    }
    if (isHeicFile(file)) {
        return convertHeicToJpegFile(file);
    }
    return file;
};


// --- Helper Functions ---

const MAX_DIMENSION = 1024; // Max width/height in pixels for analysis

const resizeImageFile = (file: File): Promise<File> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (event) => {
            if (!event.target?.result) {
                return reject(new Error("Failed to read file for resizing."));
            }
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let { width, height } = img;

                if (width > height) {
                    if (width > MAX_DIMENSION) {
                        height = Math.round(height * (MAX_DIMENSION / width));
                        width = MAX_DIMENSION;
                    }
                } else {
                    if (height > MAX_DIMENSION) {
                        width = Math.round(width * (MAX_DIMENSION / height));
                        height = MAX_DIMENSION;
                    }
                }

                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                    return reject(new Error('Could not get canvas context for resizing.'));
                }
                ctx.drawImage(img, 0, 0, width, height);

                canvas.toBlob((blob) => {
                    if (!blob) {
                        return reject(new Error('Canvas toBlob failed during resize.'));
                    }
                    const originalName = file.name.split('.').slice(0, -1).join('.') || file.name;
                    const newFileName = `${originalName}_resized.jpeg`;
                    const resizedFile = new File([blob], newFileName, { type: 'image/jpeg' });
                    resolve(resizedFile);
                }, 'image/jpeg', 0.9); // Use JPEG format with 90% quality for good compression
            };
            img.onerror = (err) => reject(new Error(`Image failed to load for resizing: ${err}`));
            img.src = event.target.result as string;
        };
        reader.onerror = (err) => reject(new Error(`File reader failed for resizing: ${err}`));
        reader.readAsDataURL(file);
    });
};


const fileToBase64 = async (file: File): Promise<{ mimeType: string, data: string }> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            if (typeof reader.result === 'string') {
                const [header, data] = reader.result.split(',');
                if (!data) {
                    reject(new Error("Failed to read file data."));
                    return;
                }
                const mimeType = header.split(';')[0].split(':')[1];
                resolve({ mimeType, data });
            } else {
                reject(new Error("Failed to read blob as base64 string."));
            }
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
};

const extractJson = (str: string): any | null => {
    const match = str.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (match) {
        try {
            return JSON.parse(match[0]);
        } catch (e) {
            console.error("Failed to parse extracted JSON.", e);
            return null;
        }
    }
    return null;
};


// --- Fallback Logic ---

const fallbackAnalyzeImages = async (
    imageParts: { inlineData: any, originalIndex: number }[],
    prompt: string,
    batchIndexToOriginalIndexMap: number[],
    referenceImagePart?: { inlineData: any }
): Promise<AnalyzedImage[]> => {
    if (!OPENROUTER_API_KEY) {
        console.warn("OpenRouter API key not set. Skipping fallback.");
        return [];
    }
    
    const content = [];
    content.push({ type: "text", text: prompt });
    
    if (referenceImagePart) {
        content.push({
             type: "image_url",
             image_url: {
                 url: `data:${referenceImagePart.inlineData.mimeType};base64,${referenceImagePart.inlineData.data}`
             }
        });
    }

    content.push(...imageParts.map(p => ({
        type: "image_url",
        image_url: {
            url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}`
        }
    })));

    const messages = [
        { role: "user", content: content }
    ];

    const response = await fetch(OPENROUTER_API_URL, {
        method: "POST",
        headers: {
            "Authorization": `Bearer ${OPENROUTER_API_KEY}`,
            "Content-Type": "application/json",
            "X-Title": "AI Image Selector"
        },
        body: JSON.stringify({
            model: OPENROUTER_FALLBACK_MODEL,
            messages: messages,
            max_tokens: 4096, // Increased tokens for potentially large batches
        })
    });

    if (!response.ok) {
        const errorText = await response.text();
        console.error(`OpenRouter fallback failed: ${response.status} ${errorText}`);
        return [];
    }

    const fallbackData = await response.json();

    if (!fallbackData || !fallbackData.choices || fallbackData.choices.length === 0 || !fallbackData.choices[0].message) {
        console.error("OpenRouter fallback failed: Invalid response structure from API.");
        return [];
    }
    
    const fallbackContent = fallbackData.choices[0].message.content;
    const result = extractJson(fallbackContent);

    if (!result) {
        console.error("OpenRouter fallback failed: Could not extract valid JSON from the response.");
        return [];
    }

    const analyzedImagesList = result.analyzedImages;
    if (!Array.isArray(analyzedImagesList)) {
        console.error("OpenRouter fallback failed: JSON response does not contain an 'analyzedImages' array.");
        return [];
    }

    const mappedImages = analyzedImagesList
        .map((image: any) => {
            if (image.index >= 0 && image.index < batchIndexToOriginalIndexMap.length) {
                return { ...image, index: batchIndexToOriginalIndexMap[image.index] };
            }
            console.warn(`Fallback returned an invalid image index: ${image.index}. Skipping.`);
            return null;
        })
        .filter((image): image is AnalyzedImage => image !== null);
    
    return mappedImages;
};

const fallbackGenerateText = async (prompt: string, imagePart?: { inlineData: { mimeType: string; data: string } }): Promise<string> => {
    if (!OPENROUTER_API_KEY) {
        console.warn("OpenRouter API key not set. Skipping fallback.");
        throw new Error("Fallback unavailable: OpenRouter API key is not configured.");
    }
    const content: any[] = [{ type: "text", text: prompt }];
    if (imagePart) {
        // Pre-flight check for payload size for single images.
        if (imagePart.inlineData.data.length > MAX_FALLBACK_PAYLOAD_SIZE) {
            throw new Error("The image is too large for our fallback captioning service. Please use a smaller image.");
        }
        content.push({
            type: "image_url",
            image_url: { url: `data:${imagePart.inlineData.mimeType};base64,${imagePart.inlineData.data}` }
        });
    }

    const response = await fetch(OPENROUTER_API_URL, {
        method: "POST",
        headers: { "Authorization": `Bearer ${OPENROUTER_API_KEY}`, "Content-Type": "application/json", "X-Title": "AI Image Selector" },
        body: JSON.stringify({
            model: OPENROUTER_FALLBACK_MODEL,
            messages: [{ role: "user", content }],
            max_tokens: 400,
        })
    });

    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`OpenRouter fallback failed: ${response.status} ${errorText}`);
    }

    const fallbackData = await response.json();

    if (!fallbackData || !fallbackData.choices || fallbackData.choices.length === 0 || !fallbackData.choices[0].message) {
        throw new Error("OpenRouter fallback failed: Invalid response structure from API.");
    }
    
    return fallbackData.choices[0].message.content.trim();
};

const fallbackGenerateSongs = async (prompt: string): Promise<string[]> => {
    if (!OPENROUTER_API_KEY) {
        console.warn("OpenRouter API key not set. Skipping fallback.");
        throw new Error("Fallback unavailable: OpenRouter API key is not configured.");
    }
    const response = await fetch(OPENROUTER_API_URL, {
        method: "POST",
        headers: { "Authorization": `Bearer ${OPENROUTER_API_KEY}`, "Content-Type": "application/json", "X-Title": "AI Image Selector" },
        body: JSON.stringify({
            model: OPENROUTER_FALLBACK_MODEL,
            messages: [{ role: "user", content: prompt }],
            max_tokens: 500,
        })
    });
    
    if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`OpenRouter fallback failed: ${response.status} ${errorText}`);
    }

    const fallbackData = await response.json();

    if (!fallbackData || !fallbackData.choices || fallbackData.choices.length === 0 || !fallbackData.choices[0].message) {
        throw new Error("OpenRouter fallback failed: Invalid response structure from API.");
    }
    
    const content = fallbackData.choices[0].message.content;
    const result = extractJson(content);
    
    if (!result || !Array.isArray(result)) {
        throw new Error("OpenRouter fallback failed: Could not extract a valid JSON array from the response.");
    }

    return result as string[];
};

// --- Core API Functions ---
export const fetchFromGoogleDrive = async (
    driveUrl: string,
    apiKey: string,
    onProgress: (progress: { message: string, value?: number, total?: number }) => void
): Promise<File[]> => {
    const folderIdMatch = driveUrl.match(/folders\/([a-zA-Z0-9_-]+)/);
    if (!folderIdMatch || !folderIdMatch[1]) {
        throw new Error("Invalid Google Drive folder URL. Please provide a valid public folder link.");
    }
    const folderId = folderIdMatch[1];

    onProgress({ message: 'Listing files in folder...' });

    // 1. List files in the folder
    const listUrl = new URL('https://www.googleapis.com/drive/v3/files');
    listUrl.searchParams.append('key', apiKey);
    listUrl.searchParams.append('q', `'${folderId}' in parents and mimeType contains 'image/'`);
    listUrl.searchParams.append('fields', 'files(id, name, mimeType)');
    listUrl.searchParams.append('pageSize', '1000'); // Max page size

    const listResponse = await fetch(listUrl.toString());

    if (!listResponse.ok) {
        const errorData = await listResponse.json();
        const errorMessage = errorData?.error?.message || `HTTP error ${listResponse.status}`;
        throw new Error(`Google Drive API error: ${errorMessage}. Please check your API key and folder sharing settings.`);
    }

    const listData = await listResponse.json();
    const filesToList = listData.files || [];

    if (filesToList.length === 0) {
        onProgress({ message: 'No image files found in the folder.' });
        return [];
    }

    onProgress({ message: `Found ${filesToList.length} images. Starting download...`, value: 0, total: filesToList.length });

    // 2. Download each file
    const filePromises = filesToList.map(async (fileMeta: { id: string; name: string; mimeType: string; }, index: number) => {
        try {
            const downloadUrl = `https://www.googleapis.com/drive/v3/files/${fileMeta.id}?alt=media&key=${apiKey}`;
            const downloadResponse = await fetch(downloadUrl);

            if (!downloadResponse.ok) {
                console.warn(`Failed to download ${fileMeta.name}. Status: ${downloadResponse.status}`);
                return null;
            }

            const blob = await downloadResponse.blob();
            onProgress({ message: `Downloading images...`, value: index + 1, total: filesToList.length });
            return new File([blob], fileMeta.name, { type: fileMeta.mimeType });
        } catch (e) {
            console.warn(`Error downloading ${fileMeta.name}:`, e);
            return null;
        }
    });

    const downloadedFiles = await Promise.all(filePromises);
    const validFiles = downloadedFiles.filter((f): f is File => f !== null);

    if (validFiles.length === 0 && filesToList.length > 0) {
        throw new Error("Sharing Setting Error: We found the folder but couldn't download the photos. To fix this: 1. Open the folder in Google Drive. 2. Select ALL photos (Ctrl+A). 3. Right-click -> Share. 4. Change 'General access' to 'Anyone with the link'.");
    }

    return validFiles;
};


export const analyzeImages = async (
  filesWithOriginalIndices: { file: File; originalIndex: number }[],
  prompt: string,
  onProgress: (progress: { message: string }) => void = () => {},
  referenceImage?: File
): Promise<AnalyzedImage[]> => {
  const ai = getAI();
  if (!ai) throw new Error("Gemini API Key is not configured.");
  
  onProgress({ message: `Preparing ${filesWithOriginalIndices.length} images...` });

  // Process reference image if exists
  let referenceImagePart = null;
  if (referenceImage) {
      try {
        const webReadyRef = await ensureWebCompatibleImage(referenceImage);
        const resizedRef = await resizeImageFile(webReadyRef);
        const { mimeType, data } = await fileToBase64(resizedRef);
        referenceImagePart = { inlineData: { mimeType, data } };
      } catch (err) {
          console.warn("Failed to process reference image", err);
          // If reference image fails, we proceed without it but log warning
      }
  }

  const fileProcessingPromises = filesWithOriginalIndices.map(async ({ file, originalIndex }) => {
    try {
        const webCompatibleFile = await ensureWebCompatibleImage(file);
        const resizedFile = await resizeImageFile(webCompatibleFile);
        const { mimeType, data } = await fileToBase64(resizedFile);
        return { inlineData: { mimeType, data }, originalIndex };
    } catch (error) {
        console.warn(`Skipping image at index ${originalIndex} (${file.name}) due to processing error:`, error);
        return null;
    }
  });

  const settledParts = await Promise.all(fileProcessingPromises);
  const successfulImageParts = settledParts.filter(p => p !== null) as { inlineData: any, originalIndex: number }[];
  
  if (successfulImageParts.length === 0) {
      console.log("No images were successfully processed in this batch.");
      return [];
  }

  const batchIndexToOriginalIndexMap = successfulImageParts.map(p => p.originalIndex);
  
  let fullPrompt = `You are an expert and meticulous photo analyst. Your task is to analyze ALL the images provided based on the specific criteria: "${prompt}".`;
  
  const contentParts: any[] = [];

  if (referenceImagePart) {
      fullPrompt += `\n\nIMPORTANT: The first image provided is a REFERENCE IMAGE of the main subject (person or object). You must prioritize images where this specific subject is present, clearly visible, and the focus of the shot. Do not rank or analyze the reference image itself. The indices refer to the candidate images following the reference image. The first candidate image (immediately after the reference) is index 0.`;
      contentParts.push({ text: fullPrompt });
      contentParts.push(referenceImagePart);
  } else {
      contentParts.push({ text: fullPrompt });
  }

  fullPrompt += `\nFor each candidate image, you must provide:
1. The 0-based index of the image from the set of candidate images I provided (excluding the reference image if present).
2. A concise, one-sentence reason for your ranking. This reason MUST be strictly based on VISIBLE elements and qualities within the image itself. DO NOT invent or hallucinate details that are not present.
3. A score from 1-100 reflecting how well the image fits the criteria.
Your entire response MUST be a valid JSON object with the following structure: { "analyzedImages": [{ "index": number, "reason": string, "score": number }] }. Ensure the array contains an entry for every single candidate image provided.`;

  // Update text part if it was already added (simplification: just reconstruct text part)
  contentParts[0] = { text: fullPrompt };

  // Add candidate images
  contentParts.push(...successfulImageParts.map(p => ({ inlineData: p.inlineData })));

  try {
    onProgress({ message: `Analyzing ${successfulImageParts.length} images with AI...` });
      const response = await ai.models.generateContent({
          model: "gemini-3-flash-preview",
          contents: { parts: contentParts },
          config: {
              responseMimeType: "application/json",
              responseSchema: {
                  type: Type.OBJECT, properties: { analyzedImages: { type: Type.ARRAY, items: {
                      type: Type.OBJECT, properties: {
                          index: { type: Type.INTEGER }, reason: { type: Type.STRING }, score: { type: Type.INTEGER }
                      }, required: ["index", "reason", "score"]
                  }}}, required: ["analyzedImages"]
              },
          },
      });

      const result = JSON.parse(response.text) as { analyzedImages: Omit<AnalyzedImage, "originalUrl">[] };
      const mappedImages = result.analyzedImages
          .map(image => {
              if (image.index >= 0 && image.index < batchIndexToOriginalIndexMap.length) {
                  return { ...image, index: batchIndexToOriginalIndexMap[image.index] };
              }
              return null;
          })
          .filter((image): image is AnalyzedImage => image !== null);
      
      return mappedImages;
  } catch (error) {
      console.warn(`Gemini API failed for batch. Attempting OpenRouter fallback.`, error);
      // Fallback doesn't support complex parts mixing as cleanly in this implementation, so we pass ref separately
      const fallbackResult = await fallbackAnalyzeImages(
          successfulImageParts, 
          fullPrompt, 
          batchIndexToOriginalIndexMap, 
          referenceImagePart ? referenceImagePart : undefined
      );
      return fallbackResult;
  }
};

export const generateCaptionForImage = async (imageFile: File, reason: string, captionPrompt: string, profile?: ContentProfile | null): Promise<string> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    const processedFile = await ensureWebCompatibleImage(imageFile);
    const resizedFile = await resizeImageFile(processedFile);
    const { mimeType, data } = await fileToBase64(resizedFile);
    const imagePart = { inlineData: { mimeType, data } };

    const fullPrompt = `You are a creative social media expert. Write a caption in the FIRST PERSON (I, me, we) as if you are the user posting this to your own Instagram account. Keep the tone casual, trendy, and authentic. Based on the image and its analysis ("${reason}"), follow this style: "${captionPrompt}".
${describeProfile(profile)}
Respond with ONLY the caption text.`;
    const textPart = { text: fullPrompt };

    try {
        const response = await ai.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: { parts: [textPart, imagePart] },
        });
        return response.text.trim();
    } catch (error) {
        console.warn("Gemini API failed for image caption. Attempting fallback.", error);
        return fallbackGenerateText(fullPrompt, imagePart);
    }
};

export const generatePostCaption = async (topImagesData: { reason: string; score: number }[], selectionPrompt: string, captionPrompt: string, imageFiles: File[], profile?: ContentProfile | null): Promise<string> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    const analysisSummary = topImagesData.map((img, i) => `Image ${i+1} (Score: ${img.score}): ${img.reason}`).join('\n');
    
    const imageParts = await Promise.all(imageFiles.map(async (file) => {
        const webCompatibleFile = await ensureWebCompatibleImage(file);
        const resizedFile = await resizeImageFile(webCompatibleFile);
        const { mimeType, data } = await fileToBase64(resizedFile);
        return { inlineData: { mimeType, data } };
    }));

    const fullPrompt = `You are a master social media copywriter. Write a single, high-quality caption for a social media post based on these top-selected images.
    
    CRITICAL: Write in the FIRST PERSON (I, me, we) as if you are the user posting this to your own Instagram account. Keep the tone casual, trendy, and authentic.
    
    CRITICAL: Your caption MUST be based on the VISUAL CONTENT of the provided images. Do not use generic placeholders or hallucinate subjects that are not present.
    
    Image Analysis Summary:
    ${analysisSummary}
    
    The user's original goal for selecting these photos was: "${selectionPrompt}"
    The desired caption style is: "${captionPrompt}"
    ${describeProfile(profile)}
    
    The caption should be cohesive, engaging, and perfectly represent the set of images provided. Respond with ONLY the caption text.`;
    
    const textPart = { text: fullPrompt };

    try {
        const response = await ai.models.generateContent({ 
            model: "gemini-3-flash-preview", 
            contents: { parts: [textPart, ...imageParts] } 
        });
        return response.text.trim();
    } catch (error) {
        console.warn("Gemini API failed for post caption. Attempting fallback.", error);
        return fallbackGenerateText(fullPrompt);
    }
};

export const generateSongSuggestions = async (topImagesData: { reason: string; score: number }[], selectionPrompt: string, imageFiles: File[], profile?: ContentProfile | null): Promise<string[]> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    const analysisSummary = topImagesData.map((img, i) => `Image ${i+1} (Score: ${img.score}): ${img.reason}`).join('\n');
    
    const imageParts = await Promise.all(imageFiles.map(async (file) => {
        const webCompatibleFile = await ensureWebCompatibleImage(file);
        const resizedFile = await resizeImageFile(webCompatibleFile);
        const { mimeType, data } = await fileToBase64(resizedFile);
        return { inlineData: { mimeType, data } };
    }));

    const fullPrompt = `You are a trendy social media manager with expertise in global music trends. Suggest 3-5 trending songs that PURELY match the visual vibe and content of the provided images. 
    
    CRITICAL: The song selection must be based on the MOOD, SETTING, and SUBJECTS visible in the photos. 
    
    Image Analysis Summary:
    ${analysisSummary}
    
    The user's original goal was: "${selectionPrompt}"
    ${describeProfile(profile)}

    Suggest a mix of popular English songs and Indian Bollywood songs that perfectly complement these specific photos. For each song, format it as "Song Title by Artist". Respond with ONLY a JSON array of strings.`;
    
    const textPart = { text: fullPrompt };

    try {
        const response = await ai.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: { parts: [textPart, ...imageParts] },
            config: {
                responseMimeType: "application/json",
                responseSchema: { type: Type.ARRAY, items: { type: Type.STRING } }
            }
        });
        return JSON.parse(response.text);
    } catch (error) {
        console.warn("Gemini API failed for song suggestions. Attempting fallback.", error);
        return fallbackGenerateSongs(fullPrompt);
    }
};

export const generateCaptionForVideo = async (videoFile: File, captionPrompt: string): Promise<string> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    const { mimeType, data } = await fileToBase64(videoFile);
    const videoPart = { inlineData: { mimeType, data } };

    const fullPrompt = `You are a creative social media expert. Write a caption in the FIRST PERSON (I, me, we) as if you are the user posting this to your own Instagram account. Keep the tone casual, trendy, and authentic. Based on the video content, follow this style: "${captionPrompt}". Respond with ONLY the caption text.`;
    const textPart = { text: fullPrompt };

    try {
        const response = await ai.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: { parts: [textPart, videoPart] },
        });
        return response.text.trim();
    } catch (error) {
        console.warn("Gemini API failed for video caption. Attempting fallback.", error);
        // The existing fallback `fallbackGenerateText` only supports images.
        // It's safer to throw an error than to send a request that will fail.
        throw new Error("The AI service failed to generate a caption for the video, and the fallback service does not support video analysis.");
    }
};

export const generateDailyPick = async (imageFiles: File[], indices: number[]): Promise<any> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    const imageParts = await Promise.all(imageFiles.map(async (file) => {
        const webCompatibleFile = await ensureWebCompatibleImage(file);
        const resizedFile = await resizeImageFile(webCompatibleFile);
        const { mimeType, data } = await fileToBase64(resizedFile);
        return { inlineData: { mimeType, data } };
    }));

    const fullPrompt = `You are a social media curator. From the provided images, select the OVERALL BEST image to be the "Picture of the Day".
    
    For that one image, provide:
    1. The 0-based index of the image from the provided set.
    2. A technical reason for selection (composition, lighting, etc.).
    3. A casual, first-person Instagram caption.
    4. A list of 3 trending song suggestions (mix of Global and Indian).
    5. A score from 1-100.

    Respond with ONLY a JSON object:
    {
        "index": number,
        "reason": string,
        "caption": string,
        "music": string[],
        "score": number
    }`;

    try {
        const response = await ai.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: { parts: [{ text: fullPrompt }, ...imageParts] },
            config: {
                responseMimeType: "application/json",
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        index: { type: Type.INTEGER },
                        reason: { type: Type.STRING },
                        caption: { type: Type.STRING },
                        music: { type: Type.ARRAY, items: { type: Type.STRING } },
                        score: { type: Type.INTEGER }
                    },
                    required: ["index", "reason", "caption", "music", "score"]
                }
            }
        });
        const result = JSON.parse(response.text);
        // Clamp the model's index into a valid range so actualImageIndex is never undefined.
        const rawIndex = Number(result.index);
        const safeIndex = Number.isFinite(rawIndex)
            ? Math.max(0, Math.min(indices.length - 1, Math.trunc(rawIndex)))
            : 0;
        return { ...result, index: safeIndex, actualImageIndex: indices[safeIndex] };
    } catch (error) {
        console.error("Daily pick generation failed:", error);
        throw error;
    }
};

/**
 * What the photos are actually of. Derived once from the selected shots, then
 * fed into every downstream generator so captions, hashtags, music and the reel
 * all speak about the same subject instead of generic filler.
 */
export interface ContentProfile {
    /** e.g. "Indian wedding — mehendi ceremony", "coastal hike at sunset". */
    occasion: string;
    /** Where it takes place. */
    setting: string;
    /** Emotional register, e.g. "joyful and chaotic", "calm and expansive". */
    mood: string;
    /** Who or what is in frame, e.g. "bride with her sisters", "granite peaks". */
    subjects: string;
    /** Dominant colours, useful for the reel's look. */
    palette: string;
    /** A caption-style instruction tailored to this content. */
    captionStyle: string;
    /** The kind of music that fits, e.g. "upbeat Bollywood dhol". */
    musicVibe: string;
    /** Ready-to-use hashtags specific to this content. */
    hashtags: string[];
}

/** Renders a profile as a prompt block, so every generator describes it the same way. */
export const describeProfile = (profile?: ContentProfile | null): string => {
    if (!profile) return '';
    return `
CONTENT CONTEXT — these photos are of:
- Occasion: ${profile.occasion}
- Setting: ${profile.setting}
- Subjects: ${profile.subjects}
- Mood: ${profile.mood}
- Colours: ${profile.palette}
- Music that fits: ${profile.musicVibe}
Everything you write MUST be specific to this. Do not produce generic captions that
would fit any photo set.`;
};

/**
 * Looks at the selected photos and works out what they actually depict.
 *
 * This runs once per result set; its output is what makes captions, songs and the
 * reel content-aware (a wedding set gets wedding language, a nature set gets
 * nature language) instead of relying on a hardcoded default prompt.
 */
export const analyzeContentTheme = async (imageFiles: File[]): Promise<ContentProfile> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    // A handful of shots is plenty to establish the theme, and keeps this fast.
    const sample = imageFiles.slice(0, 6);
    const imageParts = await Promise.all(sample.map(async (file) => {
        const webCompatibleFile = await ensureWebCompatibleImage(file);
        const resizedFile = await resizeImageFile(webCompatibleFile);
        const { mimeType, data } = await fileToBase64(resizedFile);
        return { inlineData: { mimeType, data } };
    }));

    const fullPrompt = `Look carefully at these photos and identify what they actually show.

Be concrete and specific. If it is a wedding, say which ceremony and which culture if you
can tell. If it is nature, name the landscape and time of day. If it is food, travel, a
birthday, a pet, or a night out, say so plainly.

Return JSON with:
- occasion: the specific event or subject
- setting: where it happens
- mood: the emotional register
- subjects: who or what is in frame
- palette: the dominant colours
- captionStyle: a one-sentence instruction for writing Instagram captions that suit THESE
  photos, written in the first person, casual and authentic
- musicVibe: the kind of music that would score these photos
- hashtags: 5 specific hashtags (no leading #, no generic tags like "photo" or "instagood")`;

    const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: { parts: [{ text: fullPrompt }, ...imageParts] },
        config: {
            responseMimeType: "application/json",
            responseSchema: {
                type: Type.OBJECT,
                properties: {
                    occasion: { type: Type.STRING },
                    setting: { type: Type.STRING },
                    mood: { type: Type.STRING },
                    subjects: { type: Type.STRING },
                    palette: { type: Type.STRING },
                    captionStyle: { type: Type.STRING },
                    musicVibe: { type: Type.STRING },
                    hashtags: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ["occasion", "setting", "mood", "subjects", "palette", "captionStyle", "musicVibe", "hashtags"],
            },
        },
    });

    return JSON.parse(response.text) as ContentProfile;
};

/** One asset offered to the planner. */
export interface ReelAsset {
    /** Index into the file array the renderer will receive. */
    index: number;
    kind: 'photo' | 'video';
    name: string;
    /** The selection reason from analysis, when the asset is a ranked photo. */
    note?: string;
}

/**
 * Turns a natural-language brief into a declarative reel plan (an edit decision
 * list) that `createReel` executes deterministically.
 *
 * This split — model decides the edit, renderer draws it — is the standard
 * approach in prompt-driven video tools: the model never touches pixels, so a
 * bad response degrades to a different edit rather than a broken video.
 */
export const generateReelPlan = async (
    userPrompt: string,
    assets: ReelAsset[],
    profile?: ContentProfile | null,
): Promise<ReelPlan> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    const assetList = assets
        .map(a => `- source ${a.index}: ${a.kind}${a.note ? ` — ${a.note}` : ''} (${a.name})`)
        .join('\n');

    const fullPrompt = `You are editing a vertical Instagram reel. Produce an edit plan.

THE BRIEF FROM THE USER:
"${userPrompt || 'A polished highlight reel of these moments.'}"
${describeProfile(profile)}

AVAILABLE SOURCES:
${assetList}

Rules:
- Use the sources that best serve the brief. You may reorder them, and you may leave
  weak ones out. Every "source" value must be one of the indices listed above.
- Open with the strongest shot and build to a satisfying close.
- duration: photos 1.2-3.5 seconds, videos 1.5-5 seconds. Match the pacing to the
  brief — an energetic brief means shorter holds, a romantic or calm one means longer.
- transition: one of fade, slideUp, slideDown, slideLeft, slideRight, grow. Vary them,
  and pick ones that suit the mood (slides feel punchy, fade and grow feel soft).
- motion: "in" (slow push in), "out" (slow pull back), or "none". Alternate so the reel
  does not feel uniform. Videos should use "none".
- title: OPTIONAL. Only include short on-screen text (max 4 words) if the brief asks for
  text, or if a title genuinely adds something. Most clips should have no title.
  Titles must reference the real content of the photos, never generic filler.

Respond with ONLY the JSON plan.`;

    const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: { parts: [{ text: fullPrompt }] },
        config: {
            responseMimeType: "application/json",
            responseSchema: {
                type: Type.OBJECT,
                properties: {
                    mood: { type: Type.STRING },
                    clips: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                source: { type: Type.INTEGER },
                                duration: { type: Type.NUMBER },
                                transition: { type: Type.STRING },
                                motion: { type: Type.STRING },
                                title: { type: Type.STRING },
                            },
                            required: ["source", "duration", "transition", "motion"],
                        },
                    },
                },
                required: ["mood", "clips"],
            },
        },
    });

    return JSON.parse(response.text) as ReelPlan;
};

/**
 * A single beat of a scroll-driven photo story. `imageIndex` points into the
 * array of photos handed to `generateStory`, in the order the story should read.
 */
export interface StoryScene {
    imageIndex: number;
    /** Short beat title (2-5 words). */
    heading: string;
    /** One or two sentences of narration for this photo. */
    narration: string;
}

export interface GeneratedStory {
    title: string;
    subtitle: string;
    scenes: StoryScene[];
    /** A short closing line to end the story on. */
    closing: string;
}

/**
 * Writes a cohesive, content-aware scroll story from a set of photos.
 *
 * Fully self-contained: it looks at the actual images (and any caption hints
 * already generated) so the narrative matches what the photos show — a wedding
 * set reads as a wedding story, a hike reads as a hike — rather than generic
 * filler. Powers the standalone Story tab and touches no other feature.
 */
export const generateStory = async (
    imageFiles: File[],
    captionHints?: string[],
): Promise<GeneratedStory> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    const sample = imageFiles.slice(0, 8);
    const imageParts = await Promise.all(sample.map(async (file) => {
        const webCompatibleFile = await ensureWebCompatibleImage(file);
        const resizedFile = await resizeImageFile(webCompatibleFile);
        const { mimeType, data } = await fileToBase64(resizedFile);
        return { inlineData: { mimeType, data } };
    }));

    const hintBlock = captionHints && captionHints.length > 0
        ? `\nExisting caption notes you may draw on:\n${captionHints.slice(0, sample.length).map((c, i) => `Photo ${i}: ${c}`).join('\n')}`
        : '';

    const fullPrompt = `You are a warm, first-person storyteller. Look at these ${sample.length} photos IN ORDER and write a short scroll-story that ties them into one narrative.

Work out what the photos actually show and tell THAT story — a wedding, a trip, a birthday, a quiet day in nature — never generic filler. Write in the first person (I, we), warm and authentic, the way someone captions their own memories.
${hintBlock}

Return JSON:
- title: an evocative 2-5 word title for the whole story
- subtitle: one short line that sets the scene
- closing: one short line to end on
- scenes: an array, ONE object per photo, in the order given:
    - imageIndex: the 0-based position of the photo (0 for the first photo, etc.)
    - heading: a 2-5 word beat title specific to that photo
    - narration: one or two sentences of story for that photo, flowing from the previous beat

The scenes must reference what is really visible in each photo and read as a continuous story from first to last.`;

    const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: { parts: [{ text: fullPrompt }, ...imageParts] },
        config: {
            responseMimeType: "application/json",
            responseSchema: {
                type: Type.OBJECT,
                properties: {
                    title: { type: Type.STRING },
                    subtitle: { type: Type.STRING },
                    closing: { type: Type.STRING },
                    scenes: {
                        type: Type.ARRAY,
                        items: {
                            type: Type.OBJECT,
                            properties: {
                                imageIndex: { type: Type.INTEGER },
                                heading: { type: Type.STRING },
                                narration: { type: Type.STRING },
                            },
                            required: ["imageIndex", "heading", "narration"],
                        },
                    },
                },
                required: ["title", "subtitle", "closing", "scenes"],
            },
        },
    });

    return JSON.parse(response.text) as GeneratedStory;
};

/**
 * Per-photo plan for a seamless carousel: how many 4:5 slides this photo should
 * span, and where its subject sits horizontally so cropping never cuts people.
 */
export interface CarouselSplitPlan {
    /** Index into the files array passed to `planSeamlessCarousel`. */
    index: number;
    /** Slides this photo spans (1 = keep whole; 2-3 = split into a reveal). */
    slides: number;
    /** Normalized horizontal centre of the main subject, 0 (left) – 1 (right). */
    focusX: number;
}

/**
 * Looks at each photo and decides how to split it for a seamless carousel.
 *
 * Wide/scenic group shots split into 2-3 slides that reveal the whole photo as
 * the viewer swipes; a single tall subject stays as one slide. `focusX` keeps the
 * subject centred so the crop to 4:5 never cuts people. Never stretches anything —
 * that is the renderer's job, using this plan.
 */
export const planSeamlessCarousel = async (imageFiles: File[]): Promise<CarouselSplitPlan[]> => {
    const ai = getAI();
    if (!ai) throw new Error("Gemini API Key is not configured.");

    const imageParts = await Promise.all(imageFiles.map(async (file) => {
        const webCompatibleFile = await ensureWebCompatibleImage(file);
        const resizedFile = await resizeImageFile(webCompatibleFile);
        const { mimeType, data } = await fileToBase64(resizedFile);
        return { inlineData: { mimeType, data } };
    }));

    const fullPrompt = `You are laying out a "seamless carousel" for Instagram, where a photo can be split across
several 4:5 slides so that swiping right reveals the complete photo.

For EACH photo, in the order given, decide:
- slides: how many 4:5 (portrait) slides this photo should be split into.
    - Use 2 or 3 for WIDE photos (landscape, big group shots, scenes) where splitting reveals more of the picture.
    - Use 1 for photos that are already tall/portrait or centred on a single subject — splitting those would look bad.
    - Never more than 3.
- focusX: where the main subject sits horizontally, from 0.0 (far left) to 1.0 (far right), 0.5 if centred.
    This is used to crop to 4:5 without cutting people off.

Return ONLY a JSON array with one object per photo: { index, slides, focusX }, index being the 0-based position.`;

    const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: { parts: [{ text: fullPrompt }, ...imageParts] },
        config: {
            responseMimeType: "application/json",
            responseSchema: {
                type: Type.ARRAY,
                items: {
                    type: Type.OBJECT,
                    properties: {
                        index: { type: Type.INTEGER },
                        slides: { type: Type.INTEGER },
                        focusX: { type: Type.NUMBER },
                    },
                    required: ["index", "slides", "focusX"],
                },
            },
        },
    });

    return JSON.parse(response.text) as CarouselSplitPlan[];
};
