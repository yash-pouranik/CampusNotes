const express = require("express");
const router = express.Router();

router.get("/tools", (req, res) => {
  res.redirect("/tools/front-page");
});

router.get("/tools/front-page", (req, res) => {
  res.render("tools/front-page", {
    title: "Assignment Front Page Generator | CampusNotes",
    currUser: req.user || null,
  });
});

module.exports = router;
