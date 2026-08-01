# AI Content Assistant ✨

A creative studio for content creators, powered by Google's Gemini. Drop in a messy folder of photos and it hands back a ranked shortlist — each pick scored and explained — then writes the captions, suggests the soundtrack, captions your videos, and surfaces a "Today's Pick" for you every day.

Built with React, TypeScript, Vite, Tailwind, and the Gemini API.

## Features

- **🖼️ Image Selector** — Upload a batch of photos (JPG/PNG/GIF, iPhone HEIC/HEIF, and RAW `.nef`/`.cr2`/`.arw`), describe what "good" means for your post, and get an AI-ranked shortlist with a 1–100 score and a one-line reason for each image. Uses structured JSON output for reliable, sortable results. HEIC files are converted to JPEG on upload so they preview and analyze anywhere.
- **✍️ Captions & soundtrack** — Generates a social-ready caption for the winning set plus per-image captions, and suggests trending songs to match the mood.
- **📅 Today's Pick (Daily Hub)** — Curates the best shot from your recent uploads into a ready-to-post pick with caption, score, and audio suggestions.
- **🎬 Video Captioner** — Upload a short clip and generate an engaging, on-brand caption.
- **🗂️ Image Timeline** — Everything you upload is stored locally in your browser (IndexedDB) and organized by date.
- **☁️ Google Drive import** *(optional)* — Point it at a public Drive folder to pull images in.
- **📧 Daily email digest** *(optional)* — A background job can email you the day's pick.

## Tech stack

React 19 · TypeScript · Vite 6 · Tailwind CSS 4 · Google Gemini (`@google/genai`) · Express · node-cron · Resend · JSZip

## Getting started

### Prerequisites
- Node.js 20+
- A **Gemini API key** — create one free at [Google AI Studio](https://aistudio.google.com/apikey).

### Setup

```bash
# 1. Install dependencies
npm install

# 2. Create your local env file
cp .env.example .env

# 3. Open .env and paste your Gemini API key
#    GEMINI_API_KEY=your_key_here

# 4. Run the dev server
npm run dev
```

Then open **http://localhost:3000**.

### Scripts
| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server (Express + Vite) on port 3000 |
| `npm run build` | Production build |
| `npm run preview` | Preview the production build |
| `npm run lint` | Type-check with `tsc --noEmit` |

## Environment variables

Only `GEMINI_API_KEY` is required. Everything else is optional and gated behind features you can ignore.

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | ✅ | Powers all AI analysis and generation |
| `OPENROUTER_API_KEY` | – | Optional fallback model provider |
| `ENABLE_DAILY_AUTOMATION` | – | `true` to enable the background daily-pick cron job (default `false`) |
| `SERVER_DAILY_GDRIVE_URL` | – | Public Google Drive folder for the daily job |
| `SERVER_DAILY_GDRIVE_API_KEY` | – | Google API key for Drive access |
| `RESEND_API_KEY` | – | [Resend](https://resend.com) key for the daily email digest |
| `NOTIFICATION_EMAIL` | – | Where to send the daily pick email |

## Security note

This is a **client-side** app: the Gemini key is bundled into the browser at build time so the app can call the API directly. That's fine for local/personal use, but it means **anyone who can access a deployed instance can use its key**. Don't deploy this publicly with your own key — run it locally, or put a server-side proxy in front of the API before hosting it.

`.env` is gitignored and never committed.

## How it works

The core idea is turning a fuzzy human task ("which photo is best?") into a structured, checkable one. The app sends all candidate images to Gemini with explicit criteria and a response schema, so the model must return, for every image, an index, a score, and a one-sentence reason. That makes the output sortable and auditable — and the same reliable primitive (score + justify) composes into captions, soundtracks, and the daily pick.

## License

[MIT](./LICENSE)
