const mongoose = require("mongoose");

const noteSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    unique: true,
  },
  slug: {
    type: String,
    unique: true,
    sparse: true,
    trim: true,
    index: true
  },
  description: {
    type: String,
    trim: true
  },
  subject: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "Subject",
    required: true
  },
  course: {
    type: String,
    enum: [
      "B.Tech CSE",
      "B.Tech IT",
      "B.Tech ECE",
      "B.Tech ME",
      "MBA",
      "BBA",
      "MCA",
      "BCA"
    ],
    required: true
  },
  semester: {
    type: String,
    enum: [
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
    ],
    required: true
  },
  fileUrl: {
    type: String,
    required: function () { return this.provenance?.origin !== 'imported' || this.status === 'approved'; }
  },
  fileMoveTo: {type:String,enum:['upload','authenticated']},
  status: {type:String,enum:['pending','approved','rejected']},
  importCandidateId: {type:String,unique:true,sparse:true},
  communityAssetKey: {type:String,unique:true,sparse:true},
  moderation: {
    reviewerId:{type:mongoose.Schema.Types.ObjectId,ref:'User'},
    reviewedAt:Date,reason:String,
    approvalState:{type:String,enum:['queued','processing','failed','complete','reconcile']},
    approvalToken:String, errorCode:String, requestedAt:Date,
    assetPublicId:String, assetCloudName:String
  },
  uploadedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true
  },
  provenance: {
    origin: { type: String, enum: ['user_upload', 'imported', 'legacy_unknown'], default: 'legacy_unknown' },
    rightsStatus: { type: String, enum: ['unknown', 'review_required', 'verified', 'restricted'], default: 'unknown' },
    originalTitle: String,
    originalAuthor: String,
    sourceName: String,
    sourcePageUrl: String,
    originalFileUrl: String,
    licenseId: String,
    licenseUrl: String,
    licenseEvidenceUrl: String,
    checkedAt: Date,
    attributionText: String,
    modificationNotice: String,
    consentVersion: String,
    consentedAt: Date
  },
  descriptionHandoffAt: Date,
  fingerprintError: String,
  fingerprintRetryAt: Date,
  fingerprints: {
    fileHash: { type: String, match: /^[a-f0-9]{64}$/ },
    textHash: { type: String, match: /^[a-f0-9]{64}$/ },
    bytes: Number,
    verifiedAt: Date,
    scanState: {type:String,enum:['passed']},
    duplicateDetected: Boolean
  },
  downloadCount: {
    type: Number,
    default: 0
  },
  isVerified: {
    type: Boolean,
    default: false
  },
  upvotes: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    }
  ]
}, {
  timestamps: true
});

noteSchema.index({
  title: "text",
  description: "text",
  course: "text",
  semester: "text"
});

noteSchema.index({ isVerified: 1, course: 1, semester: 1 });
noteSchema.index({ uploadedBy: 1 });
noteSchema.index({ "fingerprints.fileHash": 1 }, { sparse: true });
noteSchema.index({ "fingerprints.textHash": 1 }, { sparse: true });

module.exports = mongoose.model("Note", noteSchema);
