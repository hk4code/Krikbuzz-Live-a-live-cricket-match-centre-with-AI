import React, { useState } from 'react';

function decodeHtml(str) {
  const el = document.createElement('textarea');
  el.innerHTML = str;
  return el.value;
}

export default function ChatTab({ matchId, messages, token, onOpenAuth }) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  async function handleSend(e) {
    e.preventDefault();
    if (!token) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError('');
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Message could not be sent');
        return;
      }
      setText('');
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="card" aria-label="Live fan chat">
      <div className="chat-list" aria-live="polite">
        {messages.length === 0 ? (
          <div className="empty">No chat messages yet. Say hello!</div>
        ) : (
          messages.map((m) => (
            <div className="chat-msg" key={m.id}>
              <strong>{decodeHtml(m.userName)}: </strong>
              <span>{decodeHtml(m.text)}</span>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSend}>
        <div className="field">
          <label htmlFor="chat-input" className="sr-only">Chat message</label>
          <div className="row-inline">
            <input
              id="chat-input"
              className="input"
              maxLength={300}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={token ? 'Cheer for your team…' : 'Sign in to chat'}
            />
            <button type="submit" className="btn primary" disabled={sending}>
              {token ? (sending ? '…' : 'Send') : 'Sign in'}
            </button>
          </div>
        </div>
        {error && <div className="feedback error" role="alert">{error}</div>}
      </form>
    </section>
  );
}
