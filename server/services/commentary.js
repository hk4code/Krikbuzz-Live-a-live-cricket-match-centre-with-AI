import { Ball } from '../models/Ball.js';
import { DEFAULT_TEAMS } from './cricketRules.js';

export function shouldRewriteWithLlm(ball, viewerCount) {
  if (!ball || viewerCount <= 0) return false;
  return Boolean(ball.isWicket) || ball.runsOffBat === 6;
}

export function scheduleCommentaryEnhancement({ ball, llm, viewerCount, broadcast }) {
  if (!llm || !shouldRewriteWithLlm(ball, viewerCount)) return;
  if (!llm.isEnabled() || !llm.hasBudget('commentary')) return;

  const eventLabel = ball.isWicket ? 'WICKET' : 'SIX';
  const prompt = [
    `Write one energetic, accurate cricket commentary sentence (max 22 words).`,
    `Event: ${eventLabel}. Batter: ${ball.batter}. Bowler: ${ball.bowler}.`,
    `Score is now ${ball.scoreAfter}/${ball.wicketsAfter} after ${ball.oversAfter} overs.`,
    `Do not invent any other numbers or player names.`,
  ].join(' ');

  Promise.resolve()
    .then(async () => {
      const rewritten = await llm.generateText({
        prompt,
        purpose: 'commentary',
        timeoutMs: 3500,
      });
      if (!rewritten) return;

      await Ball.updateOne(
        { matchId: ball.matchId, seq: ball.seq },
        { $set: { commentary: rewritten, commentarySource: 'llm' } },
      );

      if (typeof broadcast === 'function') {
        broadcast(ball.matchId, {
          type: 'commentary',
          matchId: ball.matchId,
          seq: ball.seq,
          commentary: rewritten,
          source: 'llm',
        });
      }
    })
    .catch(() => {});
}

export function validateCommentaryLine(line, ball, teams = DEFAULT_TEAMS) {
  if (typeof line !== 'string') return false;
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 180) return false;

  // Reject any number not present in this ball's own data
  const allowedNumbers = new Set([
    String(ball.over),
    String(ball.ballInOver),
    String(ball.runsOffBat),
    String(ball.extraRuns),
    String(ball.totalRuns),
    String(ball.scoreAfter),
    String(ball.wicketsAfter),
    String(ball.oversAfter),
    String(ball.runRateAfter),
  ]);
  const foundNumbers = trimmed.match(/\d+(?:\.\d+)?/g) || [];
  if (!foundNumbers.every((n) => allowedNumbers.has(n))) return false;

  // Reject mentions of other match players not involved in this ball
  const lower = trimmed.toLowerCase();
  const allowedPlayers = new Set([ball.batter.toLowerCase(), ball.bowler.toLowerCase()]);
  const allPlayers = teams.flatMap((t) => [...(t.batters || []), ...(t.bowlers || [])]);
  for (const player of allPlayers) {
    const pLower = player.toLowerCase();
    if (allowedPlayers.has(pLower)) continue;
    const surname = pLower.split(' ').pop();
    if (lower.includes(pLower) || (surname.length > 2 && new RegExp(`\\b${surname}\\b`, 'i').test(lower))) {
      return false;
    }
  }

  return true;
}

export function parseBatchCommentaryJson(rawText, expectedCount) {
  if (!rawText || typeof rawText !== 'string') return null;
  const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    return null;
  }
  const lines = Array.isArray(parsed) ? parsed : parsed?.lines;
  if (!Array.isArray(lines) || lines.length !== expectedCount) return null;
  return lines;
}

export async function requestBatchCommentary({ balls, teams = DEFAULT_TEAMS, llm, timeoutMs = 20_000 }) {
  if (!balls.length || !llm || !llm.isEnabled() || !llm.hasBudget('commentary')) {
    return balls.map(() => null);
  }

  const compact = balls.map((b, idx) => ({
    i: idx,
    over: `${b.over}.${b.ballInOver}`,
    batter: b.batter,
    bowler: b.bowler,
    runsOffBat: b.runsOffBat,
    extraType: b.extraType,
    totalRuns: b.totalRuns,
    isWicket: b.isWicket,
    scoreAfter: `${b.scoreAfter}/${b.wicketsAfter}`,
  }));

  const prompt = [
    `Generate exactly ${balls.length} vivid one-line cricket commentary lines (1 per item, max 20 words each).`,
    'Use ONLY the batter, bowler, and numbers in each item. Never invent numbers or other players.',
    'Return ONLY valid JSON in the form {"lines":["...", "..."]}.',
    JSON.stringify(compact),
  ].join('\n');

  const raw = await llm.generateText({ prompt, purpose: 'commentary', timeoutMs });
  const lines = parseBatchCommentaryJson(raw, balls.length);
  if (!lines) return balls.map(() => null);

  return balls.map((ball, idx) => {
    const candidate = lines[idx];
    return validateCommentaryLine(candidate, ball, teams) ? candidate.trim() : null;
  });
}
