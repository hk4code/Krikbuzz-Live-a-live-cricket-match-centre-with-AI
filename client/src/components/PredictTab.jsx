import React, { useEffect, useState } from 'react';

const BUCKETS = ['0-5', '6-10', '11+'];

function isSelectionStillOpen(matchState, innings, over) {
  if (!matchState) return true;
  if (innings < matchState.innings) return false;
  if (innings > matchState.innings) return true;
  const currentOver = Math.floor((matchState.legalBalls || 0) / 6) + 1;
  if (over < currentOver) return false;
  if (over === currentOver && matchState.overStarted) return false;
  return true;
}

export default function PredictTab({ matchId, matchState, token, leaderboard, onOpenAuth }) {
  const currentInnings = matchState?.innings || 1;
  const currentOver = Math.floor((matchState?.legalBalls || 0) / 6) + 1;
  const suggestedOver = matchState?.overStarted ? Math.min(20, currentOver + 1) : currentOver;

  const [innings, setInnings] = useState(currentInnings);
  const [over, setOver] = useState(suggestedOver);
  const [bucket, setBucket] = useState('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [isError, setIsError] = useState(false);
  const [myPredictions, setMyPredictions] = useState([]);

  // Only advance the form if the user's selected (innings, over) has already started/passed
  useEffect(() => {
    if (!isSelectionStillOpen(matchState, innings, over)) {
      setInnings(currentInnings);
      setOver(suggestedOver);
    }
  }, [matchState, innings, over, currentInnings, suggestedOver]);

  useEffect(() => {
    if (!token) {
      setMyPredictions([]);
      return;
    }
    fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions/me`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : { predictions: [] }))
      .then((d) => setMyPredictions(d.predictions || []))
      .catch(() => {});
  }, [matchId, token, feedback]);

  async function submitPrediction(e) {
    e.preventDefault();
    if (!token) {
      onOpenAuth();
      return;
    }
    setSubmitting(true);
    setFeedback('');
    setIsError(false);

    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ innings: Number(innings), over: Number(over), bucket }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIsError(true);
        setFeedback(data.error || 'Could not save prediction');
        return;
      }
      setFeedback(`Predicted ${bucket} runs for Inn ${innings}, Over ${over}.`);
    } catch {
      setIsError(true);
      setFeedback('Network error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <section className="card" aria-label="Submit over prediction">
        <div className="score-meta" style={{ marginBottom: 10 }}>
          Exact bucket: 10 pts • Adjacent: 3 pts • 0-5 and 11+ are not adjacent
        </div>

        <form onSubmit={submitPrediction}>
          <div className="row-inline" style={{ marginBottom: 10 }}>
            <div className="field" style={{ flex: 1, marginBottom: 0 }}>
              <label htmlFor="pred-innings">Innings</label>
              <select
                id="pred-innings"
                className="input"
                value={innings}
                onChange={(e) => setInnings(Number(e.target.value))}
              >
                <option value={1}>Innings 1</option>
                <option value={2}>Innings 2</option>
              </select>
            </div>
            <div className="field" style={{ flex: 1, marginBottom: 0 }}>
              <label htmlFor="pred-over">Over (1-20)</label>
              <input
                id="pred-over"
                type="number"
                min={1}
                max={20}
                className="input"
                value={over}
                onChange={(e) => setOver(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="bucket-grid" role="group" aria-label="Runs bucket">
            {BUCKETS.map((b) => (
              <button
                key={b}
                type="button"
                className={`btn ${bucket === b ? 'primary' : ''}`}
                aria-pressed={bucket === b}
                onClick={() => setBucket(b)}
              >
                {b}
              </button>
            ))}
          </div>

          <button type="submit" className="btn primary" style={{ width: '100%' }} disabled={submitting}>
            {token ? (submitting ? 'Submitting…' : 'Lock Prediction') : 'Sign in to Predict'}
          </button>
        </form>

        {feedback && (
          <div className={`feedback ${isError ? 'error' : ''}`} role="status">
            {feedback}
          </div>
        )}
      </section>

      {myPredictions.length > 0 && (
        <section className="card" aria-label="My recent predictions">
          <strong>Your Predictions</strong>
          {myPredictions.slice(0, 6).map((p) => (
            <div className="list-item" key={p._id}>
              <span>Inn {p.innings} • Ov {p.over} ({p.bucket})</span>
              <span className="score-meta">
                {p.status === 'scored' ? `${p.actualRuns} runs • +${p.points} pts` : p.status}
              </span>
            </div>
          ))}
        </section>
      )}

      <section className="card" aria-label="Leaderboard">
        <strong>Leaderboard</strong>
        {leaderboard.length === 0 ? (
          <div className="empty">No scored predictions yet.</div>
        ) : (
          leaderboard.map((row, idx) => (
            <div className="list-item" key={row.userId}>
              <span>#{idx + 1} {row.name}</span>
              <strong>{row.points} pts</strong>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
