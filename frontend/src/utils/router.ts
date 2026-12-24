/**
 * Client-side fast query router for immediate UI badge and status
 * initialization. It mirrors the server router: once "Answer from Study
 * Materials" (RAG) is selected, only purely conversational messages bypass
 * retrieval. A content question must never be labelled "general" purely
 * because it lacks the word "document".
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
  'hi ', 'hello ', 'hey ', 'thanks ', 'thank you ', 'good morning',
  'good afternoon', 'good evening', 'how are ', 'how r ', 'nice to meet ',
];

function isCasual(trimmed: string): boolean {
  const normalized = trimmed.replace(/[!.?,;:]+$/g, '').trim();
  if (GREETINGS_AND_CASUAL.has(normalized)) return true;
  if (CASUAL_PREFIXES.some((prefix) => normalized.startsWith(prefix)) && normalized.length <= 40) {
    return true;
  }
  return false;
}

export function classifyQueryClient(
  query: string,
  mode: 'rag' | 'general' = 'rag'
): 'general' | 'rag' {
  if (mode === 'general') return 'general';

  const trimmed = (query || '').trim().toLowerCase();
  if (!trimmed) return 'general';
  if (isCasual(trimmed)) return 'general';

  return 'rag';
}
