import { Ball } from '../models/Ball.js';
import { InningsSummary } from '../models/InningsSummary.js';
import { calcRunRate, formatOvers } from './cricketRules.js';
import { verifyReplyNumbers } from './askFacts.js';

export function buildTemplateHighlights(stats) {
  const h1 = `Finished at ${stats.totalRuns}/${stats.wickets} in ${stats.overs} overs (RR ${stats.runRate}).`;
  const h2 = stats.topScorer
    ? `Top scorer: ${stats.topScorer.name} with ${stats.topScorer.runs} runs off ${stats.topScorer.balls} balls.`
    : `Total extras conceded: ${stats.extras}.`;
  const h3 = stats.topBowler && stats.topBowler.wickets > 0
    ? `Best bowler: ${stats.topBowler.name} took ${stats.topBowler.wickets} wicket${stats.topBowler.wickets === 1 ? '' : 's'} for ${stats.topBowler.runs} runs.`
    : `Extras conceded: ${stats.extras}; boundaries hit: ${stats.boundaries}.`;

  return [h1, h2, h3];
}

export async function generateInningsSummary({ matchId, cycle, innings, llm = null, broadcast = null }) {
  const balls = await Ball.find({ matchId, cycle, innings }).sort({ seq: 1 }).lean();
  if (balls.length === 0) return null;

  let totalRuns = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let boundaries = 0;
  const batters = new Map();
  const bowlers = new Map();

  for (const b of balls) {
    totalRuns += b.totalRuns;
    extras += b.extraRuns;
    if (b.isLegal) legalBalls += 1;
    if (b.isWicket) wickets += 1;
    if (b.runsOffBat === 4 || b.runsOffBat === 6) boundaries += 1;

    const bat = batters.get(b.batter) || { name: b.batter, runs: 0, balls: 0 };
    bat.runs += b.runsOffBat;
    if (b.extraType !== 'wide') bat.balls += 1;
    batters.set(b.batter, bat);

    const bowl = bowlers.get(b.bowler) || { name: b.bowler, wickets: 0, runs: 0 };
    bowl.runs += b.totalRuns;
    if (b.isWicket) bowl.wickets += 1;
    bowlers.set(b.bowler, bowl);
  }

  const topScorer = [...batters.values()].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topBowler = [...bowlers.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;

  const stats = {
    matchId,
    cycle,
    innings,
    battingTeam: innings === 1 ? 'IND' : 'AUS',
    totalRuns,
    wickets,
    overs: formatOvers(legalBalls),
    runRate: calcRunRate(totalRuns, legalBalls),
    extras,
    boundaries,
    topScorer,
    topBowler,
  };

  let highlights = buildTemplateHighlights(stats);
  let source = 'template';

  if (llm && llm.isEnabled() && llm.hasBudget('ask')) {
    const prompt = [
      'Write exactly 3 concise cricket innings highlights separated by newlines (no bullets or numbering).',
      'Use ONLY the provided JSON stats. Do not invent any numbers or player names.',
      JSON.stringify(stats),
    ].join('\n');

    const reply = await llm.generateText({ prompt, purpose: 'ask', timeoutMs: 3500 });
    if (reply && verifyReplyNumbers(reply, stats)) {
      const lines = reply.split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length === 3) {
        highlights = lines;
        source = 'llm';
      }
    }
  }

  const doc = await InningsSummary.findOneAndUpdate(
    { matchId, cycle, innings },
    { $set: { ...stats, highlights, source } },
    { upsert: true, returnDocument: 'after' },
  );

  const summary = {
    type: 'innings_summary',
    matchId: doc.matchId,
    cycle: doc.cycle,
    innings: doc.innings,
    battingTeam: doc.battingTeam,
    totalRuns: doc.totalRuns,
    wickets: doc.wickets,
    overs: doc.overs,
    runRate: doc.runRate,
    highlights: doc.highlights,
    source: doc.source,
  };

  if (typeof broadcast === 'function') {
    broadcast(matchId, summary);
  }

  return summary;
}
