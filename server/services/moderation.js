const BANNED_TERMS = [
  // English
  'idiot', 'idiots', 'stupid', 'bastard', 'bastards', 'bitch', 'bitches', 'bitching', 'bitchy',
  'fuck', 'fucking', 'fucker', 'fuckers', 'fucked', 'shit', 'shitty', 'asshole', 'assholes',
  'moron', 'morons', 'slut', 'sluts', 'loser', 'losers',
  // Hindi / Hinglish (romanized + Devanagari)
  'chutiya', 'chutiye', 'chutya', 'chutiyapa', 'bc', 'mc', 'bsdk', 'madarchod', 'bhenchod', 'bhosdike',
  'gandu', 'gandus', 'harami', 'haramis', 'kamina', 'kamine', 'kaminey',
  'kutta', 'kutte', 'kutti', 'saala', 'saale', 'sala', 'ullu', 'bekoof', 'bewakoof',
  'bakwas', 'gadha', 'gadhe', 'nalayak',
  'चूतिया', 'चूतिये', 'चूतियापा', 'मादरचोद', 'बहनचोद', 'भोसड़ीके', 'गांडू', 'हरामी', 'कमीना', 'कमीने', 'कुत्ता', 'कुत्ते', 'गधा', 'गधे',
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
    .replace(/([a-z])!([a-z])/g, '$1i$2')
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[!?.,_*+\-/:;"'()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function checkLocalModeration(text) {
  const normalized = normalizeText(text);
  const words = normalized ? normalized.split(' ') : [];
  const wordSet = new Set(words);

  // Match whole words only so benign words like "masala" or "Salah" are never flagged
  for (const term of BANNED_TERMS) {
    if (wordSet.has(term)) {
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
