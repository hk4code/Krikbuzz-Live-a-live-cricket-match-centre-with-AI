import React from 'react';

export default function ScoreHeader({ title, state, status, user, onOpenAuth, onLogout }) {
  const statusLabel = status === 'live' ? 'LIVE' : status === 'reconnecting' ? 'Reconnecting…' : 'Connecting…';
  const scoreText = state ? `${state.battingTeam} ${state.runs}/${state.wickets}` : 'Loading…';
  const oversText = state ? `${state.overs} ov` : '';
  const rrText = state ? `RR ${state.runRate}` : '';

  return (
    <header className="card score-header">
      <div className="header-top">
        <div className="brand">
          <span className={`dot ${status === 'live' ? '' : 'reconnecting'}`} aria-hidden="true" />
          <span>Krikbuzz Live</span>
        </div>
        <div className="row-inline">
          <span className={`status-pill ${status === 'live' ? 'live' : 'reconnecting'}`}>
            {statusLabel}
          </span>
          {user ? (
            <button type="button" className="btn small" onClick={onLogout}>
              Sign out
            </button>
          ) : (
            <button type="button" className="btn small primary" onClick={onOpenAuth}>
              Sign in
            </button>
          )}
        </div>
      </div>

      <div className="score-meta">{title}</div>

      <div className="score-row" aria-live="polite" aria-atomic="true">
        <div className="score-big">{scoreText}</div>
        <div className="score-meta">
          {oversText} {rrText ? `• ${rrText}` : ''}
        </div>
      </div>

      {state?.target !== null && state?.target !== undefined && (
        <div className="score-meta">
          Target: {state.target} • Need {Math.max(0, state.target - state.runs)} runs
        </div>
      )}

      {state && (
        <div className="players-strip">
          <span>Striker: <strong>{state.striker}</strong></span>
          <span>Non-striker: <strong>{state.nonStriker}</strong></span>
          <span>Bowler: <strong>{state.bowler}</strong></span>
        </div>
      )}
    </header>
  );
}
