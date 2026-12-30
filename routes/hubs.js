const express = require("express");
const router = express.Router();
const Note = require("../models/note");
const Subject = require("../models/subject");
const { publicNotes } = require("../services/ingestion/noteVisibility");

const BASE_URL = "https://campusnotes.bitbros.in";

const HUBS = [
  {
    slug: "svvv-notes",
    shortTitle: "SVVV Notes",
    h1: "SVVV Notes, Study Materials & PYQs",
    title: "SVVV Notes & PYQs PDF Download | B.Tech, MBA, MCA, BCA - CampusNotes",
    description:
      "Download free verified SVVV Indore notes, handwritten unit-wise PDFs, lab files, and previous year question papers (PYQs) for B.Tech CSE, IT, MBA, BBA, MCA, and BCA.",
    keywords: "svvv notes, svvv pyqs, svvv indore study material, svvv btech notes pdf",
    intro:
      "Browse student-uploaded and verified study notes, exam-ready unit PDFs, and previous year question papers (PYQs) tailored for Shri Vaishnav Vidyapeeth Vishwavidyalaya (SVVV) courses.",
    query: { keyword: /svvv/i },
    faqs: [
      {
        q: "Are SVVV notes on CampusNotes free to download?",
        a: "Yes. All SVVV notes, handwritten PDFs, and PYQs on CampusNotes are 100% free with no hidden paywall.",
      },
      {
        q: "Which SVVV courses are covered?",
        a: "You can find study materials across B.Tech CSE, IT, ECE, ME, MBA, BBA, MCA, and BCA semesters.",
      },
    ],
  },
  {
    slug: "rgpv-notes",
    shortTitle: "RGPV Notes",
    h1: "RGPV Notes, Syllabus PDFs & PYQs",
    title: "RGPV Notes & PYQs PDF Download | B.Tech Engineering - CampusNotes",
    description:
      "Download free RGPV Bhopal engineering notes, unit-wise study materials, important questions, and previous year papers (PYQs) for B.Tech CSE, IT, ECE, ME, MCA, and MBA.",
    keywords: "rgpv notes, rgpv pyqs, rgpv btech notes pdf, rgpv syllabus notes",
    intro:
      "Get exam-focused unit-wise notes, handwritten PDFs, and previous year question papers (PYQs) useful for RGPV engineering and management semester exams.",
    query: { keyword: /rgpv/i },
    faqs: [
      {
        q: "Do these RGPV notes include previous year questions?",
        a: "Yes, many uploads include solved questions, important exam topics, and previous year question papers.",
      },
      {
        q: "Can I also use the CGPA calculator for RGPV?",
        a: "Yes, our free SGPA/CGPA to Percentage Calculator supports RGPV grading formulas directly in your browser.",
      },
    ],
  },
  {
    slug: "btech-cse-notes",
    shortTitle: "B.Tech CSE",
    h1: "B.Tech CSE Notes & PYQs (All Semesters)",
    title: "B.Tech CSE Notes & PYQs PDF | SVVV & RGPV - CampusNotes",
    description:
      "Download free B.Tech Computer Science (CSE) notes, DBMS, TOC, DSA, OS, Computer Networks PDFs, and semester-wise PYQs for SVVV and RGPV students.",
    keywords: "btech cse notes, cse pyqs pdf, computer science engineering notes, svvv cse notes, rgpv cse notes",
    intro:
      "All-semester B.Tech Computer Science & Engineering study material in one place — unit-wise handwritten notes, assignments, lab manuals, and previous year papers.",
    query: { course: "B.Tech CSE" },
    faqs: [
      {
        q: "Which B.Tech CSE semesters are available?",
        a: "Notes and PYQs are available across Semesters I to VIII, sorted by downloads and recency.",
      },
      {
        q: "Are the notes verified before appearing here?",
        a: "Yes, CampusNotes prioritizes moderator-verified uploads for accuracy and exam relevance.",
      },
    ],
  },
  {
    slug: "btech-it-notes",
    shortTitle: "B.Tech IT",
    h1: "B.Tech IT Notes & PYQs (All Semesters)",
    title: "B.Tech IT Notes & PYQs PDF | SVVV & RGPV - CampusNotes",
    description:
      "Download free B.Tech Information Technology (IT) notes, unit PDFs, and semester exam PYQs for SVVV and RGPV students.",
    keywords: "btech it notes, information technology notes pdf, svvv it notes, rgpv it notes",
    intro:
      "Find organized unit-wise B.Tech Information Technology notes, core CS fundamentals, and previous year question papers uploaded by students.",
    query: { course: "B.Tech IT" },
    faqs: [
      {
        q: "Can B.Tech IT students also use CSE subject notes?",
        a: "Yes, subjects like DBMS, OS, DSA, and Computer Networks overlap heavily between CSE and IT.",
      },
    ],
  },
  {
    slug: "btech-ece-notes",
    shortTitle: "B.Tech ECE",
    h1: "B.Tech ECE Notes & PYQs",
    title: "B.Tech ECE Notes & PYQs PDF | CampusNotes",
    description:
      "Download free B.Tech Electronics & Communication (ECE) notes, lecture PDFs, and semester PYQs for SVVV and RGPV students.",
    keywords: "btech ece notes, electronics engineering notes pdf, svvv ece notes, rgpv ece notes",
    intro:
      "Semester-wise B.Tech Electronics & Communication Engineering notes, circuit diagrams, and exam question papers.",
    query: { course: "B.Tech ECE" },
    faqs: [
      {
        q: "Can I request a missing ECE subject note?",
        a: "Yes, use the Request Notes page and contributors can upload the PDF for your semester.",
      },
    ],
  },
  {
    slug: "btech-me-notes",
    shortTitle: "B.Tech ME",
    h1: "B.Tech ME Notes & PYQs",
    title: "B.Tech Mechanical (ME) Notes & PYQs PDF | CampusNotes",
    description:
      "Download free B.Tech Mechanical Engineering (ME) notes, unit-wise PDFs, and exam question papers on CampusNotes.",
    keywords: "btech me notes, mechanical engineering notes pdf, rgpv me notes, svvv me notes",
    intro:
      "Study materials, lecture PDFs, and previous year papers for B.Tech Mechanical Engineering semesters.",
    query: { course: "B.Tech ME" },
    faqs: [
      {
        q: "Are PDFs downloadable without login?",
        a: "You can browse and preview all notes freely and download study PDFs quickly.",
      },
    ],
  },
  {
    slug: "mba-notes",
    shortTitle: "MBA Notes",
    h1: "MBA Notes, Case Studies & PYQs",
    title: "MBA Notes & PYQs PDF Download | SVVV & RGPV - CampusNotes",
    description:
      "Download free MBA semester notes, management PDFs, and previous year question papers (PYQs) for SVVV and RGPV students.",
    keywords: "mba notes pdf, mba pyqs, svvv mba notes, rgpv mba notes",
    intro:
      "Semester-wise MBA study notes, management frameworks, and exam question papers shared by students.",
    query: { course: "MBA" },
    faqs: [
      {
        q: "Are MBA notes sorted by semester?",
        a: "Yes, every note shows its semester and subject so you can revise quickly before exams.",
      },
    ],
  },
  {
    slug: "bba-notes",
    shortTitle: "BBA Notes",
    h1: "BBA Notes & PYQs PDF",
    title: "BBA Notes & PYQs PDF Download | CampusNotes",
    description:
      "Download free BBA unit-wise notes, study material PDFs, and previous year papers on CampusNotes.",
    keywords: "bba notes pdf, bba study material, bba pyqs, svvv bba notes",
    intro:
      "Clean, student-shared BBA notes and exam preparation PDFs covering core business and management subjects.",
    query: { course: "BBA" },
    faqs: [
      {
        q: "Is there any fee to access BBA notes?",
        a: "No, CampusNotes is completely free for students.",
      },
    ],
  },
  {
    slug: "mca-notes",
    shortTitle: "MCA Notes",
    h1: "MCA Notes & PYQs PDF",
    title: "MCA Notes & PYQs PDF Download | SVVV & RGPV - CampusNotes",
    description:
      "Download free MCA semester notes, programming PDFs, DBMS, OS, and previous year question papers for SVVV and RGPV.",
    keywords: "mca notes pdf, mca pyqs, svvv mca notes, rgpv mca notes",
    intro:
      "Core MCA computer applications notes, practical files, and exam-ready PYQ collections across semesters.",
    query: { course: "MCA" },
    faqs: [
      {
        q: "Can MCA students use B.Tech CSE notes too?",
        a: "Yes, core CS subjects like DBMS, OS, DSA, and Networking are shared and directly helpful.",
      },
    ],
  },
  {
    slug: "bca-notes",
    shortTitle: "BCA Notes",
    h1: "BCA Notes & PYQs PDF",
    title: "BCA Notes & PYQs PDF Download | CampusNotes",
    description:
      "Download free BCA semester notes, programming guides, and previous year question papers (PYQs) on CampusNotes.",
    keywords: "bca notes pdf, bca study material, bca pyqs, svvv bca notes",
    intro:
      "Unit-wise BCA notes, programming fundamentals, and solved exam resources for quick semester revision.",
    query: { course: "BCA" },
    faqs: [
      {
        q: "Do you have free tools for BCA assignments?",
        a: "Yes, check out our Assignment Front Page Generator, Images to PDF, and Resume Builder tools.",
      },
    ],
  },
  {
    slug: "dbms-notes-pyqs",
    shortTitle: "DBMS Notes",
    h1: "DBMS Notes & PYQs PDF",
    title: "DBMS Notes & PYQs PDF | Normalization, SQL, Transactions - CampusNotes",
    description:
      "Download free Database Management System (DBMS) handwritten notes, SQL, ER diagrams, normalization PDFs, and previous year question papers for B.Tech, MCA & BCA.",
    keywords: "dbms notes pdf, dbms pyqs, normalization notes, dbms handwritten notes, svvv dbms, rgpv dbms",
    intro:
      "Revise ER models, normalization (1NF–BCNF), SQL queries, transactions, concurrency control, and indexing with student-verified DBMS notes and PYQs.",
    query: { keyword: /\b(dbms|database)\b/i },
    faqs: [
      {
        q: "Which DBMS topics are most important for exams?",
        a: "ER diagrams, normalization up to BCNF, SQL joins, ACID properties, serializability, and B/B+ trees appear frequently in exams.",
      },
    ],
  },
  {
    slug: "toc-notes-pyqs",
    shortTitle: "TOC Notes",
    h1: "TOC (Theory of Computation) Notes & PYQs PDF",
    title: "TOC Notes & PYQs PDF | Theory of Computation - CampusNotes",
    description:
      "Download free Theory of Computation (TOC) notes, DFA/NFA, CFG, PDA, Turing Machine PDFs, and exam PYQs for SVVV and RGPV B.Tech CSE.",
    keywords: "toc notes pdf, theory of computation notes, toc pyqs, dfa nfa notes, rgpv toc, svvv toc",
    intro:
      "Master finite automata (DFA/NFA), regular expressions, context-free grammars (CFG), pushdown automata (PDA), and Turing machines with verified TOC notes.",
    query: { keyword: /\b(toc|theory of computation|automata|flat)\b/i },
    faqs: [
      {
        q: "Are numerical and diagram examples included in TOC notes?",
        a: "Yes, handwritten notes typically include step-by-step DFA/NFA conversions, CFG simplifications, and PDA diagrams.",
      },
    ],
  },
  {
    slug: "dsa-notes-pyqs",
    shortTitle: "DSA Notes",
    h1: "DSA & Data Structures Notes & PYQs PDF",
    title: "DSA Notes & PYQs PDF | Data Structures & Algorithms - CampusNotes",
    description:
      "Download free Data Structures and Algorithms (DSA) notes covering arrays, linked lists, stacks, queues, trees, graphs, sorting, and PYQs.",
    keywords: "dsa notes pdf, data structures notes, algorithms notes pdf, dsa pyqs",
    intro:
      "Prepare for both semester exams and coding interviews with structured Data Structures & Algorithms notes, complexity analysis, and PYQs.",
    query: { keyword: /\b(dsa|data structure|algorithm|ada|daa)\b/i },
    faqs: [
      {
        q: "Are these DSA notes useful for placements too?",
        a: "Yes, core topics like trees, graphs, dynamic programming, and time complexity directly help in technical interviews.",
      },
    ],
  },
  {
    slug: "os-notes-pyqs",
    shortTitle: "OS Notes",
    h1: "Operating Systems (OS) Notes & PYQs PDF",
    title: "Operating Systems (OS) Notes & PYQs PDF | CampusNotes",
    description:
      "Download free Operating Systems (OS) unit-wise notes covering CPU scheduling, deadlocks, paging, virtual memory, and previous year question papers.",
    keywords: "os notes pdf, operating system notes, os pyqs, deadlock paging notes",
    intro:
      "Exam-focused Operating Systems notes covering process scheduling, synchronization, deadlocks, memory management, paging, and file systems.",
    query: { keyword: /\b(operating system|os)\b/i },
    faqs: [
      {
        q: "Which OS numericals are asked in semester exams?",
        a: "CPU scheduling (FCFS, SJF, RR), Banker's algorithm, and page replacement algorithms (LRU, FIFO, Optimal) are top exam favorites.",
      },
    ],
  },
  {
    slug: "cn-notes-pyqs",
    shortTitle: "Computer Networks",
    h1: "Computer Networks (CN) Notes & PYQs PDF",
    title: "Computer Networks (CN) Notes & PYQs PDF | OSI, TCP/IP - CampusNotes",
    description:
      "Download free Computer Networks notes covering OSI model, TCP/IP, subnetting, routing algorithms, and previous year question papers.",
    keywords: "computer networks notes pdf, cn notes, cn pyqs, osi model notes, tcp ip notes",
    intro:
      "Unit-wise Computer Networks PDFs covering OSI & TCP/IP layers, framing, error control, IPv4 subnetting, routing, and application protocols.",
    query: { keyword: /\b(computer network|networking|cn)\b/i },
    faqs: [
      {
        q: "Do these CN notes help with subnetting and protocols?",
        a: "Yes, look for unit-wise PDFs covering IP addressing, subnetting, CRC, sliding window protocols, and routing.",
      },
    ],
  },
  {
    slug: "pyqs",
    shortTitle: "All PYQs",
    h1: "Previous Year Question Papers (PYQs)",
    title: "SVVV & RGPV PYQs PDF Download | Previous Year Question Papers - CampusNotes",
    description:
      "Download free previous year question papers (PYQs) for SVVV and RGPV B.Tech, MBA, BBA, MCA, and BCA semester exams.",
    keywords: "pyqs pdf, previous year question papers, svvv pyqs, rgpv pyqs, exam papers pdf",
    intro:
      "Practice smarter before exams with student-uploaded previous year question papers (PYQs), mid-sem papers, and solved exam guides.",
    query: { keyword: /\b(pyq|pyqs|question paper|previous year|past paper|mst)\b/i },
    faqs: [
      {
        q: "How should I use PYQs to score better?",
        a: "Focus on repeated topics from the last 3–5 papers, then revise those specific units from our verified PDF notes.",
      },
    ],
  },
];

const HUB_MAP = new Map(HUBS.map((h) => [h.slug, h]));

router.get("/hub", async (req, res) => {
  res.render("notes/hubIndex", {
    title: "Study Hubs — SVVV, RGPV, Courses & Subjects | CampusNotes",
    description:
      "Browse organized CampusNotes study hubs for SVVV, RGPV, B.Tech CSE/IT/ECE/ME, MBA, BBA, MCA, BCA, DBMS, TOC, DSA, OS, Computer Networks, and PYQs.",
    keywords: "campusnotes hubs, svvv notes, rgpv notes, btech notes, dbms toc dsa pyqs",
    currentUrl: `${BASE_URL}/hub`,
    hubs: HUBS,
  });
});

router.get("/hub/:slug", async (req, res) => {
  try {
    const hub = HUB_MAP.get(req.params.slug);
    if (!hub) {
      return res.status(404).render("errors/404", {
        title: "Hub Not Found | CampusNotes",
      });
    }

    const filter = publicNotes();
    if (hub.query.course) {
      filter.course = hub.query.course;
    } else if (hub.query.keyword) {
      const matchingSubjects = await Subject.find({ name: hub.query.keyword }).select("_id").lean();
      const subjectIds = matchingSubjects.map((s) => s._id);
      const orClauses = [
        { title: hub.query.keyword },
        { description: hub.query.keyword },
      ];
      if (subjectIds.length > 0) {
        orClauses.push({ subject: { $in: subjectIds } });
      }
      filter.$or = orClauses;
    }

    let notes = await Note.find(filter)
      .populate("subject", "name")
      .populate("uploadedBy", "name username avatar verification")
      .sort({ downloadCount: -1, createdAt: -1 })
      .limit(48)
      .lean();

    // If keyword-specific hub has no strict matches yet, show top verified notes so the page stays useful
    let isFallback = false;
    if (notes.length === 0 && !hub.query.course) {
      isFallback = true;
      notes = await Note.find(publicNotes())
        .populate("subject", "name")
        .populate("uploadedBy", "name username avatar verification")
        .sort({ downloadCount: -1, createdAt: -1 })
        .limit(12)
        .lean();
    }

    const faqSchema = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "BreadcrumbList",
          itemListElement: [
            { "@type": "ListItem", position: 1, name: "Home", item: `${BASE_URL}/` },
            { "@type": "ListItem", position: 2, name: "Study Hubs", item: `${BASE_URL}/hub` },
            { "@type": "ListItem", position: 3, name: hub.h1, item: `${BASE_URL}/hub/${hub.slug}` },
          ],
        },
        {
          "@type": "FAQPage",
          mainEntity: hub.faqs.map((f) => ({
            "@type": "Question",
            name: f.q,
            acceptedAnswer: { "@type": "Answer", text: f.a },
          })),
        },
      ],
    };

    res.render("notes/hub", {
      title: hub.title,
      description: hub.description,
      keywords: hub.keywords,
      currentUrl: `${BASE_URL}/hub/${hub.slug}`,
      hub,
      allHubs: HUBS,
      notes,
      isFallback,
      schemaData: JSON.stringify(faqSchema),
    });
  } catch (err) {
    console.error("Hub Route Error:", err);
    res.status(500).send("Failed to load study hub.");
  }
});

module.exports = router;
module.exports.HUBS = HUBS;
