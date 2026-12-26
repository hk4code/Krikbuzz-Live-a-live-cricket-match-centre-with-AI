import React from 'react';

function badgeLabel(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return 'WD';
  if (ball.extraType === 'no-ball') return 'NB';
  return String(ball.runsOffBat);
}

function badgeClass(ball) {
  if (ball.isWicket) return 'badge wicket';
  if (ball.runsOffBat === 6) return 'badge six';
  if (ball.runsOffBat === 4) return 'badge four';
  return 'badge';
}

export default function LiveTab({ balls, latestSummary }) {
  return (
    <div>
      {latestSummary?.highlights?.length === 3 && (
        <section className="card" aria-label="Innings summary">
          <strong>
            Innings {latestSummary.innings} Summary — {latestSummary.battingTeam} {latestSummary.totalRuns}/{latestSummary.wickets} ({latestSummary.overs})
          </strong>
          <ul style={{ margin: '8px 0 0', paddingLeft: 18, fontSize: '0.88rem', lineHeight: 1.5 }}>
            {latestSummary.highlights.map((h, idx) => (
              <li key={idx}>{h}</li>
            ))}
          </ul>
        </section>
      )}

      {!balls.length ? (
        <section className="card commentary-card" aria-label="Live commentary">
          <div className="empty">Waiting for the next delivery…</div>
        </section>
      ) : (
        <section className="card commentary-card" aria-label="Live ball-by-ball commentary">
          {balls.map((ball) => (
            <article className="ball-item" key={ball.seq}>
              <div className={badgeClass(ball)} aria-label={`Ball result ${badgeLabel(ball)}`}>
                {badgeLabel(ball)}
              </div>
              <div>
                <div className="ball-meta">
                  Inn {ball.innings} • Ov {ball.over}.{ball.ballInOver} • {ball.scoreAfter}/{ball.wicketsAfter}
                  {ball.commentarySource === 'llm' ? ' • AI' : ''}
                </div>
                <div className="ball-text">{ball.commentary}</div>
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
