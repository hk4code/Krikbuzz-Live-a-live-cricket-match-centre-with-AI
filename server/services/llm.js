import { GoogleGenAI } from '@google/genai';
import { env } from '../config/env.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

export function createLlmClient({
  apiKey = env.geminiApiKey,
  model = env.geminiModel || 'gemini-3.5-flash-lite',
  rpmLimit = env.llmRpmLimit || 10,
  rpdLimit = env.llmRpdLimit || 200,
  reserveRatio = 0.25,
  generateFn = null,
} = {}) {
  let sdkClient = null;
  let minuteHits = [];
  let dayHits = [];
  let cooldownUntil = 0;

  function prune(now) {
    minuteHits = minuteHits.filter((ts) => ts > now - MINUTE_MS);
    dayHits = dayHits.filter((ts) => ts > now - DAY_MS);
  }

  function hasBudget(purpose = 'ask') {
    const now = Date.now();
    if (now < cooldownUntil) return false;
    prune(now);

    if (minuteHits.length >= rpmLimit) return false;
    if (dayHits.length >= rpdLimit) return false;

    // Reserve daily quota so ask and moderation stay available during busy matches
    if (purpose === 'commentary') {
      const reserved = Math.max(1, Math.floor(rpdLimit * reserveRatio));
      if (rpdLimit - dayHits.length <= reserved) return false;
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
    if (!hasBudget(purpose)) return null;

    const now = Date.now();
    minuteHits.push(now);
    dayHits.push(now);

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
        cooldownUntil = Date.now() + MINUTE_MS;
      }
      return null;
    }
  }

  return {
    isEnabled,
    hasBudget,
    generateText,
    getStats() {
      prune(Date.now());
      return {
        enabled: isEnabled(),
        model,
        minuteUsed: minuteHits.length,
        rpmLimit,
        dayUsed: dayHits.length,
        rpdLimit,
      };
    },
  };
}

export const defaultLlm = createLlmClient();
