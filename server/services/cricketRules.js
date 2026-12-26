export const MAX_OVERS = 20;
export const MAX_WICKETS = 10;
export const BALLS_PER_OVER = 6;
export const MAX_LEGAL_BALLS = MAX_OVERS * BALLS_PER_OVER;

export const DEFAULT_TEAMS = [
  {
    code: 'IND',
    name: 'India',
    batters: [
      'A. Sharma', 'S. Gill', 'V. Kohli', 'S. Yadav', 'H. Pandya',
      'R. Jadeja', 'R. Pant', 'A. Patel', 'K. Yadav', 'J. Bumrah', 'M. Siraj',
    ],
    bowlers: ['J. Bumrah', 'M. Siraj', 'H. Pandya', 'K. Yadav', 'A. Patel'],
  },
  {
    code: 'AUS',
    name: 'Australia',
    batters: [
      'T. Head', 'M. Marsh', 'S. Smith', 'G. Maxwell', 'M. Stoinis',
      'T. David', 'J. Inglis', 'P. Cummins', 'M. Starc', 'A. Zampa', 'J. Hazlewood',
    ],
    bowlers: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'],
  },
];

export function calcRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

export function formatOvers(legalBalls) {
  const safe = Math.max(0, legalBalls || 0);
  const completed = Math.floor(safe / BALLS_PER_OVER);
  const rem = safe % BALLS_PER_OVER;
  return `${completed}.${rem}`;
}

export function isLegalDelivery(extraType) {
  return extraType !== 'wide' && extraType !== 'no-ball';
}

export function createInitialInningsState({ teams = DEFAULT_TEAMS, innings = 1, target = null }) {
  const battingIdx = innings === 1 ? 0 : 1;
  const bowlingIdx = innings === 1 ? 1 : 0;
  const batting = teams[battingIdx];
  const bowling = teams[bowlingIdx];

  return {
    innings,
    battingTeam: batting.code,
    bowlingTeam: bowling.code,
    battingTeamName: batting.name,
    bowlingTeamName: bowling.name,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: 0,
    target,
    strikerIdx: 0,
    nonStrikerIdx: 1,
    nextBatterIdx: 2,
    bowlerIdx: 0,
    striker: batting.batters[0],
    nonStriker: batting.batters[1],
    bowler: bowling.bowlers[0],
    overRuns: 0,
    overStarted: false,
    runRate: 0,
    overs: '0.0',
  };
}

export function generateRandomDelivery(rng = Math.random) {
  const roll = rng();
  if (roll < 0.05) return { runsOffBat: 0, extraRuns: 1, extraType: 'wide', isWicket: false };
  if (roll < 0.08) return { runsOffBat: 0, extraRuns: 1, extraType: 'no-ball', isWicket: false };
  if (roll < 0.14) return { runsOffBat: 0, extraRuns: 0, extraType: null, isWicket: true };
  if (roll < 0.38) return { runsOffBat: 0, extraRuns: 0, extraType: null, isWicket: false };
  if (roll < 0.68) return { runsOffBat: 1, extraRuns: 0, extraType: null, isWicket: false };
  if (roll < 0.78) return { runsOffBat: 2, extraRuns: 0, extraType: null, isWicket: false };
  if (roll < 0.80) return { runsOffBat: 3, extraRuns: 0, extraType: null, isWicket: false };
  if (roll < 0.92) return { runsOffBat: 4, extraRuns: 0, extraType: null, isWicket: false };
  return { runsOffBat: 6, extraRuns: 0, extraType: null, isWicket: false };
}

export function buildDeterministicCommentary({ batter, bowler, runsOffBat, extraType, isWicket, totalRuns }) {
  if (isWicket) return `WICKET! ${bowler} dismisses ${batter}!`;
  if (extraType === 'wide') return `Wide from ${bowler}, ${totalRuns} extra run${totalRuns === 1 ? '' : 's'}.`;
  if (extraType === 'no-ball') return `No-ball by ${bowler}! ${totalRuns} run${totalRuns === 1 ? '' : 's'} added.`;
  if (runsOffBat === 6) return `SIX! ${batter} launches ${bowler} over the rope.`;
  if (runsOffBat === 4) return `FOUR! ${batter} finds the boundary off ${bowler}.`;
  if (runsOffBat === 0) return `Dot ball. Tight line from ${bowler} to ${batter}.`;
  return `${batter} takes ${runsOffBat} run${runsOffBat === 1 ? '' : 's'} off ${bowler}.`;
}

export function applyDelivery(state, delivery, teams = DEFAULT_TEAMS) {
  const battingIdx = state.innings === 1 ? 0 : 1;
  const bowlingIdx = state.innings === 1 ? 1 : 0;
  const batting = teams[battingIdx];
  const bowling = teams[bowlingIdx];

  const runsOffBat = delivery.runsOffBat || 0;
  const extraType = delivery.extraType || null;
  const extraRuns = delivery.extraRuns || 0;
  const isWicket = Boolean(delivery.isWicket);
  const isLegal = isLegalDelivery(extraType);
  const totalRuns = runsOffBat + extraRuns;

  const over = Math.floor(state.legalBalls / BALLS_PER_OVER) + 1;
  const legalBallsAfter = isLegal ? state.legalBalls + 1 : state.legalBalls;
  const ballInOver = isLegal
    ? ((state.legalBalls % BALLS_PER_OVER) + 1)
    : ((state.legalBalls % BALLS_PER_OVER));

  const runsAfter = state.runs + totalRuns;
  const extrasAfter = state.extras + extraRuns;
  const wicketsAfter = isWicket ? state.wickets + 1 : state.wickets;
  const overRunsAfter = state.overRuns + totalRuns;
  const overEnded = isLegal && legalBallsAfter % BALLS_PER_OVER === 0;

  let strikerIdx = state.strikerIdx;
  let nonStrikerIdx = state.nonStrikerIdx;
  let nextBatterIdx = state.nextBatterIdx;
  let bowlerIdx = state.bowlerIdx;

  const currentBatter = batting.batters[strikerIdx] || state.striker;
  const currentBowler = bowling.bowlers[bowlerIdx] || state.bowler;

  if (isWicket && wicketsAfter < MAX_WICKETS) {
    strikerIdx = nextBatterIdx;
    nextBatterIdx += 1;
  } else if (runsOffBat % 2 === 1) {
    [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
  }

  if (overEnded) {
    [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
    bowlerIdx = (bowlerIdx + 1) % bowling.bowlers.length;
  }

  const allOut = wicketsAfter >= MAX_WICKETS;
  const oversComplete = legalBallsAfter >= MAX_LEGAL_BALLS;
  const targetReached = state.innings === 2 && state.target !== null && runsAfter >= state.target;
  const inningsEnded = allOut || oversComplete || targetReached;
  const matchEnded = inningsEnded && state.innings === 2;

  const ball = {
    innings: state.innings,
    over,
    ballInOver,
    isLegal,
    runsOffBat,
    extraRuns,
    extraType,
    totalRuns,
    isWicket,
    batter: currentBatter,
    bowler: currentBowler,
    scoreAfter: runsAfter,
    wicketsAfter,
    oversAfter: formatOvers(legalBallsAfter),
    runRateAfter: calcRunRate(runsAfter, legalBallsAfter),
    commentary: buildDeterministicCommentary({
      batter: currentBatter,
      bowler: currentBowler,
      runsOffBat,
      extraType,
      isWicket,
      totalRuns,
    }),
  };

  let nextState;
  if (matchEnded) {
    nextState = createInitialInningsState({ teams, innings: 1, target: null });
  } else if (inningsEnded) {
    nextState = createInitialInningsState({ teams, innings: 2, target: runsAfter + 1 });
  } else {
    nextState = {
      ...state,
      runs: runsAfter,
      wickets: wicketsAfter,
      legalBalls: legalBallsAfter,
      extras: extrasAfter,
      strikerIdx,
      nonStrikerIdx,
      nextBatterIdx,
      bowlerIdx,
      striker: batting.batters[strikerIdx] || currentBatter,
      nonStriker: batting.batters[nonStrikerIdx] || state.nonStriker,
      bowler: bowling.bowlers[bowlerIdx] || currentBowler,
      overRuns: overEnded ? 0 : overRunsAfter,
      overStarted: overEnded ? false : true,
      runRate: calcRunRate(runsAfter, legalBallsAfter),
      overs: formatOvers(legalBallsAfter),
    };
  }

  return {
    ball,
    nextState,
    events: {
      overEnded,
      overNumber: over,
      overRuns: overRunsAfter,
      inningsNumber: state.innings,
      inningsEnded,
      matchEnded,
      newCycle: matchEnded,
    },
  };
}
