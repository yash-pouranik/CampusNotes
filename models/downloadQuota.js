const mongoose = require("mongoose");

// One document per visitor, IP or user per day: the distinct notes they opened.
const downloadQuotaSchema = new mongoose.Schema({
  _id: String,
  notes: [String],
  expiresAt: { type: Date, expires: 0 },
});

module.exports = mongoose.model("DownloadQuota", downloadQuotaSchema);
