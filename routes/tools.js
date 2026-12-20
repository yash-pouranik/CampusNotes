const express = require("express");
const router = express.Router();

router.get("/tools", (req, res) => {
  res.render("tools/index", {
    title: "Free Student Tools | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/front-page", (req, res) => {
  res.render("tools/front-page", {
    title: "Assignment Front Page Generator | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/image-to-pdf", (req, res) => {
  res.render("tools/image-to-pdf", {
    title: "Images to PDF Converter | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/pdf-compress", (req, res) => {
  res.render("tools/pdf-compress", {
    title: "PDF Compressor | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/attendance-calculator", (req, res) => {
  res.render("tools/attendance-calculator", {
    title: "Attendance & Bunk Calculator | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/cgpa-calculator", (req, res) => {
  res.render("tools/cgpa-calculator", {
    title: "SGPA / CGPA Calculator | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/word-counter", (req, res) => {
  res.render("tools/word-counter", {
    title: "Word Counter & Page Estimator | CampusNotes",
    currUser: req.user || null,
  });
});

router.get("/tools/draw", (req, res) => {
  res.render("tools/draw", {
    title: "CampusNotes Draw | Free Whiteboard",
    currUser: req.user || null,
  });
});

module.exports = router;
