import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import { startDailyAutomation, fetchDriveFilesServer, generateDailyPickServer, sendNotificationEmail } from "./services/automationService.js";
import dotenv from "dotenv";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = 3000;

  // API routes
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", automation: "running" });
  });

  // Manual Trigger for Automation (for testing)
  app.post("/api/automation/trigger", async (req, res) => {
    console.log("Manual trigger for automation...");
    try {
        const driveUrl = process.env.SERVER_DAILY_GDRIVE_URL;
        const driveKey = process.env.SERVER_DAILY_GDRIVE_API_KEY;

        if (!driveUrl || !driveKey) {
            return res.status(500).json({ error: "SERVER_DAILY_GDRIVE_URL and SERVER_DAILY_GDRIVE_API_KEY must be set in the environment (.env)." });
        }

        const images = await fetchDriveFilesServer(driveUrl, driveKey);
        if (images.length === 0) return res.status(404).json({ error: "No images found" });

        const pick = await generateDailyPickServer(images);
        const bestImage = images[pick.index];
        
        await sendNotificationEmail(pick, bestImage);
        res.json({ success: true, pick });
    } catch (error: any) {
        console.error("Manual automation failed:", error);
        res.status(500).json({ error: error.message });
    }
  });

  // Start the server-side automation (the "grand job")
  startDailyAutomation();

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
