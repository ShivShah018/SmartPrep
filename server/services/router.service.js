/**
 * Deterministic, sub-millisecond query router.
 *
 * RAG mode is document-grounded by design: once the student has enabled
 * "Answer from Study Materials", content questions must go through retrieval
 * even when they do not literally contain the word "document". Only purely
 * conversational messages (greetings, thanks, capability questions) bypass it.
 */

const GREETINGS_AND_CASUAL = new Set([
  'hi', 'hello', 'hey', 'heya', 'hola', 'greetings', 'yo', 'sup', 'wassup',
  "what's up", 'whats up', 'how are you', 'how r u', 'how are u', 'hru',
  'how are you doing', 'how is it going', 'how do you do',
  'good', 'i am good', 'im good', "i'm good", 'doing good', 'great', 'awesome', 'fine', 'cool',
  'thanks', 'thank you', 'thx', 'ty', 'ok', 'okay',
  'bye', 'goodbye', 'see you', 'see ya', 'nice to meet you',
  'good morning', 'good afternoon', 'good evening', 'good night',
  'who are you', 'who are you?', 'what can you do', 'what can you do?',
  'help', 'help me', 'tell me a joke', 'explain what you can do',
]);

const CASUAL_PREFIXES = [
  'hi ', 'hello ', 'hey ', 'thanks ', 'thank you ', 'good morning', 'good afternoon', 'good evening',
  'how are ', 'how r ', 'nice to meet ',
];

const ANALYSIS_INTENT_KEYWORDS = [
  'analyze', 'pyq', 'pyqs', 'past paper', 'past papers', 'repeated question',
  'repeated questions', 'important topics from papers', 'unit-wise frequency',
  'compare syllabus with pyqs', 'question pattern',
];

function isCasual(trimmed) {
  const normalized = trimmed.replace(/[!.?,;:]+$/g, '').trim();
  if (GREETINGS_AND_CASUAL.has(normalized)) return true;
  if (CASUAL_PREFIXES.some((prefix) => normalized.startsWith(prefix)) && normalized.length <= 40) {
    return true;
  }
  return false;
}

export function classifyQuery({ query, mode = 'rag', documentCount = 0 } = {}) {
  const t0 = Date.now();
  const trimmed = (query || '').trim().toLowerCase();

  if (mode === 'general') {
    return { route: 'GENERAL', reason: 'general-mode', durationMs: Date.now() - t0 };
  }

  if (!trimmed) {
    return { route: 'GENERAL', reason: 'empty-query', durationMs: Date.now() - t0 };
  }

  if (isCasual(trimmed)) {
    return { route: 'GENERAL', reason: 'casual-conversation', durationMs: Date.now() - t0 };
  }

  if (ANALYSIS_INTENT_KEYWORDS.some((keyword) => trimmed.includes(keyword))) {
    return {
      route: 'RAG',
      reason: 'analysis-intent',
      documentCount,
      durationMs: Date.now() - t0,
    };
  }

  return {
    route: 'RAG',
    reason: documentCount === 0 ? 'rag-mode-no-documents' : 'rag-mode-documents',
    documentCount,
    durationMs: Date.now() - t0,
  };
}
