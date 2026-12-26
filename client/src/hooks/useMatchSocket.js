import { useEffect, useRef, useState } from 'react';

const BASE_DELAY_MS = 500;
const MAX_DELAY_MS = 10_000;
const SCORECARD_KEY = 'krikbuzz_last_scorecard';

function loadCachedScorecard() {
  try {
    return JSON.parse(localStorage.getItem(SCORECARD_KEY) || 'null');
  } catch {
    return null;
  }
}

function saveCachedScorecard(title, state) {
  try {
    const updatedAt = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    localStorage.setItem(SCORECARD_KEY, JSON.stringify({ title, state, updatedAt }));
    return updatedAt;
  } catch {
    return '';
  }
}

export function useMatchSocket(matchId = 'demo') {
  const cached = loadCachedScorecard();
  const [balls, setBalls] = useState([]);
  const [matchState, setMatchState] = useState(cached?.state || null);
  const [matchTitle, setMatchTitle] = useState(cached?.title || 'India vs Australia — Live T20');
  const [lastUpdated, setLastUpdated] = useState(cached?.updatedAt || '');
  const [isOffline, setIsOffline] = useState(typeof navigator !== 'undefined' ? !navigator.onLine : false);
  const [leaderboard, setLeaderboard] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [latestSummary, setLatestSummary] = useState(null);
  const [status, setStatus] = useState('connecting');
  const [error, setError] = useState('');

  const lastSeqRef = useRef(0);
  const attemptRef = useRef(0);
  const reconnectTimerRef = useRef(null);
  const unmountedRef = useRef(false);

  useEffect(() => {
    unmountedRef.current = false;

    async function bootstrap() {
      try {
        const [matchRes, lbRes, chatRes, sumRes] = await Promise.all([
          fetch('/api/matches'),
          fetch(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
          fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`),
          fetch(`/api/matches/${encodeURIComponent(matchId)}/summaries`),
        ]);
        if (matchRes.ok) {
          const data = await matchRes.json();
          const m = data.matches?.find((item) => (item.matchId || item.id) === matchId);
          if (m) {
            setMatchTitle(m.title);
            setMatchState(m.state);
            // Start initial WS replay from the recent 60 balls displayed in the UI rather than seq=0
            if (lastSeqRef.current === 0 && Number.isInteger(m.lastSeq) && m.lastSeq > 60) {
              lastSeqRef.current = m.lastSeq - 60;
            }
            const ts = saveCachedScorecard(m.title, m.state);
            if (ts) setLastUpdated(ts);
          }
        }
        if (lbRes.ok) {
          const lb = await lbRes.json();
          setLeaderboard(lb.leaderboard || []);
        }
        if (chatRes.ok) {
          const ch = await chatRes.json();
          setChatMessages(ch.messages || []);
        }
        if (sumRes.ok) {
          const sm = await sumRes.json();
          if (sm.summaries?.length) setLatestSummary(sm.summaries[0]);
        }
      } catch {
        if (!unmountedRef.current) setError('Unable to load initial match data.');
      }
    }

    function connect() {
      if (unmountedRef.current) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const since = lastSeqRef.current;
      const url = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
      const ws = new WebSocket(url);

      ws.onopen = () => {
        attemptRef.current = 0;
        setStatus('live');
        setError('');
      };

      ws.onmessage = (event) => {
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === 'ball') {
          if (msg.seq <= lastSeqRef.current) return;
          lastSeqRef.current = msg.seq;
          if (msg.state) {
            setMatchState(msg.state);
            const ts = saveCachedScorecard(matchTitle, msg.state);
            if (ts) setLastUpdated(ts);
          }
          setBalls((prev) => {
            if (prev.some((b) => b.seq === msg.seq)) return prev;
            return [msg, ...prev].slice(0, 60);
          });
        } else if (msg.type === 'commentary') {
          setBalls((prev) =>
            prev.map((b) =>
              b.seq === msg.seq
                ? { ...b, commentary: msg.commentary, commentarySource: msg.source || 'llm' }
                : b,
            ),
          );
        } else if (msg.type === 'leaderboard') {
          setLeaderboard(msg.leaderboard || []);
        } else if (msg.type === 'chat') {
          setChatMessages((prev) => {
            if (prev.some((c) => c.id === msg.id)) return prev;
            return [...prev, msg].slice(-80);
          });
        } else if (msg.type === 'innings_summary') {
          setLatestSummary(msg);
        }
      };

      ws.onclose = () => {
        if (unmountedRef.current) return;
        setStatus('reconnecting');
        const exp = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attemptRef.current);
        const jitter = Math.random() * 400;
        attemptRef.current += 1;
        reconnectTimerRef.current = setTimeout(connect, exp + jitter);
      };

      ws.onerror = () => {
        ws.close();
      };

      return ws;
    }

    let socket = null;
    bootstrap().finally(() => {
      if (!unmountedRef.current) {
        socket = connect();
      }
    });

    const handleOnline = () => {
      setIsOffline(false);
      bootstrap();
    };
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      unmountedRef.current = true;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      socket?.close();
    };
  }, [matchId]);

  return {
    balls,
    matchState,
    matchTitle,
    lastUpdated,
    isOffline,
    leaderboard,
    setLeaderboard,
    chatMessages,
    setChatMessages,
    latestSummary,
    status,
    error,
  };
}
