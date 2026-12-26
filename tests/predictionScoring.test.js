import { describe, it, expect } from 'vitest';
import {
  isOverOpenForPrediction,
  runsToBucket,
  scorePrediction,
} from '../server/services/predictionScoring.js';

describe('M4 predictionScoring pure functions', () => {
  it('maps runs to the right bucket', () => {
    expect(runsToBucket(0)).toBe('0-5');
    expect(runsToBucket(5)).toBe('0-5');
    expect(runsToBucket(6)).toBe('6-10');
    expect(runsToBucket(10)).toBe('6-10');
    expect(runsToBucket(11)).toBe('11+');
    expect(runsToBucket(24)).toBe('11+');
  });

  it('scores exact (10), neighbouring (3), and non-neighbouring (0)', () => {
    expect(scorePrediction('0-5', 4)).toBe(10);
    expect(scorePrediction('6-10', 8)).toBe(10);
    expect(scorePrediction('11+', 15)).toBe(10);

    // Neighbours: 6-10 neighbours both 0-5 and 11+
    expect(scorePrediction('0-5', 7)).toBe(3);
    expect(scorePrediction('6-10', 3)).toBe(3);
    expect(scorePrediction('6-10', 12)).toBe(3);
    expect(scorePrediction('11+', 9)).toBe(3);

    // 0-5 and 11+ are NOT neighbours
    expect(scorePrediction('0-5', 11)).toBe(0);
    expect(scorePrediction('11+', 5)).toBe(0);
  });

  it('locks over immediately once its first delivery starts (including extras)', () => {
    expect(isOverOpenForPrediction({ innings: 1, legalBalls: 0, overStarted: false }, 1, 1)).toBe(true);
    expect(isOverOpenForPrediction({ innings: 1, legalBalls: 0, overStarted: true }, 1, 1)).toBe(false);
    expect(isOverOpenForPrediction({ innings: 1, legalBalls: 0, overStarted: true }, 1, 2)).toBe(true);
    expect(isOverOpenForPrediction({ innings: 1, legalBalls: 0, overStarted: true }, 2, 1)).toBe(true);
    expect(isOverOpenForPrediction({ innings: 2, legalBalls: 0, overStarted: false }, 1, 20)).toBe(false);
    expect(isOverOpenForPrediction({ innings: 1, legalBalls: 6, overStarted: false }, 1, 1)).toBe(false);
    expect(isOverOpenForPrediction({ innings: 1, legalBalls: 6, overStarted: false }, 1, 2)).toBe(true);
  });
});
