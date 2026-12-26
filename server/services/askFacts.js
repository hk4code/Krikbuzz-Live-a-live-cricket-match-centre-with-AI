import { Ball } from '../models/Ball.js';
import { Match } from '../models/Match.js';
import { DEFAULT_TEAMS, calcRunRate, formatOvers } from './cricketRules.js';

const OFF_TOPIC_RE = /\b(president|prime minister|capital|minister|election|weather|stock|movie|song|recipe|france|paris|politics|currency|history)\b/i;

const CRICKET_INTENT_RE = /\b(score|runs?|wickets?|overs?|run\s*rate|crr|rr|target|chase|batting|bowling|batter|batsman|bowler|top\s*scorer|highest\s*scorer|most\s*runs|top\s*bowler|most\s*wickets|best\s*bowler|partnership|extras?|wides?|no-?balls?|last\s*over|six(?:es)?|fours?|boundar(?:y|ies)|innings|striker|summary|performance|analysis)\b/i;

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
  const teams = match.teams?.length ? match.teams : DEFAULT_TEAMS;
  const knownPlayers = teams.flatMap((t) => [...(t.batters || []), ...(t.bowlers || [])]);

  // Do NOT fall back to innings 1 balls if innings 2 has not had a delivery yet
  if (innBalls.length === 0) {
    return {
      hasData: true,
      inningsNotStarted: true,
      matchId,
      cycle: match.cycle,
      innings: currentInnings,
      battingTeam: match.state?.battingTeam || 'TBD',
      bowlingTeam: match.state?.bowlingTeam || 'TBD',
      score: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      target: match.state?.target ?? null,
      extras: 0,
      fours: 0,
      sixes: 0,
      batters: [],
      bowlers: [],
      oversBreakdown: [],
      knownPlayers,
      topScorer: null,
      topBowler: null,
      partnership: { runs: 0, balls: 0 },
      lastOver: null,
    };
  }

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  let fours = 0;
  let sixes = 0;
  let partnershipRuns = 0;
  let partnershipBalls = 0;
  const batterStats = new Map();
  const bowlerStats = new Map();
  const overMap = new Map();

  for (const b of innBalls) {
    runs += b.totalRuns;
    extras += b.extraRuns;
    if (b.isLegal) legalBalls += 1;
    if (b.runsOffBat === 4) fours += 1;
    if (b.runsOffBat === 6) sixes += 1;

    const bat = batterStats.get(b.batter) || { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0 };
    bat.runs += b.runsOffBat;
    if (b.extraType !== 'wide') bat.balls += 1;
    if (b.runsOffBat === 4) bat.fours += 1;
    if (b.runsOffBat === 6) bat.sixes += 1;
    batterStats.set(b.batter, bat);

    const bowl = bowlerStats.get(b.bowler) || { name: b.bowler, wickets: 0, runs: 0, legalBalls: 0 };
    bowl.runs += b.totalRuns;
    if (b.isWicket) bowl.wickets += 1;
    if (b.isLegal) bowl.legalBalls += 1;
    bowlerStats.set(b.bowler, bowl);

    if (b.isWicket) {
      wickets += 1;
      partnershipRuns = 0;
      partnershipBalls = 0;
    } else {
      partnershipRuns += b.totalRuns;
      if (b.isLegal) partnershipBalls += 1;
    }

    const prevOver = overMap.get(b.over) || { over: b.over, overRuns: 0, legalBalls: 0, cumulativeRuns: 0, cumulativeWickets: 0 };
    prevOver.overRuns += b.totalRuns;
    if (b.isLegal) prevOver.legalBalls += 1;
    prevOver.cumulativeRuns = runs;
    prevOver.cumulativeWickets = wickets;
    overMap.set(b.over, prevOver);
  }

  const batters = [...batterStats.values()].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  const bowlers = [...bowlerStats.values()]
    .map((bw) => ({ ...bw, overs: formatOvers(bw.legalBalls) }))
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const oversBreakdown = [...overMap.values()].sort((a, b) => a.over - b.over);

  const topScorer = batters[0] || null;
  const topBowler = bowlers[0] || null;
  const lastOverEntry = oversBreakdown[oversBreakdown.length - 1];

  return {
    hasData: true,
    inningsNotStarted: false,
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
    fours,
    sixes,
    batters,
    bowlers,
    oversBreakdown,
    knownPlayers,
    topScorer,
    topBowler,
    partnership: { runs: partnershipRuns, balls: partnershipBalls },
    lastOver: { over: lastOverEntry.over, runs: lastOverEntry.overRuns },
  };
}

export function isQuestionInScope(question, knownPlayers = []) {
  if (OFF_TOPIC_RE.test(question)) return false;
  if (CRICKET_INTENT_RE.test(question)) return true;
  const lower = question.toLowerCase();
  return knownPlayers.some((name) => {
    const surname = name.split(' ').pop().toLowerCase();
    return lower.includes(name.toLowerCase()) || (surname.length > 2 && lower.includes(surname));
  });
}

function findMentionedPlayer(question, facts) {
  const lower = question.toLowerCase();
  const pool = [
    ...(facts.batters || []).map((b) => b.name),
    ...(facts.bowlers || []).map((b) => b.name),
    ...(facts.knownPlayers || []),
  ];
  const uniqueNames = [...new Set(pool)];

  // Prefer full-name match before surname match
  for (const name of uniqueNames) {
    if (lower.includes(name.toLowerCase())) return name;
  }
  for (const name of uniqueNames) {
    const surname = name.split(' ').pop().toLowerCase();
    if (surname.length > 2 && new RegExp(`\\b${surname}\\b`, 'i').test(lower)) {
      return name;
    }
  }
  return null;
}

export function answerByCode(question, facts) {
  const q = question.toLowerCase();

  if (facts.inningsNotStarted) {
    const targetText = facts.target !== null ? ` Target is ${facts.target}.` : '';
    return `${facts.battingTeam} are 0/0 in 0.0 overs (innings ${facts.innings} has not started yet).${targetText}`;
  }

  // 1. Score after N overs
  const afterOverMatch = q.match(/\b(?:after|at|end\s+of)\s+(\d+)\s+overs?\b/i);
  if (afterOverMatch) {
    const targetOver = Number(afterOverMatch[1]);
    if (targetOver < 1 || targetOver > 20) {
      return `T20 innings only have overs 1 to 20.`;
    }
    const entry = facts.oversBreakdown?.find((o) => o.over === targetOver && o.legalBalls === 6);
    if (!entry) {
      return `Over ${targetOver} has not been completed yet (currently ${facts.overs} overs).`;
    }
    return `After ${targetOver} overs, ${facts.battingTeam} were ${entry.cumulativeRuns}/${entry.cumulativeWickets}.`;
  }

  // 2. Specific player batting / bowling query (must run BEFORE generic score/runs checks)
  const player = findMentionedPlayer(question, facts);
  if (player) {
    if (/\b(wicket|wickets|bowled|bowling|conceded|overs)\b/i.test(q)) {
      const bw = facts.bowlers?.find((b) => b.name === player);
      if (!bw) return `${player} has not bowled in this innings yet.`;
      return `${bw.name} has taken ${bw.wickets} wicket${bw.wickets === 1 ? '' : 's'} for ${bw.runs} runs in ${bw.overs} overs.`;
    }
    const bat = facts.batters?.find((b) => b.name === player);
    if (!bat) return `${player} has not batted in this innings yet.`;
    return `${bat.name} has scored ${bat.runs} run${bat.runs === 1 ? '' : 's'} off ${bat.balls} ball${bat.balls === 1 ? '' : 's'} (${bat.fours} fours, ${bat.sixes} sixes).`;
  }

  // 3. Boundaries (sixes / fours)
  if (/\bsix(?:es)?\b/i.test(q)) {
    return `There have been ${facts.sixes} six${facts.sixes === 1 ? '' : 'es'} in this innings.`;
  }
  if (/\bfours?\b/i.test(q)) {
    return `There have been ${facts.fours} four${facts.fours === 1 ? '' : 's'} in this innings.`;
  }
  if (/\bboundar(?:y|ies)\b/i.test(q)) {
    return `Total boundaries in this innings: ${facts.fours + facts.sixes} (${facts.fours} fours, ${facts.sixes} sixes).`;
  }

  // 4. Aggregates & match state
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
  if (q.includes('last over') && facts.lastOver) {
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
  if (/\b(score|status|overs)\b/i.test(q)) {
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
 * Grounding guard: rejects any LLM reply that introduces a number absent from DB facts
 * or attaches a number to a player whose stats don't contain that number.
 */
export function verifyReplyNumbers(reply, facts) {
  if (!reply || typeof reply !== 'string') return false;
  const allowed = extractAllowedNumbers(facts);
  const found = reply.match(/\d+(?:\.\d+)?/g) || [];
  if (!found.every((num) => allowed.has(num))) return false;

  // Reject swapped team totals like "2/10" OR "2 runs for 10 wickets" when the score is "10/2"
  const validScorePairs = new Set([`${facts.score}/${facts.wickets}`]);
  for (const o of facts.oversBreakdown || []) {
    validScorePairs.add(`${o.cumulativeRuns}/${o.cumulativeWickets}`);
  }
  const slashScores = reply.match(/\b\d+\/\d+\b/g) || [];
  if (!slashScores.every((pair) => validScorePairs.has(pair))) return false;

  const forScores = [...reply.matchAll(/\b(\d+)\s*(?:runs?)?\s+for\s+(\d+)\s*(?:wickets?|wkts?)?\b/gi)];
  for (const m of forScores) {
    if (!validScorePairs.has(`${m[1]}/${m[2]}`)) return false;
  }

  const sentences = reply.split(/[.!?]+/);
  for (const s of sentences) {
    const sNums = s.match(/\d+(?:\.\d+)?/g) || [];
    if (sNums.length === 0) continue;
    const lowerS = s.toLowerCase();

    const bat = (facts.batters || []).find((b) => {
      const surname = b.name.split(' ').pop().toLowerCase();
      return lowerS.includes(b.name.toLowerCase()) || (surname.length > 2 && lowerS.includes(surname));
    });
    if (bat) {
      const batAllowed = new Set([String(bat.runs), String(bat.balls), String(bat.fours), String(bat.sixes)]);
      if (!sNums.every((n) => batAllowed.has(n))) return false;
    }

    const bowl = (facts.bowlers || []).find((bw) => {
      const surname = bw.name.split(' ').pop().toLowerCase();
      return lowerS.includes(bw.name.toLowerCase()) || (surname.length > 2 && lowerS.includes(surname));
    });
    if (bowl) {
      const bowlAllowed = new Set([
        String(bowl.wickets),
        String(bowl.runs),
        String(bowl.overs),
        String(bowl.legalBalls),
      ]);
      if (!sNums.every((n) => bowlAllowed.has(n))) return false;
    }
  }
  return true;
}
