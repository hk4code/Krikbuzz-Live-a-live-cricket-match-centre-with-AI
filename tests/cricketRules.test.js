import { describe, it, expect } from 'vitest';
import {
  DEFAULT_TEAMS,
  MAX_LEGAL_BALLS,
  MAX_WICKETS,
  applyDelivery,
  calcRunRate,
  createInitialInningsState,
  formatOvers,
} from '../server/services/cricketRules.js';

describe('M2 cricketRules pure functions', () => {
  it('computes run rate safely including 0 legal balls', () => {
    expect(calcRunRate(0, 0)).toBe(0);
    expect(calcRunRate(12, 0)).toBe(0);
    expect(calcRunRate(10, 6)).toBe(10);
    expect(calcRunRate(9, 4)).toBe(13.5);
  });

  it('formats overs correctly from legal ball count', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(11)).toBe('1.5');
    expect(formatOvers(120)).toBe('20.0');
  });

  it('handles wides and no-balls without advancing legalBalls', () => {
    const start = createInitialInningsState({ innings: 1 });
    const wide = applyDelivery(start, { runsOffBat: 0, extraRuns: 1, extraType: 'wide', isWicket: false });
    expect(wide.ball.isLegal).toBe(false);
    expect(wide.nextState.legalBalls).toBe(0);
    expect(wide.nextState.runs).toBe(1);
    expect(wide.nextState.extras).toBe(1);
    expect(wide.nextState.runRate).toBe(0);
    expect(wide.nextState.overStarted).toBe(true);

    const noBall = applyDelivery(wide.nextState, { runsOffBat: 4, extraRuns: 1, extraType: 'no-ball', isWicket: false });
    expect(noBall.ball.isLegal).toBe(false);
    expect(noBall.nextState.legalBalls).toBe(0);
    expect(noBall.nextState.runs).toBe(6);
    expect(noBall.nextState.extras).toBe(2);
    expect(noBall.ball.over).toBe(1);
  });

  it('rotates strike on odd runs and at end of over, and changes bowler', () => {
    let state = createInitialInningsState({ innings: 1 });
    const opener1 = state.striker;
    const opener2 = state.nonStriker;
    const bowler1 = state.bowler;

    const r1 = applyDelivery(state, { runsOffBat: 1, extraRuns: 0, extraType: null, isWicket: false });
    expect(r1.nextState.striker).toBe(opener2);
    expect(r1.nextState.nonStriker).toBe(opener1);
    state = r1.nextState;

    for (let i = 0; i < 5; i += 1) {
      const r = applyDelivery(state, { runsOffBat: 0, extraRuns: 0, extraType: null, isWicket: false });
      state = r.nextState;
    }

    // End of over 1 swaps strike back and rotates bowler
    expect(state.legalBalls).toBe(6);
    expect(state.overs).toBe('1.0');
    expect(state.striker).toBe(opener1);
    expect(state.bowler).not.toBe(bowler1);
    expect(state.overRuns).toBe(0);
    expect(state.overStarted).toBe(false);
  });

  it('handles wickets, all out, innings transition, target chase, and loop rollover', () => {
    let state = createInitialInningsState({ innings: 1 });
    let lastEvents;
    for (let i = 0; i < MAX_WICKETS; i += 1) {
      const r = applyDelivery(state, { runsOffBat: 2, extraRuns: 0, extraType: null, isWicket: true });
      state = r.nextState;
      lastEvents = r.events;
    }
    expect(lastEvents.inningsEnded).toBe(true);
    expect(lastEvents.matchEnded).toBe(false);
    expect(state.innings).toBe(2);
    expect(state.battingTeam).toBe(DEFAULT_TEAMS[1].code);
    expect(state.target).toBe(21);

    // Chase the target with four sixes -> match ends and new cycle begins
    let chaseState = state;
    let chaseEvents;
    for (let i = 0; i < 4; i += 1) {
      const r = applyDelivery(chaseState, { runsOffBat: 6, extraRuns: 0, extraType: null, isWicket: false });
      chaseState = r.nextState;
      chaseEvents = r.events;
    }
    expect(chaseEvents.inningsEnded).toBe(true);
    expect(chaseEvents.matchEnded).toBe(true);
    expect(chaseEvents.newCycle).toBe(true);
    expect(chaseState.innings).toBe(1);
    expect(chaseState.runs).toBe(0);
    expect(chaseState.target).toBeNull();
  });

  it('ends innings after 20 completed overs (120 legal balls)', () => {
    let state = createInitialInningsState({ innings: 1 });
    let lastEvents;
    for (let i = 0; i < MAX_LEGAL_BALLS; i += 1) {
      const r = applyDelivery(state, { runsOffBat: 0, extraRuns: 0, extraType: null, isWicket: false });
      state = r.nextState;
      lastEvents = r.events;
    }
    expect(lastEvents.inningsEnded).toBe(true);
    expect(state.innings).toBe(2);
    expect(state.target).toBe(1);
  });
});
