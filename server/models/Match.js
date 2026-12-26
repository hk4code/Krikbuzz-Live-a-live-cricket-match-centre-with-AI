import mongoose from 'mongoose';

const matchSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true, unique: true, index: true },
    title: { type: String, required: true },
    format: { type: String, default: 'T20' },
    status: { type: String, enum: ['live', 'completed'], default: 'live' },
    cycle: { type: Number, default: 1, required: true },
    lastSeq: { type: Number, default: 0, required: true },
    teams: { type: Array, default: [] },
    state: { type: mongoose.Schema.Types.Mixed, required: true },
  },
  { timestamps: true },
);

export const Match = mongoose.model('Match', matchSchema);
