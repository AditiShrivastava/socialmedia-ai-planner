/**
 * Builds a vertical 1080x1920 reel from a mix of photos and video clips,
 * entirely in the browser.
 *
 * Uses Canvas + MediaRecorder rather than ffmpeg.wasm: no multi-megabyte wasm
 * download and no cross-origin-isolation (COOP/COEP) requirements, which would
 * otherwise break the CDN scripts this app loads.
 *
 * Rendering happens in real time (MediaRecorder captures a live canvas stream),
 * so producing the reel takes about as long as the reel itself.
 *
 * Nothing is ever cropped: every photo and every video frame is drawn at or
 * below its "contain" scale, so the whole shot always sits inside the frame and
 * the subject stays centred. The space a vertical frame leaves over is filled
 * with a blurred copy of the same media rather than black bars.
 */

export const REEL_WIDTH = 1080;
export const REEL_HEIGHT = 1920;

/** Seconds a photo holds the frame, including its outgoing transition. */
const IMAGE_SECONDS = 2.4;
/** Video clips play up to this long before cutting to the next item. */
const VIDEO_MAX_SECONDS = 5;
/** Very short clips still get a minimum hold so the cut doesn't feel clipped. */
const VIDEO_MIN_SECONDS = 1.5;
/** Transition duration between consecutive items, in seconds. */
const TRANSITION_SECONDS = 0.55;
/** Cap the clip length so a large batch doesn't produce an unusable reel. */
const MAX_CLIPS = 12;
/**
 * Ken Burns range, as a fraction of the item's full-fit scale. The moving end is
 * 0.94 and the resting end is exactly 1 — the whole shot. Going above 1 would
 * start cropping, so `drawMedia` hard-caps it.
 */
const ZOOM_FROM = 0.94;

export interface ReelProgress {
  message: string;
  /** 0–1 overall completion, when known. */
  value?: number;
}

export interface ReelResult {
  blob: Blob;
  extension: 'mp4' | 'webm';
  durationSeconds: number;
  /** How many of each kind actually made it into the reel. */
  photoCount: number;
  videoCount: number;
}

/** Picks the best container/codec this browser can actually record. */
const pickMimeType = (withAudio: boolean): string | null => {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = withAudio
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ]
    : [
        'video/mp4;codecs=avc1.42E01E',
        'video/mp4',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ];
  return candidates.find(type => MediaRecorder.isTypeSupported(type)) ?? null;
};

/** True when this browser can record a canvas stream at all. */
export const isReelSupported = (): boolean =>
  typeof MediaRecorder !== 'undefined' &&
  typeof HTMLCanvasElement !== 'undefined' &&
  typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
  pickMimeType(false) !== null;

export const isVideoFile = (file: File) =>
  file.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(file.name);

/** Decodes an image file into a bitmap, honouring EXIF orientation where supported. */
const decodeImage = async (file: File): Promise<ImageBitmap | HTMLImageElement> => {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    } catch {
      // Older browsers reject the options bag; fall through to the <img> path.
    }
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

/** Loads a video file into a paused, seek-ready element. */
const decodeVideo = (file: File): Promise<{ el: HTMLVideoElement; url: string }> => {
  const url = URL.createObjectURL(file);
  const el = document.createElement('video');
  el.src = url;
  el.playsInline = true;
  el.preload = 'auto';
  // Left unmuted so its audio can be routed into the recording; the element is
  // never connected to the speakers.
  el.muted = false;
  el.volume = 1;

  return new Promise((resolve, reject) => {
    const fail = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`Could not read the video ${file.name}`));
    };
    el.onerror = fail;
    el.onloadeddata = () => resolve({ el, url });
    // Some browsers only fire loadeddata after a nudge.
    el.load();
  });
};

type Drawable = ImageBitmap | HTMLImageElement | HTMLVideoElement;

const widthOf = (m: Drawable) =>
  m instanceof HTMLVideoElement ? m.videoWidth : (m as ImageBitmap).width;
const heightOf = (m: Drawable) =>
  m instanceof HTMLVideoElement ? m.videoHeight : (m as ImageBitmap).height;

/** Smallest scale that fits the entire frame inside the canvas (nothing cropped). */
const containScale = (m: Drawable) => {
  const w = widthOf(m);
  const h = heightOf(m);
  if (!w || !h) return 1;
  return Math.min(REEL_WIDTH / w, REEL_HEIGHT / h);
};

/** Smallest scale that covers the whole canvas (used only for the blurred backdrop). */
const coverScale = (m: Drawable) => {
  const w = widthOf(m);
  const h = heightOf(m);
  if (!w || !h) return 1;
  return Math.max(REEL_WIDTH / w, REEL_HEIGHT / h);
};

type Transition = 'fade' | 'slideUp' | 'slideLeft' | 'grow';

interface Segment {
  media: Drawable;
  /** Set for video segments so playback can be driven during the render. */
  video?: HTMLVideoElement;
  objectUrl?: string;
  backdrop: HTMLCanvasElement;
  duration: number;
  /** Cumulative start time within the reel, in seconds. */
  start: number;
  /** Ken Burns direction: push in, or ease back out. */
  motion: 'in' | 'out';
  /** How this segment arrives on screen. */
  transition: Transition;
}

/**
 * Pre-renders the blurred backdrop for one item.
 *
 * A vertical frame leaves empty space around most shots. Rather than dead black
 * bars, we fill it with an enlarged, blurred, dimmed copy of the same frame — the
 * standard Reels treatment. Blurring 1080x1920 on every tick would drop frames
 * during the real-time capture, so each backdrop is rendered once, up front.
 */
const prepareBackdrop = (m: Drawable): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = REEL_WIDTH;
  canvas.height = REEL_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);

  // Safari <16 and older engines lack ctx.filter; dim the backdrop instead.
  if (typeof ctx.filter === 'string') {
    ctx.filter = 'blur(48px) brightness(0.55) saturate(1.1)';
  } else {
    ctx.globalAlpha = 0.35;
  }

  // Overscaled so the blur's soft edges never expose the black underneath.
  const scale = coverScale(m) * 1.25;
  const w = widthOf(m) * scale;
  const h = heightOf(m) * scale;
  try {
    ctx.drawImage(m as CanvasImageSource, (REEL_WIDTH - w) / 2, (REEL_HEIGHT - h) / 2, w, h);
  } catch {
    // A video with no decoded frame yet just keeps the black backdrop.
  }

  return canvas;
};

/** A soft vignette drawn over every frame to seat the subject in the centre. */
const prepareVignette = (): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = REEL_WIDTH;
  canvas.height = REEL_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const g = ctx.createRadialGradient(
    REEL_WIDTH / 2, REEL_HEIGHT / 2, REEL_HEIGHT * 0.32,
    REEL_WIDTH / 2, REEL_HEIGHT / 2, REEL_HEIGHT * 0.72,
  );
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.38)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);
  return canvas;
};

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

/**
 * Draws one segment as a complete frame: its blurred backdrop, then the media
 * itself centred on top, optionally offset for a slide transition.
 *
 * The subject is never cropped — the foreground is drawn at `containScale * zoom`
 * with zoom capped at 1, so the whole shot always sits inside the frame. Only the
 * throwaway backdrop extends past the edges.
 */
const drawMedia = (
  ctx: CanvasRenderingContext2D,
  seg: Segment,
  zoom: number,
  alpha: number,
  dx = 0,
  dy = 0,
) => {
  const m = seg.media;
  const iw = widthOf(m);
  const ih = heightOf(m);
  if (!iw || !ih) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(seg.backdrop, dx, dy);

  const scale = containScale(m) * Math.min(zoom, 1);
  const w = iw * scale;
  const h = ih * scale;
  try {
    ctx.drawImage(m as CanvasImageSource, dx + (REEL_WIDTH - w) / 2, dy + (REEL_HEIGHT - h) / 2, w, h);
  } catch {
    // Skip a frame the decoder isn't ready to hand over yet.
  }
  ctx.restore();
};

/**
 * Renders the reel and resolves with the encoded video.
 *
 * Photos and videos may be mixed freely — each file is routed by its type. Video
 * clips play inline (with their audio, where the browser allows it) and photos
 * get a slow Ken Burns move, joined by alternating transitions.
 *
 * @param files Photos and/or videos, in the order they should appear.
 * @param onProgress Receives human-readable status plus a 0–1 completion value.
 */
export const createReel = async (
  files: File[],
  onProgress: (progress: ReelProgress) => void = () => {},
): Promise<ReelResult> => {
  if (files.length === 0) {
    throw new Error('Add at least one photo or video to build a reel.');
  }

  const selected = files.slice(0, MAX_CLIPS);
  const transitions: Transition[] = ['fade', 'slideUp', 'grow', 'slideLeft'];

  const segments: Segment[] = [];
  let cursor = 0;

  for (let i = 0; i < selected.length; i++) {
    const file = selected[i];
    onProgress({
      message: `Preparing ${isVideoFile(file) ? 'clip' : 'photo'} ${i + 1} of ${selected.length}`,
      value: (i / selected.length) * 0.25,
    });

    try {
      if (isVideoFile(file)) {
        const { el, url } = await decodeVideo(file);
        // Park on a real frame so the backdrop isn't black.
        try {
          await new Promise<void>(resolve => {
            const done = () => resolve();
            el.onseeked = done;
            el.currentTime = Math.min(0.1, (el.duration || 1) / 2);
            setTimeout(done, 600);
          });
        } catch {
          /* keep whatever frame is available */
        }
        const raw = Number.isFinite(el.duration) ? el.duration : VIDEO_MIN_SECONDS;
        const duration = Math.max(VIDEO_MIN_SECONDS, Math.min(raw, VIDEO_MAX_SECONDS));
        segments.push({
          media: el,
          video: el,
          objectUrl: url,
          backdrop: prepareBackdrop(el),
          duration,
          start: cursor,
          motion: 'in',
          transition: transitions[i % transitions.length],
        });
        cursor += duration;
      } else {
        const img = await decodeImage(file);
        segments.push({
          media: img,
          backdrop: prepareBackdrop(img),
          duration: IMAGE_SECONDS,
          start: cursor,
          // Alternating push-in / pull-back keeps a photo run from feeling uniform.
          motion: i % 2 === 0 ? 'in' : 'out',
          transition: transitions[i % transitions.length],
        });
        cursor += IMAGE_SECONDS;
      }
    } catch (e) {
      console.warn('Skipping unreadable file in reel:', file.name, e);
    }
  }

  if (segments.length === 0) {
    throw new Error('None of the selected files could be read. Try different photos or videos.');
  }

  const videoSegments = segments.filter(s => s.video);
  const photoCount = segments.length - videoSegments.length;

  const canvas = document.createElement('canvas');
  canvas.width = REEL_WIDTH;
  canvas.height = REEL_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not prepare the video canvas.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const vignette = prepareVignette();

  // Paint the first frame before recording starts so the clip never opens black.
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);
  drawMedia(ctx, segments[0], ZOOM_FROM, 1);
  ctx.drawImage(vignette, 0, 0);

  const stream = canvas.captureStream(30);

  // Route clip audio into the recording. Purely additive: if the browser blocks
  // it, the reel is still produced silently.
  let audioCtx: AudioContext | null = null;
  let hasAudio = false;
  if (videoSegments.length > 0) {
    try {
      const Ctor = window.AudioContext || (window as any).webkitAudioContext;
      if (Ctor) {
        audioCtx = new Ctor();
        await audioCtx.resume().catch(() => {});
        const dest = audioCtx.createMediaStreamDestination();
        for (const seg of videoSegments) {
          audioCtx.createMediaElementSource(seg.video!).connect(dest);
        }
        const tracks = dest.stream.getAudioTracks();
        if (tracks.length > 0) {
          tracks.forEach(t => stream.addTrack(t));
          hasAudio = true;
        }
      }
    } catch (e) {
      console.warn('Reel audio unavailable; recording video only.', e);
      hasAudio = false;
    }
  }

  const mimeType = pickMimeType(hasAudio) ?? pickMimeType(false);
  if (!mimeType) {
    throw new Error("This browser can't record video. Try Chrome, Edge, or Safari.");
  }

  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
  const chunks: BlobPart[] = [];
  recorder.ondataavailable = event => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };

  const totalSeconds = cursor;
  const finished = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.onerror = () => reject(new Error('Recording failed while building the reel.'));
  });

  recorder.start();
  const startedAt = performance.now();
  let playing: HTMLVideoElement | null = null;

  await new Promise<void>(resolve => {
    // Driven by an interval rather than requestAnimationFrame: rAF is paused in
    // background tabs, which would stall the render while the recorder keeps
    // running in real time. An interval still fires (throttled) when hidden, so
    // the clip always reaches its full length.
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - startedAt) / 1000;

      if (elapsed >= totalSeconds) {
        window.clearInterval(timer);
        resolve();
        return;
      }

      let index = segments.findIndex(s => elapsed >= s.start && elapsed < s.start + s.duration);
      if (index === -1) index = segments.length - 1;

      const seg = segments[index];
      const local = elapsed - seg.start;
      const progress = Math.min(local / seg.duration, 1);

      // Drive video playback: start this segment's clip, stop any other.
      if (seg.video) {
        if (playing !== seg.video) {
          if (playing) { playing.pause(); }
          playing = seg.video;
          seg.video.currentTime = 0;
          void seg.video.play().catch(() => {});
        }
      } else if (playing) {
        playing.pause();
        playing = null;
      }

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, REEL_WIDTH, REEL_HEIGHT);

      // Video keeps a steady full frame; photos get the Ken Burns move.
      const zoom = seg.video
        ? 1
        : seg.motion === 'in'
          ? ZOOM_FROM + progress * (1 - ZOOM_FROM)
          : 1 - progress * (1 - ZOOM_FROM);
      drawMedia(ctx, seg, zoom, 1);

      // Bring the next segment on over the tail of this one.
      const next = segments[index + 1];
      const transitionStart = seg.duration - TRANSITION_SECONDS;
      if (next && local > transitionStart) {
        const k = easeInOut(Math.min((local - transitionStart) / TRANSITION_SECONDS, 1));
        const nextZoom = next.video ? 1 : next.motion === 'in' ? ZOOM_FROM : 1;
        switch (next.transition) {
          case 'slideUp':
            drawMedia(ctx, next, nextZoom, 1, 0, (1 - k) * REEL_HEIGHT);
            break;
          case 'slideLeft':
            drawMedia(ctx, next, nextZoom, 1, (1 - k) * REEL_WIDTH, 0);
            break;
          case 'grow':
            // Scales up into place, staying at or under the full-fit scale.
            drawMedia(ctx, next, nextZoom * (0.9 + 0.1 * k), k);
            break;
          default:
            drawMedia(ctx, next, nextZoom, k);
        }
      }

      ctx.drawImage(vignette, 0, 0);

      onProgress({
        message: `Recording reel — ${Math.round(elapsed)}s of ${Math.round(totalSeconds)}s`,
        value: 0.25 + (elapsed / totalSeconds) * 0.7,
      });
    }, 1000 / 30);
  });

  onProgress({ message: 'Finalizing video', value: 0.97 });
  if (playing) playing.pause();
  recorder.stop();
  stream.getTracks().forEach(track => track.stop());

  const blob = await finished;

  // Release decoders and object URLs.
  segments.forEach(seg => {
    if (typeof ImageBitmap !== 'undefined' && seg.media instanceof ImageBitmap) seg.media.close();
    if (seg.video) {
      seg.video.pause();
      seg.video.removeAttribute('src');
      seg.video.load();
    }
    if (seg.objectUrl) URL.revokeObjectURL(seg.objectUrl);
  });
  if (audioCtx) void audioCtx.close().catch(() => {});

  if (blob.size === 0) {
    throw new Error('The recorded video came back empty. Please try again.');
  }

  return {
    blob,
    extension: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm',
    durationSeconds: totalSeconds,
    photoCount,
    videoCount: videoSegments.length,
  };
};
