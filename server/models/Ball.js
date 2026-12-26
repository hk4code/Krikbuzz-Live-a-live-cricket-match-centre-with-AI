import mongoose from 'mongoose';

const SIX_HOURS_SECONDS = 6 * 60 * 60;

const ballSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    seq: { type: Number, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, required: true },
    over: { type: Number, required: true },
    ballInOver: { type: Number, required: true },
    isLegal: { type: Boolean, required: true },
    runsOffBat: { type: Number, required: true },
    extraRuns: { type: Number, required: true },
    extraType: { type: String, enum: ['wide', 'no-ball', null], default: null },
    totalRuns: { type: Number, required: true },
    isWicket: { type: Boolean, required: true },
    batter: { type: String, required: true },
    bowler: { type: String, required: true },
    scoreAfter: { type: Number, required: true },
    wicketsAfter: { type: Number, required: true },
    oversAfter: { type: String, required: true },
    runRateAfter: { type: Number, required: true },
    commentary: { type: String, required: true },
    commentarySource: { type: String, enum: ['template', 'llm'], default: 'template' },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

ballSchema.index({ matchId: 1, seq: 1 }, { unique: true });

// Keep demo match storage and reconnect replay bounded on Atlas M0 
ballSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: SIX_HOURS_SECONDS, partialFilterExpression: { matchId: 'demo' } },
);

export const Ball = mongoose.model('Ball', ballSchema);
