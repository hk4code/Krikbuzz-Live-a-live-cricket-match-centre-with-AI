import mongoose from 'mongoose';

const inningsSummarySchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, required: true, min: 1, max: 2 },
    battingTeam: { type: String, required: true },
    totalRuns: { type: Number, required: true },
    wickets: { type: Number, required: true },
    overs: { type: String, required: true },
    runRate: { type: Number, required: true },
    highlights: {
      type: [String],
      required: true,
      validate: [(arr) => Array.isArray(arr) && arr.length === 3, 'Must have exactly 3 highlights'],
    },
    source: { type: String, enum: ['template', 'llm'], default: 'template' },
  },
  { timestamps: true },
);

inningsSummarySchema.index({ matchId: 1, cycle: 1, innings: 1 }, { unique: true });

export const InningsSummary = mongoose.model('InningsSummary', inningsSummarySchema);
