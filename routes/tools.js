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
  "utm-generator",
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

const BASE_URL = "https://campusnotes.bitbros.in";

router.get("/tools", (req, res) => {
  res.render("tools/index", {
    title: "Free Student Tools | CampusNotes",
    description: "Free online student tools by CampusNotes: Assignment Front Page Generator, Images to PDF, PDF Compressor, Attendance Calculator, SGPA/CGPA Calculator, Word Counter & Whiteboard Draw.",
    keywords: "free student tools, assignment front page generator, images to pdf, pdf compressor, attendance calculator, cgpa calculator, word counter, online whiteboard, campusnotes",
    currentUrl: `${BASE_URL}/tools`,
    currUser: req.user || null,
  });
});

router.get("/tools/front-page", (req, res) => {
  trackTool("front-page", "views");
  res.render("tools/front-page", {
    title: "Assignment Front Page Generator | CampusNotes",
    description: "Create and download a print-ready A4 university Assignment Front Page PDF with college logo, subject code, and enrollment details. Free, instant, no login required.",
    keywords: "assignment front page generator, college front page maker pdf, svvv front page, rgpv assignment cover page, university front page",
    currentUrl: `${BASE_URL}/tools/front-page`,
    currUser: req.user || null,
  });
});

router.get("/tools/image-to-pdf", (req, res) => {
  trackTool("image-to-pdf", "views");
  res.render("tools/image-to-pdf", {
    title: "Images to PDF Converter | CampusNotes",
    description: "Convert JPG, PNG, and WEBP handwritten notes or assignment photos into a single A4 PDF directly in your browser. 100% free, private, zero server upload.",
    keywords: "images to pdf, jpg to pdf, handwritten notes to pdf, assignment photo to pdf, free online image to pdf converter",
    currentUrl: `${BASE_URL}/tools/image-to-pdf`,
    currUser: req.user || null,
  });
});

router.get("/tools/pdf-compress", (req, res) => {
  trackTool("pdf-compress", "views");
  res.render("tools/pdf-compress", {
    title: "PDF Compressor | CampusNotes",
    description: "Compress PDF file size online for free right inside your browser. Reduce PDF size for college portal uploads with Light, Balanced, and Extreme presets. Zero server upload.",
    keywords: "pdf compressor, compress pdf online free, reduce pdf size, shrink pdf under 2mb, college portal pdf compressor",
    currentUrl: `${BASE_URL}/tools/pdf-compress`,
    currUser: req.user || null,
  });
});

router.get("/tools/attendance-calculator", (req, res) => {
  trackTool("attendance-calculator", "views");
  res.render("tools/attendance-calculator", {
    title: "Attendance & Bunk Calculator | CampusNotes",
    description: "Calculate your college attendance percentage and find out how many classes you need to attend or can safely bunk to maintain 75% attendance.",
    keywords: "attendance calculator, 75 percent attendance calculator, bunk calculator, college attendance shortage calculator",
    currentUrl: `${BASE_URL}/tools/attendance-calculator`,
    currUser: req.user || null,
  });
});

router.get("/tools/cgpa-calculator", (req, res) => {
  trackTool("cgpa-calculator", "views");
  res.render("tools/cgpa-calculator", {
    title: "SGPA / CGPA & Percentage Calculator | CampusNotes",
    description: "Free SGPA and CGPA to Percentage Calculator for RGPV, SVVV, and B.Tech students. Calculate subject-wise SGPA and convert CGPA to percentage instantly.",
    keywords: "sgpa calculator, cgpa to percentage calculator, rgpv cgpa calculator, svvv sgpa calculator, btech cgpa to percentage",
    currentUrl: `${BASE_URL}/tools/cgpa-calculator`,
    currUser: req.user || null,
  });
});

router.get("/tools/word-counter", (req, res) => {
  trackTool("word-counter", "views");
  res.render("tools/word-counter", {
    title: "Word Counter & Page Estimator | CampusNotes",
    description: "Free online Word Counter, Character Counter, Reading Time, and A4 Page Estimator for college assignments and essays. Instant browser-side analysis.",
    keywords: "word counter, character counter, assignment page estimator, essay word count, reading time calculator",
    currentUrl: `${BASE_URL}/tools/word-counter`,
    currUser: req.user || null,
  });
});

router.get("/tools/draw", (req, res) => {
  trackTool("draw", "views");
  res.render("tools/draw", {
    title: "CampusNotes Draw | Free Online Whiteboard",
    description: "Free Excalidraw-style online whiteboard for students. Draw flowcharts, diagrams, and rough notes with zoom, pan, text boxes, and PNG/JPG/PDF export.",
    keywords: "online whiteboard, free diagram tool, excalidraw alternative, flowchart maker for students, campusnotes draw",
    currentUrl: `${BASE_URL}/tools/draw`,
    currUser: req.user || null,
  });
});

router.get("/tools/pdf-merge", (req, res) => {
  trackTool("pdf-merge", "views");
  res.render("tools/pdf-merge", {
    title: "PDF Merger | CampusNotes",
    description: "Merge multiple PDF files online for free right inside your browser. Combine assignment front pages, certificates, and notes into one PDF with zero server upload.",
    keywords: "pdf merger, merge pdf online free, combine pdf files, merge assignment front page pdf, campusnotes pdf merge",
    currentUrl: `${BASE_URL}/tools/pdf-merge`,
    currUser: req.user || null,
  });
});

router.get("/tools/note-maker", (req, res) => {
  trackTool("note-maker", "views");
  res.render("tools/note-maker", {
    title: "Student Note Maker | CampusNotes",
    description: "Free online Markdown Note Maker for students. Write structured study notes with live preview, auto-save in browser, and 1-click PDF or Markdown export.",
    keywords: "online note maker, markdown notes for students, study note maker pdf, free note taking app browser",
    currentUrl: `${BASE_URL}/tools/note-maker`,
    currUser: req.user || null,
  });
});

router.get("/tools/resume-builder", (req, res) => {
  trackTool("resume-builder", "views");
  res.render("tools/resume-builder", {
    title: "ATS Student Resume Builder | CampusNotes",
    description: "Free ATS-Friendly Student Resume Builder with detachable sections and sub-sections. Create a clean 1-page developer resume and download as A4 PDF.",
    keywords: "ats resume builder, developer resume maker, student resume pdf, modular resume builder, campusnotes resume",
    currentUrl: `${BASE_URL}/tools/resume-builder`,
    currUser: req.user || null,
  });
});

router.get("/tools/exam-countdown", (req, res) => {
  trackTool("exam-countdown", "views");
  res.render("tools/exam-countdown", {
    title: "Exam Countdown & Study Planner | CampusNotes",
    description: "Free Exam Countdown & Study Planner for college students. Track days left for your exams and manage your revision checklist in your browser.",
    keywords: "exam countdown timer, study planner for students, semester exam countdown, revision tracker",
    currentUrl: `${BASE_URL}/tools/exam-countdown`,
    currUser: req.user || null,
  });
});

router.get("/tools/qr-generator", (req, res) => {
  trackTool("qr-generator", "views");
  res.render("tools/qr-generator", {
    title: "QR Code Generator | CampusNotes",
    description: "Free QR Code Generator for students. Create custom QR codes for your notes links, portfolio, or URLs and download as PNG instantly.",
    keywords: "qr code generator, free qr code maker png, link to qr code, campusnotes qr generator",
    currentUrl: `${BASE_URL}/tools/qr-generator`,
    currUser: req.user || null,
  });
});

router.get("/tools/utm-generator", (req, res) => {
  trackTool("utm-generator", "views");
  res.render("tools/utm-generator", {
    title: "UTM URL Generator | Free Campaign Link Builder - CampusNotes",
    description: "Free browser-side UTM URL Generator to build clean Google Analytics campaign links with presets, auto-formatting, and local history. No login required.",
    keywords: "utm url generator, utm builder free, campaign url builder, google analytics utm link generator, utm tag maker",
    currentUrl: `${BASE_URL}/tools/utm-generator`,
    currUser: req.user || null,
  });
});

module.exports = router;
