import { Ball } from '../models/Ball.js';

export function shouldRewriteWithLlm(ball, viewerCount) {
  if (!ball || viewerCount <= 0) return false;
  return Boolean(ball.isWicket) || ball.runsOffBat === 6;
}

/**
 * Rewrites commentary ONLY for wickets/sixes when viewers are connected and budget remains.
 * Always runs fire-and-forget so an LLM failure or latency spike never delays ball delivery.
 */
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
    .catch(() => {
      // Never propagate commentary errors into the live ball pipeline
    });
}
