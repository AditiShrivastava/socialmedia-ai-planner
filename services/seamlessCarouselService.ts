/**
 * Seamless (continuous / panorama) carousel generator.
 *
 * Each photo is split into the number of 4:5 slides that suits it (decided by AI,
 * with an aspect-ratio fallback): wide/scenic shots span 2–3 slides that reveal
 * the whole picture as you swipe; tall/single-subject photos stay as one slide.
 *
 * Photos are NEVER stretched. Each is scaled uniformly to COVER its 4:5 slide
 * region (true proportions), cropped horizontally around the AI's subject focus
 * so people are never cut, then sliced at exact 1080px boundaries — so the slices
 * of one photo reassemble into that photo perfectly when swiped.
 */

export const SLIDE_W = 1080;
export type Ratio = '4:5' | '1:1';
export const MAX_TOTAL_SLIDES = 10; // Instagram carousel limit

export const slideHeight = (ratio: Ratio) => (ratio === '1:1' ? 1080 : 1350);

/** Per-photo split decision (from AI or the aspect fallback). */
export interface SplitPlan {
  slides: number;   // 1–3
  focusX: number;   // 0–1 horizontal subject centre
}

export interface SeamlessSlide {
  index: number;
  /** Which source photo this slide belongs to (for grouping in the UI). */
  photo: number;
  dataUrl: string;
  blob: Blob;
}

export interface SeamlessResult {
  slides: SeamlessSlide[];
  panoramaUrl: string;
  width: number;
  height: number;
  slideCount: number;
  /** Slide boundaries (in panorama px) that fall between two different photos. */
  photoCuts: number[];
}

export interface SeamlessProgress {
  message: string;
  value?: number;
}

type Bitmap = ImageBitmap | HTMLImageElement;
const bw = (b: Bitmap) => ('width' in b ? b.width : 0);
const bh = (b: Bitmap) => ('height' in b ? b.height : 0);

const decode = async (file: File): Promise<Bitmap> => {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Could not decode ${file.name}`));
      img.src = url;
    });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
};

const clampSlides = (n: number) => Math.max(1, Math.min(3, Math.round(n || 1)));

/** Aspect-only fallback when AI planning is unavailable. */
export const aspectSplit = (iw: number, ih: number, ratio: Ratio): number => {
  const H = slideHeight(ratio);
  const widthAtH = ih ? H * (iw / ih) : SLIDE_W;
  return clampSlides(widthAtH / SLIDE_W);
};

const toBlob = (c: HTMLCanvasElement): Promise<Blob> =>
  new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('Slice render failed'))), 'image/jpeg', 0.95));

/**
 * Renders one photo across K slides: cover-fit (no stretch) into a K×1080 × H
 * canvas, cropped horizontally around focusX, returned as K slice canvases.
 */
const renderPhotoSlides = (img: Bitmap, K: number, focusX: number, H: number): HTMLCanvasElement[] => {
  const iw = bw(img), ih = bh(img);
  const targetW = K * SLIDE_W;
  const scale = Math.max(targetW / iw, H / ih); // cover — fills fully, never stretched
  const drawW = iw * scale;
  const drawH = ih * scale;

  // Position so the subject (focusX) sits near the centre; clamp to keep the frame covered.
  let dx = targetW / 2 - Math.min(1, Math.max(0, focusX)) * drawW;
  dx = Math.min(0, Math.max(targetW - drawW, dx));
  const dy = (H - drawH) / 2;

  const wide = document.createElement('canvas');
  wide.width = targetW;
  wide.height = H;
  const wctx = wide.getContext('2d')!;
  wctx.imageSmoothingEnabled = true;
  wctx.imageSmoothingQuality = 'high';
  try { wctx.drawImage(img as CanvasImageSource, dx, dy, drawW, drawH); } catch { /* skip */ }

  const out: HTMLCanvasElement[] = [];
  for (let k = 0; k < K; k++) {
    const c = document.createElement('canvas');
    c.width = SLIDE_W;
    c.height = H;
    c.getContext('2d')!.drawImage(wide, -k * SLIDE_W, 0);
    out.push(c);
  }
  return out;
};

/**
 * Builds the carousel. `plans[i]` (optional) is the AI split for photo i; missing
 * entries fall back to the aspect ratio. Total slides are capped at 10, keeping
 * each photo's slides together so its reveal is never truncated.
 */
export const buildSeamlessCarousel = async (
  files: File[],
  opts: { ratio: Ratio; plans?: (SplitPlan | undefined)[] },
  onProgress: (p: SeamlessProgress) => void = () => {},
): Promise<SeamlessResult> => {
  if (files.length === 0) throw new Error('Add at least one photo.');
  const H = slideHeight(opts.ratio);

  const slides: SeamlessSlide[] = [];
  const photoCuts: number[] = [];
  const panoParts: HTMLCanvasElement[] = [];
  let total = 0;

  for (let i = 0; i < files.length; i++) {
    onProgress({ message: `Rendering photo ${i + 1} of ${files.length}`, value: (i / files.length) });
    const img = await decode(files[i]);
    const plan = opts.plans?.[i];
    const K = clampSlides(plan?.slides ?? aspectSplit(bw(img), bh(img), opts.ratio));
    const focusX = plan?.focusX ?? 0.5;

    if (total + K > MAX_TOTAL_SLIDES) {
      if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) img.close();
      break; // keep whole photos together; stop before overflowing the 10-slide limit
    }
    if (i > 0 && slides.length > 0) photoCuts.push(total * SLIDE_W);

    const parts = renderPhotoSlides(img, K, focusX, H);
    for (const canvas of parts) {
      slides.push({ index: total, photo: i, blob: await toBlob(canvas), dataUrl: canvas.toDataURL('image/jpeg', 0.9) });
      panoParts.push(canvas);
      total += 1;
    }
    if (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap) img.close();
  }

  if (slides.length === 0) throw new Error('Could not render any slides.');

  // Panorama preview = all slices side by side.
  const pano = document.createElement('canvas');
  pano.width = total * SLIDE_W;
  pano.height = H;
  const pctx = pano.getContext('2d')!;
  panoParts.forEach((c, k) => pctx.drawImage(c, k * SLIDE_W, 0));

  return {
    slides,
    panoramaUrl: pano.toDataURL('image/jpeg', 0.85),
    width: total * SLIDE_W,
    height: H,
    slideCount: total,
    photoCuts,
  };
};

/** Zips the slides (sequentially named so Instagram upload order is correct). */
export const downloadSlidesZip = async (slides: SeamlessSlide[], name = 'seamless-carousel') => {
  const JSZip = (await import('jszip')).default;
  const zip = new JSZip();
  slides.forEach(s => zip.file(`slide_${String(s.index + 1).padStart(2, '0')}.jpg`, s.blob));
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};
