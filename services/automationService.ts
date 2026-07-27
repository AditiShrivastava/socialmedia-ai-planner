import { GoogleGenAI, Type } from "@google/genai";
import axios from 'axios';
import { Resend } from 'resend';
import cron from 'node-cron';
import dotenv from 'dotenv';

dotenv.config();

/**
 * Node-friendly service for automated daily content generation.
 * This runs on the server and doesn't rely on browser APIs.
 */

const getAI = () => {
    const API_KEY = process.env.API_KEY || process.env.GEMINI_API_KEY;
    if (!API_KEY) {
        console.error("Automation Error: Gemini API key is not set.");
        return null;
    }
    return new GoogleGenAI({ apiKey: API_KEY });
};

const getResend = () => {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
        console.error("Automation Error: RESEND_API_KEY is not set.");
        return null;
    }
    return new Resend(apiKey);
};

export const fetchDriveFilesServer = async (driveUrl: string, apiKey: string) => {
    const folderIdMatch = driveUrl.match(/folders\/([a-zA-Z0-9_-]+)/);
    if (!folderIdMatch || !folderIdMatch[1]) throw new Error("Invalid Drive URL");
    
    const folderId = folderIdMatch[1];
    
    // 1. List files
    const listRes = await axios.get(`https://www.googleapis.com/drive/v3/files`, {
        params: {
            key: apiKey,
            q: `'${folderId}' in parents and mimeType contains 'image/'`,
            fields: 'files(id, name, mimeType)',
            pageSize: 15
        }
    });
    
    const files = listRes.data.files || [];
    if (files.length === 0) return [];

    // 2. Fetch file data as base64
    const fileDataPromises = files.map(async (f: any) => {
        try {
            const downloadRes = await axios.get(`https://www.googleapis.com/drive/v3/files/${f.id}`, {
                params: { alt: 'media', key: apiKey },
                responseType: 'arraybuffer'
            });
            const base64 = Buffer.from(downloadRes.data).toString('base64');
            return {
                name: f.name,
                mimeType: f.mimeType,
                data: base64
            };
        } catch (e) {
            console.error(`Failed to download ${f.name}`);
            return null;
        }
    });

    const settled = await Promise.all(fileDataPromises);
    return settled.filter((f): f is any => f !== null);
};

export const generateDailyPickServer = async (imageParts: any[]) => {
    const ai = getAI();
    if (!ai) throw new Error("AI not configured");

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
            contents: { 
                parts: [
                    { text: fullPrompt },
                    ...imageParts.map(p => ({
                        inlineData: {
                            data: p.data,
                            mimeType: p.mimeType
                        }
                    }))
                ] 
            }
        });

        // Parse text to find JSON
        const text = response.text;
        const jsonMatch = text.match(/\{[\s\S]*\}/);
        if (!jsonMatch) throw new Error("Failed to extract JSON from AI response");
        
        return JSON.parse(jsonMatch[0]);
    } catch (error) {
        console.error("AI Analysis failed:", error);
        throw error;
    }
};

export const sendNotificationEmail = async (pick: any, imageData: { data: string, mimeType: string }) => {
    const resend = getResend();
    const targetEmail = process.env.NOTIFICATION_EMAIL;
    
    if (!resend || !targetEmail) {
        console.warn("Resend or Notification Email not configured. Skipping email.");
        return;
    }

    try {
        await resend.emails.send({
            from: 'SocialPlanner <onboarding@resend.dev>',
            to: targetEmail,
            subject: `✨ Daily Post Ready: Score ${pick.score}%`,
            html: `
                <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; background: #0f172a; color: #f1f5f9; padding: 40px; border-radius: 24px;">
                    <h1 style="color: #60a5fa; margin-bottom: 20px;">Your Daily Pick is Ready!</h1>
                    
                    <div style="background: #1e293b; padding: 20px; border-radius: 16px; border: 1px solid #334155; margin-bottom: 24px;">
                        <img src="data:${imageData.mimeType};base64,${imageData.data}" style="width: 100%; border-radius: 12px; margin-bottom: 16px;" alt="Pick of the day" />
                        <p style="color: #94a3b8; font-size: 14px; font-style: italic;">"${pick.reason}"</p>
                    </div>

                    <div style="margin-bottom: 24px;">
                        <h2 style="font-size: 18px; color: #2dd4bf;">Instagram Caption</h2>
                        <div style="background: #000; padding: 16px; border-radius: 12px; font-size: 15px; color: #cbd5e1; border: 1px solid #1e293b;">
                            ${pick.caption.replace(/\n/g, '<br>')}
                        </div>
                    </div>

                    <div>
                        <h2 style="font-size: 18px; color: #60a5fa;">Suggested Audio</h2>
                        <ul style="list-style: none; padding: 0;">
                            ${pick.music.map((s: string) => `<li style="background: #0f172a; border: 1px solid #334155; margin-bottom: 8px; padding: 12px; border-radius: 8px; font-size: 14px;">🎵 ${s}</li>`).join('')}
                        </ul>
                    </div>

                    <p style="margin-top: 40px; font-size: 12px; color: #475569; text-align: center;">
                        Automatically generated by SocialMedia AI Planner.
                    </p>
                </div>
            `
        });
        console.log(`Notification email sent to ${targetEmail}`);
    } catch (e) {
        console.error("Failed to send email:", e);
    }
};

export const startDailyAutomation = () => {
    const isEnabled = process.env.ENABLE_DAILY_AUTOMATION === 'true';
    if (!isEnabled) {
        console.log("Daily background automation is currently dormant/paused (ENABLE_DAILY_AUTOMATION is not 'true').");
        return;
    }

    // Run at 9:00 AM every day
    cron.schedule('0 9 * * *', async () => {
        console.log("Starting automated daily job...");
        try {
            const driveUrl = process.env.SERVER_DAILY_GDRIVE_URL;
            const driveKey = process.env.SERVER_DAILY_GDRIVE_API_KEY;
            
            if (!driveUrl || !driveKey) {
                console.warn("Automation skipped: Drive credentials not set in server environment.");
                return;
            }

            const images = await fetchDriveFilesServer(driveUrl, driveKey);
            if (images.length === 0) {
                console.warn("No images found in Drive for daily automation.");
                return;
            }

            const pick = await generateDailyPickServer(images);
            const bestImage = images[pick.index];
            
            await sendNotificationEmail(pick, bestImage);
            console.log("Daily automation completed successfully.");
        } catch (error) {
            console.error("Daily automation job failed:", error);
        }
    });

    console.log("Daily automation scheduled for 9:00 AM.");
};
