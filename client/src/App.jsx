import React, { useState } from 'react';
import { useMatchSocket } from './hooks/useMatchSocket.js';
import ScoreHeader from './components/ScoreHeader.jsx';
import AuthBar from './components/AuthBar.jsx';
import LiveTab from './components/LiveTab.jsx';
import PredictTab from './components/PredictTab.jsx';
import ChatTab from './components/ChatTab.jsx';
import AskTab from './components/AskTab.jsx';

const TABS = [
  { id: 'live', label: 'Live' },
  { id: 'predict', label: 'Predict' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask' },
];

function loadSavedAuth() {
  try {
    const token = localStorage.getItem('krikbuzz_token') || '';
    const user = JSON.parse(localStorage.getItem('krikbuzz_user') || 'null');
    return token && user ? { token, user } : { token: '', user: null };
  } catch {
    return { token: '', user: null };
  }
}

export default function App() {
  const matchId = 'demo';
  const [tab, setTab] = useState('live');
  const [showAuth, setShowAuth] = useState(false);
  const [auth, setAuth] = useState(loadSavedAuth);

  const {
    balls, matchState, matchTitle, lastUpdated, isOffline,
    leaderboard, chatMessages, latestSummary, status, error,
  } = useMatchSocket(matchId);

  function handleAuth(token, user) {
    setAuth({ token, user });
    localStorage.setItem('krikbuzz_token', token);
    localStorage.setItem('krikbuzz_user', JSON.stringify(user));
  }

  function handleLogout() {
    setAuth({ token: '', user: null });
    localStorage.removeItem('krikbuzz_token');
    localStorage.removeItem('krikbuzz_user');
  }

  function handleTabKeyDown(e, index) {
    if (e.key === 'ArrowRight') {
      setTab(TABS[(index + 1) % TABS.length].id);
    } else if (e.key === 'ArrowLeft') {
      setTab(TABS[(index - 1 + TABS.length) % TABS.length].id);
    }
  }

  return (
    <main className="app-shell">
      <ScoreHeader
        title={matchTitle}
        state={matchState}
        status={status}
        user={auth.user}
        onOpenAuth={() => setShowAuth(true)}
        onLogout={handleLogout}
      />

      {isOffline && (
        <div className="banner" role="status">
          Offline: last updated {lastUpdated || 'unknown'}
        </div>
      )}

      {!isOffline && status === 'reconnecting' && (
        <div className="banner" role="status">
          Connection lost — reconnecting and syncing missed balls…
        </div>
      )}

      {error && (
        <div className="banner error" role="alert">
          {error}
        </div>
      )}

      {showAuth && <AuthBar onAuth={handleAuth} onClose={() => setShowAuth(false)} />}

      <nav className="tabs" role="tablist" aria-label="Match centre sections">
        {TABS.map((t, idx) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`panel-${t.id}`}
            className="tab-btn"
            onClick={() => setTab(t.id)}
            onKeyDown={(e) => handleTabKeyDown(e, idx)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'live' && <LiveTab balls={balls} latestSummary={latestSummary} />}
        {tab === 'predict' && (
          <PredictTab
            matchId={matchId}
            matchState={matchState}
            token={auth.token}
            leaderboard={leaderboard}
            onOpenAuth={() => setShowAuth(true)}
          />
        )}
        {tab === 'chat' && (
          <ChatTab
            matchId={matchId}
            messages={chatMessages}
            token={auth.token}
            onOpenAuth={() => setShowAuth(true)}
          />
        )}
        {tab === 'ask' && <AskTab matchId={matchId} />}
      </div>
    </main>
  );
}
