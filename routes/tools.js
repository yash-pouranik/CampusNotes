const express = require("express");
const router = express.Router();
const ToolUsage = require("../models/toolUsage");

const ALLOWED_TOOLS = new Set([
  "front-page",
  "image-to-pdf",
  "pdf-compress",
  "attendance-calculator",
  "cgpa-calculator",
  "word-counter",
  "draw",
  "pdf-merge",
  "note-maker",
  "resume-builder",
  "exam-countdown",
  "qr-generator",
]);

function trackTool(tool, field = "views") {
  if (!ALLOWED_TOOLS.has(tool)) return;
  ToolUsage.findOneAndUpdate(
    { tool },
    { $inc: { [field]: 1 }, $set: { lastUsedAt: new Date() } },
    { upsert: true }
  ).catch((err) => console.error("ToolUsage track error:", err.message));
}

router.post("/tools/track", (req, res) => {
  const { tool, action } = req.body || {};
  if (!ALLOWED_TOOLS.has(tool)) {
    return res.status(400).json({ ok: false, error: "Invalid tool" });
  }
  const field = action === "view" ? "views" : "uses";
  trackTool(tool, field);
  res.json({ ok: true });
});

router.get("/api/tools/stats", async (req, res) => {
  try {
    const stats = await ToolUsage.find({}).sort({ uses: -1, views: -1 }).lean();
    res.json({ ok: true, stats });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to fetch tool stats" });
  }
});

router.get("/tools", (req, res) => {
  res.render("tools/index", {
    title: "Free Student Tools | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/front-page", (req, res) => {
  trackTool("front-page", "views");
  res.render("tools/front-page", {
    title: "Assignment Front Page Generator | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/image-to-pdf", (req, res) => {
  trackTool("image-to-pdf", "views");
  res.render("tools/image-to-pdf", {
    title: "Images to PDF Converter | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/pdf-compress", (req, res) => {
  trackTool("pdf-compress", "views");
  res.render("tools/pdf-compress", {
    title: "PDF Compressor | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/attendance-calculator", (req, res) => {
  trackTool("attendance-calculator", "views");
  res.render("tools/attendance-calculator", {
    title: "Attendance & Bunk Calculator | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/cgpa-calculator", (req, res) => {
  trackTool("cgpa-calculator", "views");
  res.render("tools/cgpa-calculator", {
    title: "SGPA / CGPA Calculator | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/word-counter", (req, res) => {
  trackTool("word-counter", "views");
  res.render("tools/word-counter", {
    title: "Word Counter & Page Estimator | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/draw", (req, res) => {
  trackTool("draw", "views");
  res.render("tools/draw", {
    title: "CampusNotes Draw | Free Whiteboard",
    currUser: req.user || null,
  });
});

router.get("/tools/pdf-merge", (req, res) => {
  trackTool("pdf-merge", "views");
  res.render("tools/pdf-merge", {
    title: "PDF Merger | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/note-maker", (req, res) => {
  trackTool("note-maker", "views");
  res.render("tools/note-maker", {
    title: "Student Note Maker | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/resume-builder", (req, res) => {
  trackTool("resume-builder", "views");
  res.render("tools/resume-builder", {
    title: "ATS Student Resume Builder | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/exam-countdown", (req, res) => {
  trackTool("exam-countdown", "views");
  res.render("tools/exam-countdown", {
    title: "Exam Countdown & Study Planner | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/qr-generator", (req, res) => {
  trackTool("qr-generator", "views");
  res.render("tools/qr-generator", {
    title: "QR Code Generator | CampusNotes",
    currUser: req.user || null,
  });
});

module.exports = router;
