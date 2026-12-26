export const VALID_BUCKETS = ['0-5', '6-10', '11+'];

const BUCKET_INDEX = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function runsToBucket(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = runsToBucket(actualRuns);
  if (predictedBucket === actualBucket) return 10;

  // 6-10 neighbours both 0-5 and 11+; 0-5 and 11+ are NOT neighbours
  const diff = Math.abs(BUCKET_INDEX[predictedBucket] - BUCKET_INDEX[actualBucket]);
  return diff === 1 ? 3 : 0;
}

/**
 * Overs are 1-indexed. An over locks at its very first delivery, including a wide or no-ball.
 * Predictions are allowed only for the current or upcoming innings, and only for overs not started.
 */
export function isOverOpenForPrediction(matchState, innings, over) {
  if (!matchState) return false;
  if (innings < matchState.innings) return false;
  if (innings > matchState.innings) return true;

  const currentOver = Math.floor((matchState.legalBalls || 0) / 6) + 1;
  if (over < currentOver) return false;
  if (over === currentOver && matchState.overStarted) return false;
  return true;
}
