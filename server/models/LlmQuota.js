import mongoose from 'mongoose';

const llmQuotaSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    date: { type: String, required: true },
    totalCount: { type: Number, default: 0 },
    commentaryCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const LlmQuota = mongoose.model('LlmQuota', llmQuotaSchema);
