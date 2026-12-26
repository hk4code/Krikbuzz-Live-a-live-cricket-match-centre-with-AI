const BANNED_TERMS = [
  // English
  'idiot', 'stupid', 'bastard', 'bitch', 'fuck', 'fucking', 'shit', 'asshole', 'moron', 'slut', 'loser',
  // Hindi / Hinglish (romanized + Devanagari)
  'chutiya', 'chutya', 'bc', 'mc', 'madarchod', 'bhenchod', 'bhosdike', 'gandu', 'harami', 'kamina',
  'kutta', 'saala', 'sala', 'ullu', 'bekoof', 'bewakoof', 'bakwas', 'gadha', 'nalayak',
  'चूतिया', 'मादरचोद', 'बहनचोद', 'भोसड़ीके', 'गांडू', 'हरामी', 'कमीना', 'कुत्ता', 'गधा',
];

const LLM_TIMEOUT_MS = 1500;

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeText(input) {
  return input
    .toLowerCase()
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[._\-*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function checkLocalModeration(text) {
  const normalized = normalizeText(text);
  const words = normalized.split(' ');
  for (const term of BANNED_TERMS) {
    if (term.length <= 2) {
      if (words.includes(term)) return { flagged: true, reason: 'local-blocklist', term };
    } else if (normalized.includes(term)) {
      return { flagged: true, reason: 'local-blocklist', term };
    }
  }
  return { flagged: false, reason: 'clean' };
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('moderation timeout')), ms);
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

export async function moderateText(text, { llmModerate = null, timeoutMs = LLM_TIMEOUT_MS } = {}) {
  const local = checkLocalModeration(text);
  if (local.flagged) return { ...local, source: 'local' };

  if (typeof llmModerate !== 'function') {
    return { flagged: false, reason: 'clean', source: 'local' };
  }

  try {
    const llmResult = await withTimeout(llmModerate(text), timeoutMs);
    if (llmResult && typeof llmResult.flagged === 'boolean') {
      return {
        flagged: llmResult.flagged,
        reason: llmResult.reason || (llmResult.flagged ? 'llm-flagged' : 'clean'),
        source: 'llm',
      };
    }
  } catch {
    // If LLM fails or times out, fall back to the local moderation result
  }

  return { ...local, source: 'local-fallback' };
}
