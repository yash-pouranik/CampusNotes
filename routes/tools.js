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

module.exports = router;
