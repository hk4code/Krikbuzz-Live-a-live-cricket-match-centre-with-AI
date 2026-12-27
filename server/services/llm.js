import mongoose from 'mongoose';
import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';
import { LlmQuota } from '../models/LlmQuota.js';

const MINUTE_MS = 60_000;

const PT_DATE_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// Gemini API RPD quotas officially reset at midnight Pacific time (America/Los_Angeles)
export function pacificToday(now = Date.now()) {
  return PT_DATE_FORMAT.format(new Date(now));
}

export function createLlmClient({
  apiKey = env.geminiApiKey,
  model = env.geminiModel || 'gemini-3.5-flash-lite',
  rpmLimit = env.llmRpmLimit || 12,
  rpdLimit = env.llmRpdLimit || 450,
  commentaryRpdLimit = env.llmCommentaryRpdLimit || 300,
  reserveRatio = 0.25,
  persistQuota = false,
  quotaKey = 'daily',
  nowFn = Date.now,
  generateFn = null,
} = {}) {
  let sdkClient = null;
  let minuteHits = [];
  let currentDate = pacificToday(nowFn());
  let dayCount = 0;
  let commentaryDayCount = 0;
  let cooldownUntil = 0;
  let loadedFromDb = false;

  function prune(now) {
    minuteHits = minuteHits.filter((ts) => ts > now - MINUTE_MS);
    const today = pacificToday(now);
    if (today !== currentDate) {
      currentDate = today;
      dayCount = 0;
      commentaryDayCount = 0;
    }
  }

  async function loadQuota() {
    if (!persistQuota || mongoose.connection.readyState !== 1) return;
    const today = pacificToday(nowFn());
    const doc = await LlmQuota.findOne({ key: `${quotaKey}:${today}` }).lean();
    currentDate = today;
    dayCount = doc?.totalCount || 0;
    commentaryDayCount = doc?.commentaryCount || 0;
    loadedFromDb = true;
  }

  async function incrementPersistedQuota(purpose) {
    if (!persistQuota || mongoose.connection.readyState !== 1) return;
    const today = pacificToday(nowFn());
    const incCommentary = purpose === 'commentary' ? 1 : 0;

    await LlmQuota.updateOne(
      { key: `${quotaKey}:${today}` },
      {
        $setOnInsert: { date: today },
        $inc: { totalCount: 1, commentaryCount: incCommentary },
      },
      { upsert: true },
    );
  }

  function hasBudget(purpose = 'ask') {
    const now = nowFn();
    if (now < cooldownUntil) return false;
    prune(now);

    if (minuteHits.length >= rpmLimit) return false;
    if (dayCount >= rpdLimit) return false;

    // Reserve daily quota for ask/moderation and cap commentary at 300 requests/day
    if (purpose === 'commentary') {
      if (commentaryDayCount >= commentaryRpdLimit) return false;
      const reserved = Math.max(1, Math.floor(rpdLimit * reserveRatio));
      if (rpdLimit - dayCount <= reserved) return false;
    }

    return true;
  }

  function isEnabled() {
    return typeof generateFn === 'function' || Boolean(apiKey && apiKey.trim() && !apiKey.startsWith('replace-'));
  }

  async function callWithTimeout(promise, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('LLM timeout')), timeoutMs);
      promise.then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  async function generateText({ prompt, systemInstruction = '', purpose = 'ask', timeoutMs = 4000 }) {
    if (!isEnabled()) return null;
    if (persistQuota && !loadedFromDb) {
      await loadQuota().catch(() => {});
    }
    if (!hasBudget(purpose)) return null;

    const now = nowFn();
    minuteHits.push(now);
    dayCount += 1;
    if (purpose === 'commentary') {
      commentaryDayCount += 1;
    }
    incrementPersistedQuota(purpose).catch(() => {});

    try {
      if (typeof generateFn === 'function') {
        const text = await callWithTimeout(generateFn({ prompt, systemInstruction, purpose, model }), timeoutMs);
        return typeof text === 'string' && text.trim() ? text.trim() : null;
      }

      if (!sdkClient) {
        sdkClient = new GoogleGenAI({ apiKey });
      }

      const response = await callWithTimeout(
        sdkClient.models.generateContent({
          model,
          contents: prompt,
          config: systemInstruction ? { systemInstruction } : undefined,
        }),
        timeoutMs,
      );

      const text = response?.text;
      return typeof text === 'string' && text.trim() ? text.trim() : null;
    } catch (err) {
      const status = err?.status || err?.code;
      if (status === 429 || String(err?.message || '').includes('429')) {
        cooldownUntil = nowFn() + MINUTE_MS;
      }
      return null;
    }
  }

  return {
    isEnabled,
    hasBudget,
    loadQuota,
    generateText,
    getStats() {
      prune(nowFn());
      return {
        enabled: isEnabled(),
        model,
        minuteUsed: minuteHits.length,
        rpmLimit,
        dayUsed: dayCount,
        rpdLimit,
        commentaryDayUsed: commentaryDayCount,
        commentaryRpdLimit,
      };
    },
  };
}

export const defaultLlm = createLlmClient({ persistQuota: true });
