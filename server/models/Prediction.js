import mongoose from 'mongoose';

const predictionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true },
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true },
    innings: { type: Number, required: true, min: 1, max: 2 },
    over: { type: Number, required: true, min: 1, max: 20 },
    bucket: { type: String, enum: ['0-5', '6-10', '11+'], required: true },
    status: { type: String, enum: ['pending', 'scored', 'void'], default: 'pending' },
    actualRuns: { type: Number, default: null },
    points: { type: Number, default: 0 },
  },
  { timestamps: true },
);

// Enforces one prediction per user/match/cycle/innings/over even under concurrent requests
predictionSchema.index(
  { userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 },
  { unique: true },
);

export const Prediction = mongoose.model('Prediction', predictionSchema);
