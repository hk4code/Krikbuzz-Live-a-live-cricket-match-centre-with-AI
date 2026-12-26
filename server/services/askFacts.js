import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { calcRunRate, formatOvers } from './cricketRules.js';

const IN_SCOPE_TERMS = [
  'score', 'runs', 'wicket', 'wickets', 'over', 'overs', 'rate', 'rr', 'crr', 'run rate',
  'target', 'chase', 'batting', 'bowling', 'batter', 'batsman', 'bowler', 'top', 'highest',
  'scorer', 'partnership', 'extra', 'extras', 'wide', 'no-ball', 'noball', 'last over',
  'six', 'sixes', 'four', 'fours', 'boundary', 'match', 'innings', 'who', 'winning', 'lead',
  'need', 'summary', 'status', 'current', 'striker', 'team', 'ball', 'balls',
];

export async function computeMatchFacts(matchId) {
  const match = await Match.findOne({ matchId }).lean();
  if (!match) return null;

  const balls = await Ball.find({ matchId, cycle: match.cycle })
    .sort({ seq: 1 })
    .lean();

  if (balls.length === 0) {
    return {
      hasData: false,
      matchId,
      cycle: match.cycle,
      battingTeam: match.state?.battingTeam || 'TBD',
      bowlingTeam: match.state?.bowlingTeam || 'TBD',
    };
  }

  const currentInnings = match.state?.innings || balls[balls.length - 1].innings;
  const innBalls = balls.filter((b) => b.innings === currentInnings);
  const activeBalls = innBalls.length > 0 ? innBalls : balls;

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let partnershipRuns = 0;
  let partnershipBalls = 0;
  const batterStats = new Map();
  const bowlerStats = new Map();
  const overRuns = new Map();

  for (const b of activeBalls) {
    runs += b.totalRuns;
    extras += b.extraRuns;
    if (b.isLegal) legalBalls += 1;

    const bat = batterStats.get(b.batter) || { name: b.batter, runs: 0, balls: 0 };
    bat.runs += b.runsOffBat;
    if (b.extraType !== 'wide') bat.balls += 1;
    batterStats.set(b.batter, bat);

    const bowl = bowlerStats.get(b.bowler) || { name: b.bowler, wickets: 0, runs: 0 };
    bowl.runs += b.totalRuns;
    if (b.isWicket) bowl.wickets += 1;
    bowlerStats.set(b.bowler, bowl);

    overRuns.set(b.over, (overRuns.get(b.over) || 0) + b.totalRuns);

    if (b.isWicket) {
      wickets += 1;
      partnershipRuns = 0;
      partnershipBalls = 0;
    } else {
      partnershipRuns += b.totalRuns;
      if (b.isLegal) partnershipBalls += 1;
    }
  }

  const topScorer = [...batterStats.values()].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] || null;
  const topBowler = [...bowlerStats.values()].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] || null;
  const lastOverNum = Math.max(...overRuns.keys());
  const lastOverRuns = overRuns.get(lastOverNum) ?? 0;

  return {
    hasData: true,
    matchId,
    cycle: match.cycle,
    innings: currentInnings,
    battingTeam: match.state?.battingTeam || 'TBD',
    bowlingTeam: match.state?.bowlingTeam || 'TBD',
    score: runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calcRunRate(runs, legalBalls),
    target: match.state?.target ?? null,
    extras,
    topScorer,
    topBowler,
    partnership: { runs: partnershipRuns, balls: partnershipBalls },
    lastOver: { over: lastOverNum, runs: lastOverRuns },
  };
}

export function isQuestionInScope(question) {
  const lower = question.toLowerCase();
  return IN_SCOPE_TERMS.some((term) => lower.includes(term));
}

export function answerByCode(question, facts) {
  const q = question.toLowerCase();

  if (q.includes('top scorer') || q.includes('highest scorer') || q.includes('most runs') || q.includes('leading batter')) {
    if (!facts.topScorer) return 'No batting data is available yet.';
    return `Top scorer is ${facts.topScorer.name} with ${facts.topScorer.runs} runs off ${facts.topScorer.balls} balls.`;
  }
  if (q.includes('top bowler') || q.includes('most wickets') || q.includes('best bowler')) {
    if (!facts.topBowler) return 'No bowling data is available yet.';
    return `Top bowler is ${facts.topBowler.name} with ${facts.topBowler.wickets} wicket${facts.topBowler.wickets === 1 ? '' : 's'} for ${facts.topBowler.runs} runs.`;
  }
  if (q.includes('partnership')) {
    return `Current partnership is ${facts.partnership.runs} runs off ${facts.partnership.balls} balls.`;
  }
  if (q.includes('last over')) {
    return `Over ${facts.lastOver.over} produced ${facts.lastOver.runs} runs.`;
  }
  if (q.includes('extra')) {
    return `Extras in this innings: ${facts.extras}.`;
  }
  if (q.includes('target') || q.includes('need to win')) {
    if (facts.target === null) return `No target is set yet; this is innings ${facts.innings}.`;
    const needed = Math.max(0, facts.target - facts.score);
    return `Target is ${facts.target}. ${facts.battingTeam} need ${needed} more runs.`;
  }
  if (q.includes('run rate') || q.includes('crr') || /\brr\b/.test(q)) {
    return `Current run rate is ${facts.runRate} (${facts.score}/${facts.wickets} in ${facts.overs} overs).`;
  }
  if (q.includes('score') || q.includes('status') || q.includes('summary') || q.includes('overs')) {
    return `${facts.battingTeam} are ${facts.score}/${facts.wickets} in ${facts.overs} overs (RR ${facts.runRate}).`;
  }

  return null;
}

export function extractAllowedNumbers(facts) {
  const raw = JSON.stringify(facts);
  const matches = raw.match(/\d+(?:\.\d+)?/g) || [];
  return new Set(matches);
}

/**
 * Grounding guard: rejects any LLM reply that introduces a number not present in DB facts.
 */
export function verifyReplyNumbers(reply, facts) {
  if (!reply || typeof reply !== 'string') return false;
  const allowed = extractAllowedNumbers(facts);
  const found = reply.match(/\d+(?:\.\d+)?/g) || [];
  return found.every((num) => allowed.has(num));
}
