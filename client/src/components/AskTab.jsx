import React, { useState } from 'react';

const SUGGESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who is the top bowler?',
  'What is the current run rate?',
];

export default function AskTab({ matchId }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [source, setSource] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function askQuestion(q) {
    const trimmed = q.trim();
    if (!trimmed) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not answer question');
        return;
      }
      setAnswer(data.answer);
      setSource(data.source || '');
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card" aria-label="Ask match stats assistant">
      <div className="chips">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            className="btn small"
            onClick={() => {
              setQuestion(s);
              askQuestion(s);
            }}
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          askQuestion(question);
        }}
      >
        <div className="field">
          <label htmlFor="ask-input">Ask about the live match</label>
          <div className="row-inline">
            <input
              id="ask-input"
              className="input"
              maxLength={300}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. What happened in the last over?"
            />
            <button type="submit" className="btn primary" disabled={loading}>
              {loading ? '…' : 'Ask'}
            </button>
          </div>
        </div>
      </form>

      {error && <div className="feedback error" role="alert">{error}</div>}
      {answer && (
        <div className="card" style={{ marginTop: 10, marginBottom: 0, background: 'var(--bg)' }} role="status">
          <div className="ball-text">{answer}</div>
          {source && <div className="score-meta" style={{ marginTop: 6 }}>Source: {source}</div>}
        </div>
      )}
    </section>
  );
}
