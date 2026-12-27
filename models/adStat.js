const mongoose = require("mongoose");

const adStatSchema = new mongoose.Schema(
  {
    adId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
    },
    date: {
      type: String, // IST YYYY-MM-DD
      required: true,
      trim: true,
      maxlength: 10,
    },
    pagePath: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
      default: "/",
    },
    device: {
      type: String,
      enum: ["desktop", "mobile", "unknown"],
      default: "unknown",
    },
    impressions: {
      type: Number,
      default: 0,
    },
    clicks: {
      type: Number,
      default: 0,
    },
    dismissals: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

adStatSchema.index({ adId: 1, date: 1, pagePath: 1, device: 1 }, { unique: true });
adStatSchema.index({ date: -1 });

module.exports = mongoose.model("AdStat", adStatSchema);
