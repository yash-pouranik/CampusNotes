const express = require("express");
const mongoose = require("mongoose")
const router = express.Router();
const Note = require("../models/note");
const Subject = require("../models/subject")
const DownloadLog = require("../models/downloadLog");
const {publicNotes,isImported,canReview,canReviewImport,pendingNotes}=require("../services/ingestion/noteVisibility");
const { publicAttribution } = require("../services/ingestion/provenance");
const { isLoggedIn, isModerator, checkAccess } = require("../middlewares");
const { sendVerificationMail } = require("../config/mailer");
const { cloudinary, getNextAccount, accounts } = require("../config/cloud");


const { marked } = require('marked');
const { createNoteSlug } = require('../utils/slugify');
const axios = require("axios");
const { parseAsset, credentials, readableUrl, issueToken, validToken, rateLimit, moveNoteFile } = require("../services/fileAccess");
const fileLimit = rateLimit();
const { allowFile, limits } = require("../services/downloadQuota");

// Helper to find note by ObjectId or Slug
async function findNoteByIdentifier(identifier, populateQuery = "", onlyPublic = false) {
  let query;
  if (mongoose.Types.ObjectId.isValid(identifier)) {
    query = onlyPublic ? Note.findOne({_id:identifier,...publicNotes()}) : Note.findById(identifier);
  } else {
    query = Note.findOne({ slug: identifier,...(onlyPublic?publicNotes():{}) });
  }
  if (populateQuery) {
    query = query.populate(populateQuery);
  }
  return await query;
}

const {PLACEHOLDER}=require('../services/ingestion/descriptionHandoff');
const {issueIntent,verifyCommunityUpload}=require('../services/ingestion/communityUpload');
router.get("/api/upload-signature", isLoggedIn, (req, res) => {
  res.set('Cache-Control','private, no-store');
  try {
    const result=issueIntent(req.user,getNextAccount());
    req.session.communityUploadIntent=result.intent;
    return res.json(result.payload);
  }catch{return res.status(403).json({error:'Upload signature unavailable'});}
});


router.get("/upload", isLoggedIn, async (req, res) => {
  if (!req.user.verification?.verified && !canReview(req.user)) {
    req.flash("error", 'You are not verified! Verify <a href="/verify">here</a>');
    return res.redirect("/explore");
  }

  try {
    const subjects = await Subject.find().sort({ name: 1 });
    const courses = [
      "B.Tech CSE",
      "B.Tech IT",
      "B.Tech ECE",
      "B.Tech ME",
      "MBA",
      "BBA",
      "MCA",
      "BCA"
    ];

    const semester = [
      "I",
      "II",
      "III",
      "IV",
      "V",
      "VI",
      "VII",
      "VIII",
      "IX",
      "X"
    ]

    res.render("notes/upload", {
      title: "Upload Notes",
      subjects,
      courses,
      semester,
      "process.env.CLOUD_NAME": process.env.CLOUD_NAME,
      "process.env.CLOUD_API_KEY": process.env.CLOUD_API_KEY
    });
  } catch (err) {
    console.error(err);
    req.flash("error", "Could not load subjects");
    res.redirect("/explore");
  }
});


router.post("/upload", isLoggedIn, checkAccess, async (req, res) => {
  try {
    const { title, subject, course, visibility, newSubject, semester, fileUrl, contributorConsent } = req.body;

    if (!fileUrl) {
      return res.status(400).json({ success: false, error: "File URL is missing." });
    }

    const asset=await verifyCommunityUpload({user:req.user,intent:req.session.communityUploadIntent,fileUrl,consent:contributorConsent,accounts});
    let subjectId;
    if (subject === "other" && newSubject) {
      let created = await Subject.findOneAndUpdate(
        { name: newSubject.trim() },
        { name: newSubject.trim() },
        { new: true, upsert: true }
      );
      subjectId = created._id;
    } else {
      subjectId = subject;
    }

    const copied = await Note.find({ title: title });

    if (copied.length < 1) {
      let slug = createNoteSlug(title, course, semester);
      const existingSlug = await Note.findOne({ slug });
      if (existingSlug) {
        slug = `${slug}-${Date.now().toString().slice(-4)}`;
      }

      const note = new Note({
        title,
        slug,
        description: PLACEHOLDER,
        subject: subjectId,
        course,
        semester,
        fileUrl: asset.fileUrl,
        communityAssetKey: asset.assetKey,
        uploadedBy: req.user._id,
        status: "pending",
        fingerprints: { bytes: asset.bytes },
        provenance: { origin: "user_upload", rightsStatus: "verified", licenseId: "CampusNotes contributor permission v1", consentVersion: asset.consentVersion, consentedAt: asset.consentedAt },
      });
      await note.save();
      delete req.session.communityUploadIntent;
      if(process.env.INGESTION_COMMUNITY_FINGERPRINT_ENABLED==='true'){
        const {enqueueFingerprint}=require('../queues/contentIngestion.queue');
        // Save succeeds even if Redis is unavailable; resumable backfill picks up missing hashes.
        enqueueFingerprint(String(note._id)).catch(()=>console.warn('Community fingerprint dispatch failed'));
      }

      try {
          const { addDescriptionJob } = require('../queues/description.queue');
          if(process.env.INGESTION_COMMUNITY_FINGERPRINT_ENABLED!=='true')await addDescriptionJob(note._id);
      } catch (qErr) {
          console.error("Queue dispatch error:", qErr);
      }

      res.json({ success: true, redirectUrl: "/explore" });
    } else {
      res.status(409).json({ success: false, error: "A note with this title already exists." });
    }

  } catch (err) {
    if(err?.code===11000)return res.status(409).json({success:false,error:"Note or upload already exists."});
    if(typeof err?.code==="string"&&/^(UPLOAD_|CONTRIBUTOR_|CLOUD_)/.test(err.code))return res.status(400).json({success:false,error:"Upload could not be verified. Check permissions, PDF size and contributor consent, then retry."});
    res.status(500).json({ success: false, error: "Something went wrong while saving the note." });
  }
});


router.get("/most-downloaded", async (req, res) => {
  try {
    const notes = await Note.find({ downloadCount: { $gt: 0 },...publicNotes() })
      .sort({ downloadCount: -1 })
      .populate("subject uploadedBy")
      .lean()
      .limit(80);

    res.render("notes/mostDownloaded", { notes, title: "Most Downloaded Notes | CampusNotes" });
  } catch (err) {
    console.error(err);
    req.flash("error", "Something went wrong")
    res.redirect("/explore");
  }
});


router.get("/notes/:nid", async (req, res) => {
  try {
    const { nid } = req.params;
    let file = null;

    // 1. If accessed via MongoDB ObjectId, perform a 301 Permanent Redirect to the slug URL for SEO
    if (mongoose.Types.ObjectId.isValid(nid)) {
      file = await Note.findOne({_id:nid,...publicNotes()})
        .populate("subject", "name")
        .populate("uploadedBy", "username name roles verification");

      if (file) {
        if (!file.slug) {
          file.slug = createNoteSlug(file.title, file.course, file.semester);
          await file.save();
        }
        return res.redirect(301, `/notes/${file.slug}`);
      }
    }

    // 2. Fetch note by slug
    if (!file) {
      file = await Note.findOne({ slug: nid,...publicNotes() })
        .populate("subject", "name")
        .populate("uploadedBy", "username name roles verification");
    }

    if (!file) {
      req.flash("error", "Note doesn't exist!");
      return res.redirect("/explore");
    }

    const subId = file.subject ? file.subject._id : null;
    const fileSemester = file.semester;

    const subjectNotes = subId ? await Note.find({ subject: subId, _id: { $ne: file._id },...publicNotes() })
      .populate("subject", "name")
      .populate("uploadedBy", "username name roles verification")
      .sort({ createdAt: -1 })
      .limit(6) : [];

    const semNotes = fileSemester ? await Note.find({ semester: fileSemester, _id: { $ne: file._id },...publicNotes() })
      .populate("subject", "name")
      .populate("uploadedBy", "username name roles verification")
      .sort({ createdAt: -1 })
      .limit(6) : [];

    // Parse Markdown description to clean Server-Side Rendered HTML for Googlebot
    const descriptionHtml = file.description ? (isImported(file) ? String(file.description).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;") : marked.parse(file.description)) : "";

    // Generate Schema.org JSON-LD structured data for Google Rich Results
    const schemaData = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "LearningResource",
          "@id": `https://campusnotes.bitbros.in/notes/${file.slug || file._id}#learningresource`,
          "name": file.title,
          "description": file.description ? file.description.slice(0, 200).replace(/[*#]/g, '') : `${file.title} study notes and PDF for ${file.course}`,
          "educationalLevel": file.course,
          "learningResourceType": ["Study Notes", "Exam Questions", "Revision Notes"],
          "educationalUse": "Study and Exam Preparation",
          "inLanguage": "en",
          "provider": {
            "@type": "Organization",
            "name": "CampusNotes",
            "url": "https://campusnotes.bitbros.in"
          },
          "author": {
            "@type": "Person",
            "name": file.uploadedBy?.name || file.uploadedBy?.username || "CampusNotes Student"
          },
          "datePublished": file.createdAt ? new Date(file.createdAt).toISOString() : new Date().toISOString(),
          "dateModified": file.updatedAt ? new Date(file.updatedAt).toISOString() : new Date().toISOString()
        },
        {
          "@type": "BreadcrumbList",
          "itemListElement": [
            {
              "@type": "ListItem",
              "position": 1,
              "name": "Home",
              "item": "https://campusnotes.bitbros.in"
            },
            {
              "@type": "ListItem",
              "position": 2,
              "name": "Explore Notes",
              "item": "https://campusnotes.bitbros.in/explore"
            },
            {
              "@type": "ListItem",
              "position": 3,
              "name": file.course || "Courses",
              "item": `https://campusnotes.bitbros.in/explore?course=${encodeURIComponent(file.course || '')}`
            },
            {
              "@type": "ListItem",
              "position": 4,
              "name": file.title,
              "item": `https://campusnotes.bitbros.in/notes/${file.slug || file._id}`
            }
          ]
        }
      ]
    };

    const fileToken = issueToken(String(file._id), visitorId(req, res));
    res.set("Cache-Control", "private, no-store");

    res.render("notes/eachNote", {
      note: file,
      fileToken,
      freeDownloads: limits().visitor,
      attribution: publicAttribution(file.provenance),
      descriptionHtml,
      schemaData: JSON.stringify(schemaData).replace(/</g, "\\u003c"),
      subjectNotes,
      semNotes,
      title: `${file.title} | ${file.subject?.name ? file.subject.name + ' - ' : ''}${file.course || 'SVVV'} Notes & PYQs - CampusNotes`,
      description: file.description ? file.description.slice(0, 160).replace(/[*#\n]/g, ' ') : `Download verified study notes and PDF for ${file.title} (${file.course} Sem ${file.semester}) at SVVV & RGPV on CampusNotes.`,
      currentUrl: `https://campusnotes.bitbros.in/notes/${file.slug || file._id}`
    });
  } catch (e) {
    console.error(e);
    req.flash("error", "Server Error")
    res.status(500).redirect("/explore");
  }
});

function visitorId(req, res) {
  let id = req.cookies.downloaderId;
  if (!id) {
    id = new mongoose.Types.ObjectId().toString();
    res.cookie("downloaderId", id, {
      maxAge: 365 * 24 * 60 * 60 * 1000,
      httpOnly: true,
      sameSite: "lax",
    });
    req.cookies.downloaderId = id;
  }
  return id;
}

// A file link works for 10 minutes and only in the browser that opened the note page.
// Copied or hotlinked links land on the note page instead of the file.
async function noteForFileRequest(req, res) {
  res.set({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });
  const note = await findNoteByIdentifier(req.params.nid, "", true);
  if (!note || !note.fileUrl) {
    res.status(404).send("Note not found");
    return null;
  }
  if (!validToken(req.query.t, String(note._id), req.cookies.downloaderId)) {
    res.redirect(302, `/notes/${note.slug || note._id}`);
    return null;
  }
  return note;
}

// Preview and download share one daily allowance, since both hand over the whole file.
async function withinQuota(req, res, note, { preview = false } = {}) {
  if (await allowFile(req, String(note._id))) return true;
  const page = `/notes/${note.slug || note._id}`;
  const message = req.user
    ? "You have reached today's download limit. Please come back tomorrow."
    : `You have used today's ${limits().visitor} free downloads. Log in to get more.`;
  if (!req.user) res.cookie("returnTo", page, { maxAge: 15 * 60 * 1000, httpOnly: true, sameSite: "lax" });
  if (preview) {
    // Shown inside the preview frame, so the login link has to open the whole window.
    const link = req.user ? "" : ' <a href="/login-n" target="_top">Log in</a>';
    res.status(429).type("html").send(`<body style="background:#111;color:#eee;font-family:sans-serif;text-align:center;padding:64px 16px">${message}${link}</body>`);
  } else {
    req.flash("error", message);
    res.redirect(302, req.user ? page : "/login-n");
  }
  return false;
}

router.get("/notes/:nid/preview", fileLimit, async (req, res) => {
  try {
    const note = await noteForFileRequest(req, res);
    if (!note) return;
    const asset = parseAsset(note.fileUrl);
    if (!asset) return res.status(404).send("Preview not available");
    const name = asset.encodedPath.toLowerCase();
    const type = name.endsWith(".pdf") ? "application/pdf" : /\.(jpe?g|png|gif|webp|avif)$/.exec(name)?.[1].replace("jpg", "jpeg");
    if (!type) return res.status(404).send("Preview not available");
    if (!(await withinQuota(req, res, note, { preview: true }))) return;

    // Listen before awaiting: the visitor may leave while Cloudinary is still answering.
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    const upstream = await axios.get(readableUrl(note.fileUrl), { responseType: "stream", timeout: 20000, signal: abort.signal });
    if (res.destroyed) return upstream.data.destroy();
    res.set("Content-Type", type.includes("/") ? type : `image/${type}`);
    res.set("Content-Disposition", "inline");
    if (upstream.headers["content-length"]) res.set("Content-Length", upstream.headers["content-length"]);
    upstream.data.on("error", () => res.destroy());
    res.on("close", () => upstream.data.destroy());
    upstream.data.pipe(res);
  } catch (err) {
    if (res.destroyed) return;
    console.error("Preview error:", err.message);
    return res.status(502).send("Preview is not available right now");
  }
});

router.get("/notes/:nid/download", fileLimit, async (req, res) => {
  try {
    const note = await noteForFileRequest(req, res);
    if (!note) return;
    if (!(await withinQuota(req, res, note))) return;

    const counted=await Note.updateOne({_id:note._id,...publicNotes()},{$inc:{downloadCount:1}});
    if(counted.matchedCount!==1)return res.status(404).send("Note not found");

    const downloaderId = req.cookies.downloaderId;

    const ip = req.headers["x-forwarded-for"] || req.socket.remoteAddress;

    const existingLog = await DownloadLog.findOne({
      note: note._id,
      downloaderId: downloaderId,
    });

    if (!existingLog) {
      await DownloadLog.create({
        note: note._id,
        downloaderId,
        ip,
        source: req.cookies.utm_source || "Direct"
      });
    }

    // Protected files get a new signed URL that expires in 60 seconds.
    return res.redirect(readableUrl(note.fileUrl, { attachment: true }));
  } catch (err) {
    console.error(err);
    return res.status(500).send("Something went wrong");
  }
});


router.get("/explore", async (req, res) => {
  try {
    console.time("/explore")
    const { q, course, semester, visibility } = req.query;

    let filter = publicNotes();

    if (q) {
      filter.$text = { $search: q };
    }
    if (course && course !== "all") {
      filter.course = course;
    }
    if (semester && semester !== "all") {
      filter.semester = semester;
    }
    if (visibility && visibility !== "all") {
      filter.visibility = visibility;
    }

    const page = parseInt(req.query.page) || 1;
    const limit = 20;
    const skip = (page - 1) * limit;

    console.time("Explore-db");
    const [notes, totalNotes] = await Promise.all([
      Note.find(filter, q ? { score: { $meta: "textScore" } } : {})
        .select("title slug description subject uploadedBy course semester createdAt downloadCount")
        .populate("subject", "name")
        .populate("uploadedBy", "username name avatar roles verification")
        .sort(q ? { score: { $meta: "textScore" } } : { createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      Note.countDocuments(filter)
    ]);
    console.timeEnd("Explore-db");
    const totalPages = Math.ceil(totalNotes / limit);

    if (req.xhr || req.headers.accept.indexOf('json') > -1) {
      return res.json({
        notes,
        currentPage: page,
        totalPages
      });
    }

    let pageTitle = "Explore SVVV & RGPV Notes, Study Materials & PYQs | CampusNotes";
    let pageDesc = "Browse and download free verified handwritten notes, previous year question papers (PYQs), and unit-wise exam notes for SVVV, RGPV, B.Tech CSE, IT, MBA, MCA, and BCA.";

    if (q) {
      pageTitle = `"${q}" - Notes & Study Material | CampusNotes`;
      pageDesc = `Download free study materials, unit notes, and PYQ question papers for "${q}" on CampusNotes.`;
    } else if (course && course !== "all") {
      pageTitle = `${course} Notes & PYQs ${semester && semester !== "all" ? 'Sem ' + semester : ''} | SVVV & RGPV - CampusNotes`;
      pageDesc = `Download free verified notes, assignments, and exam preparation resources for ${course} ${semester && semester !== "all" ? 'Semester ' + semester : ''} students.`;
    }

    console.timeEnd("/explore");
    console.time("ejs-render")
    const isFilteredExplore = Boolean(
      (q && q.trim()) ||
      (course && course !== "all") ||
      (semester && semester !== "all")
    );

    res.render("notes/explore", {
      notes,
      query: q,
      course,
      semester,
      visibility,
      currentPage: page,
      totalPages,
      title: pageTitle,
      description: pageDesc,
      currentUrl: "https://campusnotes.bitbros.in/explore",
      robots: isFilteredExplore ? "noindex,follow" : "index,follow",
    });
    console.timeEnd("ejs-render");
  } catch (err) {
    console.error("❌ Explore Error:", err);
    res.status(500).send("Server error while fetching notes.");
  }
});


router.get("/notes/:nid/edit", isLoggedIn, checkAccess, async (req, res) => {
  try {
    const file = await findNoteByIdentifier(req.params.nid, "uploadedBy subject");

    if (!file) {
      req.flash("error", "Note doesn't exist!");
      return res.redirect("/explore");
    }

    if (isImported(file) || file.status === "rejected") return res.sendStatus(403);
    const noteId = file.slug || file._id;

    const isOwner = file.uploadedBy._id.toString() === req.user._id.toString();
    const isModerator = req.user.roles?.isModerator;
    const isDev = req.user.roles?.isDev;

    if (!isOwner && !isModerator && !isDev) {
      req.flash("error", "You are not authorized to do this");
      return res.redirect(`/notes/${noteId}`);
    }

    const subjects = await Subject.find().sort({ name: 1 });
    const courses = [
      "B.Tech CSE",
      "B.Tech IT",
      "B.Tech ECE",
      "B.Tech ME",
      "MBA",
      "BBA",
      "MCA",
      "BCA"
    ];

    const semester = [
      "I",
      "II",
      "III",
      "IV",
      "V",
      "VI",
      "VII",
      "VIII",
      "IX",
      "X"
    ];

    res.render("notes/editNote", {
      note: file,
      subjects,
      courses,
      semester,
      title: `${file.title} | campusnotes`
    });
  } catch (e) {
    console.error(e);
    req.flash("error", "Some error at our end.");
    return res.status(500).redirect("/explore");
  }
});


router.put('/notes/:id', isLoggedIn, checkAccess, async (req, res) => {
  try {
    const note = await findNoteByIdentifier(req.params.id, "uploadedBy");

    if (!note) {
      req.flash("error", "Note not found");
      return res.redirect("/explore");
    }

    if (isImported(note) || note.status === "rejected") return res.sendStatus(403);
    const isOwner = note.uploadedBy._id.toString() === req.user._id.toString();
    const isModerator = req.user.roles?.isModerator;
    const isDev = req.user.roles?.isDev;

    if (!isOwner && !isModerator && !isDev) {
      req.flash("error", "You are not authorized to edit this note");
      return res.redirect(`/notes/${note.slug || note._id}`);
    }

    if (!mongoose.Types.ObjectId.isValid(req.body.subject)) {
      req.flash("error", "Invalid subject selected");
      return res.redirect(`/notes/${note.slug || note._id}/edit`);
    }

    let updatedSlug = note.slug;
    if (req.body.title && req.body.title !== note.title) {
      updatedSlug = createNoteSlug(req.body.title, req.body.course || note.course, req.body.semester || note.semester);
    }

    await Note.findByIdAndUpdate(note._id, {
      title: req.body.title,
      slug: updatedSlug,
      description: req.body.description,
      tags: req.body.tags ? req.body.tags.split(',').map(t => t.trim()) : [],
      subject: req.body.subject,
      course: req.body.course
    });

    req.flash("success", "Note updated successfully");
    res.redirect(`/notes/${updatedSlug || note._id}`);
  } catch (err) {
    console.error(err);
    req.flash("error", "Error updating note");
    res.redirect(`/explore`);
  }
});


router.delete("/notes/:id", isLoggedIn, checkAccess, async (req, res) => {
  try {
    const note = await findNoteByIdentifier(req.params.id);

    if (!note) {
      req.flash("error", "Note not found");
      return res.redirect("/explore");
    }

    if (isImported(note) || note.status === "rejected") return res.sendStatus(403);
    if (
      note.uploadedBy.toString() !== req.user._id.toString() &&
      !req.user.roles?.isModerator
    ) {
      req.flash("error", "You are not authorized to delete this note");
      return res.redirect(`/notes/${note.slug || note._id}`);
    }

    const asset = parseAsset(note.fileUrl);
    if (asset) {
      try {
        await cloudinary.uploader.destroy(asset.publicId, {
          ...credentials(asset.cloudName),
          resource_type: asset.resourceType,
          type: asset.type,
          invalidate: true,
        });
      } catch (cloudErr) {
        console.warn("Cloudinary delete error:", cloudErr.message);
      }
    }

    await mongoose.model("User").updateOne(
      { _id: note.uploadedBy },
      { $pull: { notes: note._id } }
    );

    await note.deleteOne();

    req.flash("success", "Note deleted successfully!");
    res.redirect("/explore");
  } catch (err) {
    console.error(err);
    req.flash("error", "Something went wrong while deleting");
    res.redirect("/explore");
  }
});


const reviewCsrf=require('../services/ingestion/reviewCsrf');
const {safeHttpUrl}=require('../services/ingestion/provenance');
router.get('/admin/verify-notes', reviewCsrf.requireReview, async (req,res) => {
  try {
    const query=pendingNotes();
    if(!canReviewImport(req.user))query['provenance.origin']={$ne:'imported'};
    const unverifiedNotes=await Note.find(query).populate('uploadedBy','username email roles').populate('subject','name').sort({createdAt:-1}).limit(100).lean();
    const previewUrls=Object.fromEntries(unverifiedNotes.map(n=>[String(n._id),safeHttpUrl(isImported(n)?n.provenance.originalFileUrl:readableUrl(n.fileUrl,{ttl:3600}))]));
    res.render('admin/verifyNotes',{title:'Verify Notes | Admin',unverifiedNotes,previewUrls,reviewCsrf:reviewCsrf.token(req),canReviewImports:canReviewImport(req.user),showAds:false});
  }catch{req.flash('error','Failed to load unverified notes');res.redirect('/explore');}
});
router.post('/admin/verify-notes', reviewCsrf.requireReview, async (req,res) => {
  if(!reviewCsrf.valid(req))return res.sendStatus(403);
  const {noteId,action}=req.body;
  if(!mongoose.isValidObjectId(noteId)||!['accept','reject'].includes(action))return res.sendStatus(400);
  try{
    const note=await Note.findOne({_id:noteId,...pendingNotes()}).lean();
    if(!note)return res.sendStatus(404);
    if(isImported(note)&&!canReviewImport(req.user))return res.sendStatus(403);
    if(isImported(note)&&action==='accept'){
      if(process.env.INGESTION_IMPORT_APPROVAL_ENABLED!=='true')throw new Error('APPROVAL_DISABLED');
      const {randomBytes}=require('node:crypto');
      const {enqueueApproval}=require('../queues/contentIngestion.queue');
      // Re-enqueue a queued intent using exactly the same token after uncertain dispatch.
      let token=note.moderation?.approvalToken;
      if(note.moderation?.approvalState!=='queued'){
        token=randomBytes(16).toString('hex');
        const result=await Note.updateOne({_id:noteId,status:'pending',isVerified:false,$or:[{'moderation.approvalState':{$exists:false}},{'moderation.approvalState':'failed'}]},{$set:{'moderation.approvalState':'queued','moderation.approvalToken':token,'moderation.reviewerId':req.user._id,'moderation.requestedAt':new Date()},$unset:{'moderation.errorCode':1}});
        if(result.modifiedCount!==1)throw new Error('APPROVAL_BUSY');
      }
      if(!/^[a-f0-9]{32}$/.test(token))throw new Error('APPROVAL_TOKEN_INVALID');
      let timer;
      try{await Promise.race([enqueueApproval(String(note._id),token),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('QUEUE_TIMEOUT')),5000);})]);}finally{clearTimeout(timer);}
      req.flash('success','Approval queued. Note stays hidden until revalidation and upload finish.');
      return res.redirect(303,'/admin/verify-notes');
    }
    const session=await mongoose.startSession();
    try{
      await session.withTransaction(async()=>{
        const filter={_id:noteId,...pendingNotes(),'moderation.approvalState':{$nin:['queued','processing','reconcile']}};
        const current=await Note.findOne(filter).session(session);
        if(!current)throw new Error('REVIEW_STATE_CHANGED');
        if(isImported(current)&&!canReviewImport(req.user))throw new Error('ACCESS_DENIED');
        if(action==='accept'&&!current.fileUrl)throw new Error('FILE_MISSING');
        if(action==='accept'&&process.env.INGESTION_COMMUNITY_FINGERPRINT_ENABLED==='true'&&!isImported(current)&&current.fingerprints?.scanState!=='passed')throw new Error('COMMUNITY_SCAN_REQUIRED');
        current.status=action==='accept'?'approved':'rejected';current.isVerified=action==='accept';
        current.moderation={reviewerId:req.user._id,reviewedAt:new Date(),reason:typeof req.body.reason==='string'?req.body.reason.trim().slice(0,500):undefined};
        await current.save({session});
        const User=mongoose.model('User');
        if(!isImported(current)){
          await User.updateOne({_id:current.uploadedBy},action==='accept'?{$addToSet:{notes:current._id}}:{$pull:{notes:current._id}},{session});
        }else{
          await mongoose.model('DiscoveryCandidate').updateOne({_id:current.importCandidateId,noteId:current._id},{$set:{status:'rejected'}},{session});
        }
      });
    }finally{await session.endSession();}
    if(action==='accept'&&!isImported(note)&&process.env.CLOUDINARY_PROTECT_FILES==='true'){
      // Approval stands if this fails; scripts/protect-files.js picks the file up later.
      try{await moveNoteFile(Note,note.fileUrl,'authenticated');}
      catch{console.warn('Could not protect approved file');}
    }
    // Rejected records retained; no automatic deletion of existing community assets.
    if(!isImported(note)){
      const uploader=await mongoose.model('User').findById(note.uploadedBy).select('email').lean();
      if(uploader?.email)Promise.resolve(sendVerificationMail(uploader.email,action==='accept'?'Accepted':'Rejected')).catch(()=>{});
    }
    req.flash('success',action==='accept'?'Note verified successfully':'Note rejected and retained privately');
  }catch{req.flash('error','Review not confirmed. Refresh status before retrying.');}
  return res.redirect(303,'/admin/verify-notes');
});


router.post("/notes/:nid/upvote", isLoggedIn, checkAccess, async (req, res) => {
  try {
    const note = await findNoteByIdentifier(req.params.nid, "", true);
    if (!note) return res.status(404).send("Note not found");

    const userId = req.user._id;

    const update=note.upvotes.includes(userId)?{$pull:{upvotes:userId}}:{$addToSet:{upvotes:userId}};
    const voted=await Note.updateOne({_id:note._id,...publicNotes()},update);
    if(voted.matchedCount!==1)return res.status(404).send("Note not found");
    res.redirect(`/notes/${note.slug || note._id}`);
  } catch (err) {
    console.error(err);
    res.status(500).send("Server error");
  }
});


module.exports = router;
