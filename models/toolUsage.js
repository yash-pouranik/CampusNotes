const mongoose = require("mongoose");

const toolUsageSchema = new mongoose.Schema(
  {
    tool: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    views: {
      type: Number,
      default: 0,
    },
    uses: {
      type: Number,
      default: 0,
    },
    lastUsedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("ToolUsage", toolUsageSchema);
