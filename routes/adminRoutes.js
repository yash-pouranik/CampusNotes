const express = require("express");
const { randomBytes } = require("node:crypto");
const router = express.Router();
const Note = require("../models/note");
const User = require("../models/user");
const DownloadLog = require("../models/downloadLog");
const RequestNote = require("../models/reqNotes");
const ToolUsage = require("../models/toolUsage");
const AdStat = require("../models/adStat");
const { isLoggedIn, isModerator } = require("../middlewares");
const { queueInvitationEmails } = require("../queues/bulkEmail.queue");
const emailLimiter = require("../services/emailLimiter");

router.get("/ads", isLoggedIn, isModerator, async (req, res) => {
  try {
    const rawRange = String(req.query.range || "30");
    const range = rawRange === "7" || rawRange === "all" ? rawRange : "30";

    const getIstDate = (d) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(d);

    const match = {};
    if (range !== "all") {
      const days = parseInt(range, 10);
      const start = new Date();
      start.setDate(start.getDate() - (days - 1));
      match.date = { $gte: getIstDate(start) };
    }

    const withRate = (row) => {
      const impressions = row.impressions || 0;
      const clicks = row.clicks || 0;
      const dismissals = row.dismissals || 0;
      return {
        ...row,
        impressions,
        clicks,
        dismissals,
        ctr: impressions > 0 ? ((clicks / impressions) * 100).toFixed(2) : "0.00",
        dismissRate: impressions > 0 ? ((dismissals / impressions) * 100).toFixed(1) : "0.0",
      };
    };

    const [totalsAgg, byAdAgg, byPageAgg, byDeviceAgg, dailyAgg] = await Promise.all([
      AdStat.aggregate([
        { $match: match },
        {
          $group: {
            _id: null,
            impressions: { $sum: "$impressions" },
            clicks: { $sum: "$clicks" },
            dismissals: { $sum: "$dismissals" },
          },
        },
      ]),
      AdStat.aggregate([
        { $match: match },
        {
          $group: {
            _id: "$adId",
            impressions: { $sum: "$impressions" },
            clicks: { $sum: "$clicks" },
            dismissals: { $sum: "$dismissals" },
          },
        },
        { $sort: { impressions: -1, clicks: -1 } },
      ]),
      AdStat.aggregate([
        { $match: match },
        {
          $group: {
            _id: "$pagePath",
            impressions: { $sum: "$impressions" },
            clicks: { $sum: "$clicks" },
            dismissals: { $sum: "$dismissals" },
          },
        },
        { $sort: { impressions: -1, clicks: -1 } },
        { $limit: 25 },
      ]),
      AdStat.aggregate([
        { $match: match },
        {
          $group: {
            _id: "$device",
            impressions: { $sum: "$impressions" },
            clicks: { $sum: "$clicks" },
            dismissals: { $sum: "$dismissals" },
          },
        },
        { $sort: { impressions: -1 } },
      ]),
      AdStat.aggregate([
        { $match: match },
        {
          $group: {
            _id: "$date",
            impressions: { $sum: "$impressions" },
            clicks: { $sum: "$clicks" },
            dismissals: { $sum: "$dismissals" },
          },
        },
        { $sort: { _id: 1 } },
      ]),
    ]);

    const summary = withRate(totalsAgg[0] || {});
    const byAd = byAdAgg.map((r) => withRate({ adId: r._id, ...r }));
    const byPage = byPageAgg.map((r) => withRate({ pagePath: r._id, ...r }));
    const byDevice = byDeviceAgg.map((r) => withRate({ device: r._id || "unknown", ...r }));

    let dailySeries = [];
    if (range === "all") {
      dailySeries = dailyAgg.map((r) => ({
        date: r._id,
        impressions: r.impressions || 0,
        clicks: r.clicks || 0,
      }));
    } else {
      const days = parseInt(range, 10);
      const map = new Map(dailyAgg.map((r) => [r._id, r]));
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const key = getIstDate(d);
        const rec = map.get(key);
        dailySeries.push({
          date: key,
          impressions: rec ? rec.impressions : 0,
          clicks: rec ? rec.clicks : 0,
        });
      }
    }

    res.render("dashboard/ads", {
      title: "House Ads Analytics | CampusNotes Dashboard",
      currUser: req.user,
      range,
      summary,
      byAd,
      byPage,
      byDevice,
      dailySeries,
    });
  } catch (err) {
    console.error("Dashboard Ads Error:", err);
    res.status(500).send("Failed to load ads analytics");
  }
});

router.get("/tools", async (req, res) => {
  if (!req.user || !req.user.roles || !req.user.roles.isDev) {
    return res.status(404).send("Not Found");
  }
  try {
    const stats = await ToolUsage.find({}).sort({ uses: -1, views: -1 }).lean();
    res.render("dashboard/tools", {
      title: "Tools Analytics | CampusNotes Dashboard",
      currUser: req.user,
      stats,
    });
  } catch (err) {
    console.error("Dashboard Tools Error:", err);
    res.status(500).send("Failed to load tools analytics");
  }
});

router.get("/", isLoggedIn, isModerator, async (req, res) => {

  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    console.log("Admin Dashboard Route Hit - Fetching Data...");


    const [totalUsers, totalNotes, totalDownloadsAgg, fiveLastUsers, topNotes] = await Promise.all([
      User.countDocuments(),
      Note.countDocuments(),
      Note.aggregate([{ $group: { _id: null, total: { $sum: "$downloadCount" } } }]),
      User.find().sort({ createdAt: -1 }).limit(5).lean(),
      Note.find({}).sort({ downloadCount: -1 }).limit(12).select("title course downloadCount").lean()
    ]);


    const totalDownloads = totalDownloadsAgg[0]?.total || 0;
    const downloadsLast7Days = await DownloadLog.countDocuments({ downloadedAt: { $gte: sevenDaysAgo } });

    const totalUniqueDownloads = await DownloadLog.countDocuments();
    const uniqueSessions = (await DownloadLog.distinct("downloaderId")).length;
    const uniqueIps = (await DownloadLog.distinct("ip")).length;


    const LastDownloads = await DownloadLog.find()
      .populate("note")
      .sort({ downloadedAt: -1 })
      .limit(10);

    const newSignups = await User.countDocuments({ createdAt: { $gte: sevenDaysAgo } });
    const verifiedUsers = await User.countDocuments({ "verification.verified": true });
    const unverifiedUsers = totalUsers - verifiedUsers;
    const topContributors = await User.aggregate([
      { $project: { name: 1, username: 1, avatar: 1, notesCount: { $size: "$notes" } } },
      { $sort: { notesCount: -1 } },
      { $limit: 3 }
    ]);

    const notesPendingVerification = await Note.countDocuments(require('../services/ingestion/noteVisibility').pendingNotes());
    const newNoteUploads = await Note.countDocuments({ createdAt: { $gte: sevenDaysAgo } });

    const courseWise = await Note.aggregate([
      { $group: { _id: "$course", notes: { $sum: 1 } } },
      { $sort: { notes: -1 } },
    ]);

    const dailyDownloads = await DownloadLog.aggregate([
      { $match: { downloadedAt: { $gte: sevenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$downloadedAt", timezone: "+05:30" } },
          count: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]);

    const last7DaysData = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      const record = dailyDownloads.find(r => r._id === dateStr);
      last7DaysData.push({ date: dateStr, count: record ? record.count : 0 });
    }

    res.render("admin/adminDashboard", {
      totalUsers,
      totalNotes,
      totalDownloads,
      downloadsLast7Days,
      totalUniqueDownloads,
      uniqueSessions,
      uniqueIps,
      newSignups,
      verifiedUsers,
      unverifiedUsers,
      topContributors,
      notesPendingVerification,
      newNoteUploads,
      topNotes,
      courseWise,
      fiveLastUsers,
      LastDownloads,
      last7DaysData,
      emailStatus: await emailLimiter.getStatus()
    });
  } catch (err) {
    console.error("Admin Dashboard Error:", err);
    res.status(500).send("Server Error");
  }
});

router.get("/api/analytics", isLoggedIn, isModerator, async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    let dateFilter = {};
    let dateFilterNotes = {};
    let dateFilterDownloads = {};
    
    if (startDate || endDate) {
      const startDay = startDate ? String(startDate).slice(0, 10) : null;
      const endDay = endDate ? String(endDate).slice(0, 10) : null;
      const start = startDay ? new Date(`${startDay}T00:00:00.000+05:30`) : new Date(0);
      const end = endDay ? new Date(`${endDay}T23:59:59.999+05:30`) : new Date();
      
      dateFilter = { createdAt: { $gte: start, $lte: end } };
      dateFilterNotes = { createdAt: { $gte: start, $lte: end } };
      dateFilterDownloads = { downloadedAt: { $gte: start, $lte: end } };
    }

    const [
      totalUsers,
      totalNotes,
      totalDownloadsAgg,
      newSignups,
      newNoteUploads,
      verifiedUsers,
      notesPendingVerification,
      courseWise,
      dailyDownloads,
      trafficSources,
      topNotes,
      fiveLastUsers,
      LastDownloads,
      totalUniqueDownloadsAgg,
      uniqueSessions,
      uniqueIps,
      topContributors
    ] = await Promise.all([
      User.countDocuments(dateFilter),
      Note.countDocuments(dateFilterNotes),
      Note.aggregate([
        { $match: dateFilterNotes },
        { $group: { _id: null, total: { $sum: "$downloadCount" } } }
      ]),
      User.countDocuments(dateFilter),
      Note.countDocuments(dateFilterNotes),
      User.countDocuments({ ...dateFilter, "verification.verified": true }),
      Note.countDocuments({ ...dateFilterNotes, ...require('../services/ingestion/noteVisibility').pendingNotes() }),
      Note.aggregate([
        { $match: dateFilterNotes },
        { $group: { _id: "$course", notes: { $sum: 1 } } },
        { $sort: { notes: -1 } },
      ]),
      DownloadLog.aggregate([
        { $match: dateFilterDownloads },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m-%d", date: "$downloadedAt", timezone: "+05:30" } },
            count: { $sum: 1 }
          }
        },
        { $sort: { _id: 1 } }
      ]),
      DownloadLog.aggregate([
        { $match: dateFilterDownloads },
        { $group: { _id: "$source", count: { $sum: 1 } } },
        { $sort: { count: -1 } }
      ]),
      Note.find({}).sort({ downloadCount: -1 }).limit(10).select("title course downloadCount").lean(),
      User.find(dateFilter).sort({ createdAt: -1 }).limit(5).lean(),
      DownloadLog.find(dateFilterDownloads).populate("note").sort({ downloadedAt: -1 }).limit(10).lean(),
      DownloadLog.countDocuments(dateFilterDownloads),
      DownloadLog.distinct("downloaderId", dateFilterDownloads),
      DownloadLog.distinct("ip", dateFilterDownloads),
      User.aggregate([
        { $match: dateFilter },
        { $project: { name: 1, username: 1, avatar: 1, notesCount: { $size: { $ifNull: ["$notes", []] } } } },
        { $sort: { notesCount: -1 } },
        { $limit: 3 }
      ])
    ]);

    res.json({
      success: true,
      data: {
        totalUsers,
        totalNotes,
        totalDownloads: totalDownloadsAgg[0]?.total || 0,
        newSignups,
        newNoteUploads,
        verifiedUsers,
        unverifiedUsers: totalUsers - verifiedUsers,
        notesPendingVerification,
        courseWise,
        dailyDownloads,
        trafficSources,
        topNotes,
        fiveLastUsers,
        LastDownloads,
        totalUniqueDownloads: totalUniqueDownloadsAgg,
        uniqueSessions: uniqueSessions.length,
        uniqueIps: uniqueIps.length,
        topContributors
      }
    });

  } catch (err) {
    console.error("Analytics API Error:", err);
    res.status(500).json({ success: false, error: "Failed to fetch analytics data" });
  }
});

router.get("/users", isLoggedIn, isModerator, async (req, res) => {
  try {
    const { q } = req.query;
    const page = parseInt(req.query.page) || 1;
    const limit = 20;
    const skip = (page - 1) * limit;

    let filter = {};
    if (q) {
      filter = {
        $or: [
          { username: { $regex: q, $options: 'i' } },
          { name: { $regex: q, $options: 'i' } },
          { email: { $regex: q, $options: 'i' } }
        ]
      };
    }

    const [users, totalUsers] = await Promise.all([
      User.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter)
    ]);

    const totalPages = Math.ceil(totalUsers / limit);

    res.render("admin/manageUsers", {
      title: "Manage Users | CampusNotes",
      users,
      currentPage: page,
      totalPages,
      query: q || ""
    });
  } catch (err) {
    console.error(err);
    req.flash("error", "Error loading users");
    res.redirect("/dashboard");
  }
});

router.post("/users/:id/toggle-block", isLoggedIn, isModerator, async (req, res) => {
  try {
    const { id } = req.params;
    const user = await User.findById(id);
    
    if (!user) {
      req.flash("error", "User not found");
      return res.redirect("back");
    }

    if (user._id.toString() === req.user._id.toString()) {
      req.flash("error", "You cannot block yourself.");
      return res.redirect("back");
    }

    user.isBlocked = !user.isBlocked;
    await user.save();

    req.flash("success", `User ${user.isBlocked ? 'blocked' : 'unblocked'} successfully.`);
    res.redirect("back");
  } catch (err) {
    console.error(err);
    req.flash("error", "Something went wrong.");
    res.redirect("back");
  }
});

router.get("/bulk-invite", isLoggedIn, isModerator, async (req, res) => {
  res.render("admin/bulkInvite", {
    title: "Bulk Invite | CampusNotes",
    success: req.flash("success"),
    error: req.flash("error")
  });
});

router.post("/bulk-invite", isLoggedIn, isModerator, async (req, res) => {
  try {
    const { studentData } = req.body;
    if (!studentData) {
      req.flash("error", "No data provided.");
      return res.redirect("back");
    }

    const lines = studentData.split("\n").filter(l => l.trim().length > 0);
    const students = lines.map(line => {
      const parts = line.split(",").map(p => p.trim());
      if (parts.length >= 2) {
        return { name: parts[0], email: parts[1] };
      } else if (parts.length === 1 && parts[0].includes("@")) {
        return { name: "Student", email: parts[0] };
      }
      return null;
    }).filter(s => s !== null);

    if (students.length === 0) {
      req.flash("error", "Invalid data format. Please use 'Name, Email' format.");
      return res.redirect("back");
    }

    const [totalUsers, totalNotes, totalDownloadsAgg] = await Promise.all([
      User.countDocuments(),
      Note.countDocuments(),
      Note.aggregate([{ $group: { _id: null, total: { $sum: "$downloadCount" } } }])
    ]);

    const stats = {
      totalUsers: totalUsers || 0,
      totalNotes: totalNotes || 0,
      totalDownloads: totalDownloadsAgg[0]?.total || 0
    };

    await queueInvitationEmails(students, stats);

    req.flash("success", `Successfully queued invitations for ${students.length} students!`);
    res.redirect("back");
  } catch (err) {
    console.error("Bulk Invite Error:", err);
    req.flash("error", "Failed to queue invitations. Please check server logs.");
    res.redirect("back");
  }
});

// Moves note files to protected delivery, the same work as scripts/protect-files.js.
const { pendingFiles, moveFiles } = require("../services/protectFiles");
const FILE_BATCHES = [1, 25];
let movingFiles = false;

function requireDev(req, res, next) {
  res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });
  const roles = req.user?.roles;
  if (!req.user || req.user.isBlocked || !(roles?.isDev || roles?.isAdmin)) return res.sendStatus(403);
  next();
}

router.get("/files", requireDev, async (req, res) => {
  try {
    if (!req.session.filesCsrf) req.session.filesCsrf = randomBytes(32).toString("hex");
    const [publicFiles, protectedFiles] = await Promise.all([
      pendingFiles(Note),
      pendingFiles(Note, { rollback: true }),
    ]);
    const result = req.session.filesResult;
    delete req.session.filesResult;
    res.render("admin/protectFiles", {
      title: "Protect Files | Admin",
      publicCount: publicFiles.length,
      protectedCount: protectedFiles.length,
      result,
      csrf: req.session.filesCsrf,
      showAds: false,
    });
  } catch (err) {
    console.error("Protect files page error:", err.message);
    res.status(500).send("Could not load file status");
  }
});

router.post("/files", requireDev, async (req, res) => {
  const { _csrf, action, limit } = req.body || {};
  if (!req.session.filesCsrf || _csrf !== req.session.filesCsrf) return res.sendStatus(403);
  const batch = Number(limit);
  if (!["protect", "rollback"].includes(action) || !FILE_BATCHES.includes(batch)) return res.sendStatus(400);
  if (movingFiles) {
    req.flash("error", "A move is already running. Wait for it to finish.");
    return res.redirect(303, "/dashboard/files");
  }
  movingFiles = true;
  try {
    const rollback = action === "rollback";
    const files = await pendingFiles(Note, { rollback });
    req.session.filesResult = { rollback, items: await moveFiles(Note, files, { rollback, limit: batch }) };
  } catch (err) {
    console.error("Protect files error:", err.message);
    req.flash("error", "Could not move files. Check the server logs.");
  } finally {
    movingFiles = false;
  }
  res.redirect(303, "/dashboard/files");
});

module.exports = router;