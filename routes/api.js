const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();
const Note = require("../models/note");
const User = require("../models/user");
const Subject = require("../models/subject");
const { isLoggedIn, isModerator } = require("../middlewares");
const triviaQuestions = require("../config/trivia");
const axios = require('axios');
const pdf = require('pdf-parse');
const aiService = require("../services/ai");
const Subscriber = require("../models/Subscriber");
const AdStat = require("../models/adStat");

function getIstDateString(date = new Date()) {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(date);
}

function normalizeAdPagePath(rawPath) {
    if (typeof rawPath !== "string" || !rawPath.trim()) return "/";
    let p = rawPath.split("?")[0].split("#")[0].trim().toLowerCase();
    if (!p.startsWith("/")) p = "/" + p;
    if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
    if (p.startsWith("/notes/")) return "/notes/:note";
    if (p.startsWith("/profile/")) return "/profile/:user";
    if (p.startsWith("/admin/verify/")) return "/admin/verify/:id";
    return p.slice(0, 80);
}


router.get("/notes/list", isLoggedIn, async (req, res) => {
    try {
        const notes = await Note.find({}, "_id slug title").sort({ createdAt: -1 });
        res.json(notes);
    } catch (error) {
        console.error("Error fetching note list:", error);
        res.status(500).json({ error: "Could not fetch notes." });
    }
});


router.post("/notes/:id/ask", isLoggedIn, async (req, res) => {
    try {
        const note = mongoose.Types.ObjectId.isValid(req.params.id) 
            ? await Note.findById(req.params.id) 
            : await Note.findOne({ slug: req.params.id });

        if (!note) {
            return res.status(404).json({ error: "Note not found." });
        }

        const userQuestion = req.body.question || "Summarize this document in 5 bullet points.";

        let contextText = "";

        if (note.fileUrl) {
            try {
                const response = await axios.get(note.fileUrl, { responseType: 'arraybuffer' });
                const pdfBuffer = response.data;
                const data = await pdf(pdfBuffer);
                contextText = data.text.trim().substring(0, 12000);
            } catch (err) {
                console.log("PDF Parse Error:", err.message);
            }
        }

        const messages = [{ role: 'user', content: userQuestion }];

        const aiResponseText = await aiService.generateResponse(messages, contextText);

        res.json({ answer: aiResponseText });

    } catch (error) {
        console.error("AI Route Error:", error);
        res.status(500).json({
            error: "Something went wrong while asking the AI.",
            details: error.message
        });
    }
});


router.get("/notes/:id/check-pdf", async (req, res) => {
    try {
        const note = mongoose.Types.ObjectId.isValid(req.params.id) 
            ? await Note.findById(req.params.id) 
            : await Note.findOne({ slug: req.params.id });

        if (!note) {
            return res.status(404).json({ error: "Note not found." });
        }

        const response = await axios.get(note.fileUrl, {
            responseType: 'arraybuffer'
        });
        const pdfBuffer = response.data;

        const data = await pdf(pdfBuffer);
        const documentText = data.text.trim();

        if (documentText.length > 100) {
            res.json({ isTyped: true });
        } else {
            res.json({ isTyped: false });
        }

    } catch (error) {
        console.error("PDF Check Error:", error);
        res.status(500).json({ error: "Could not check PDF type." });
    }
});


router.get("/notes/:sec", async (req, res) => {
    try {
        const sec = req.params.sec;

        if (!sec) {
            return res.status(400).send("User API key required.");
        }

        if (sec !== process.env.API_SEC) {
            return res.status(403).send("You are not authorized.");
        }

        const notes = await Note.find()
            .populate("uploadedBy", "username socialLinks");

        return res.json(notes);

    } catch (e) {
        console.error("Error fetching notes:", e);
        return res.status(500).send("Something went wrong.");
    }
});


router.post("/subscribe", async (req, res) => {
    try {
        const { email } = req.body;
        if (!email) {
            return res.status(400).json({ error: "Email is required" });
        }

        const existing = await Subscriber.findOne({ email });
        if (existing) {
            return res.status(400).json({ error: "You are already subscribed." });
        }

        const newSubscriber = new Subscriber({ email });
        await newSubscriber.save();

        res.json({ success: true, message: "Successfully subscribed!" });
    } catch (error) {
        console.error("Subscription Error:", error);
        res.status(500).json({ error: "Failed to subscribe. Please try again." });
    }
});

router.post("/ads/track", async (req, res) => {
    try {
        const ua = req.headers["user-agent"] || "";
        if (/bot|crawl|spider|slurp|lighthouse|headless|preview/i.test(ua)) {
            return res.status(204).end();
        }

        const { adId, event, pagePath, device } = req.body || {};
        const allowedEvents = {
            impression: "impressions",
            click: "clicks",
            dismiss: "dismissals",
        };
        const incField = allowedEvents[event];
        if (!incField) {
            return res.status(400).json({ error: "Invalid event" });
        }

        const cleanAdId = typeof adId === "string" && /^[a-z0-9_-]{1,64}$/i.test(adId)
            ? adId
            : "reachout_floating_card";
        const cleanPath = normalizeAdPagePath(pagePath);

        if (cleanPath.startsWith("/dashboard") || cleanPath.startsWith("/admin")) {
            return res.status(204).end();
        }

        const cleanDevice = device === "mobile" || device === "desktop" ? device : "unknown";
        const date = getIstDateString();

        await AdStat.findOneAndUpdate(
            { adId: cleanAdId, date, pagePath: cleanPath, device: cleanDevice },
            { $inc: { [incField]: 1 } },
            { upsert: true, new: false }
        );

        return res.status(204).end();
    } catch (error) {
        console.error("Ad Track Error:", error);
        return res.status(500).json({ error: "Failed to track ad event" });
    }
});

module.exports = router;
