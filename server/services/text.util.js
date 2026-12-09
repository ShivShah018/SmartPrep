const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'by', 'can', 'could', 'did', 'do',
  'does', 'for', 'from', 'had', 'has', 'have', 'he', 'her', 'his', 'how', 'i', 'if',
  'in', 'into', 'is', 'it', 'its', 'me', 'my', 'of', 'on', 'or', 'our', 'she', 'should',
  'so', 'that', 'the', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'to',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with',
  'would', 'you', 'your', 'explain', 'describe', 'define', 'discuss', 'state', 'write',
  'give', 'list', 'show', 'mention', 'briefly', 'detail', 'details', 'concept', 'concepts',
  'question', 'questions', 'answer', 'according', 'uploaded', 'document', 'documents',
  'notes', 'note', 'material', 'materials', 'page', 'pages', 'pdf', 'file', 'files',
  'also', 'using', 'use', 'used', 'various', 'different', 'types', 'type', 'following',
  'example', 'examples', 'suitable', 'help', 'discuss', 'compare', 'difference', 'between',
  // Analysis-specific prompt verbs. These are not topics; keeping them caused
  // compound topics to be split (e.g. "tree traversal" polluted by "write").
  'implement', 'implementation', 'operations', 'operation', 'approach', 'methods',
  'method', 'techniques', 'technique', 'ways', 'way', 'work', 'works', 'running',
  'complexity', 'construct', 'construction', 'keys', 'iterative', 'write', 'algorithm',
]);

const ACADEMIC_STOPWORDS = new Set([
  'unit', 'units', 'module', 'modules', 'chapter', 'chapters', 'section', 'sections',
  'topic', 'topics', 'syllabus', 'course', 'paper', 'papers', 'year', 'marks', 'mark',
  'credit', 'credits', 'hours', 'exam', 'examination', 'semester', 'max', 'time',
  'total', 'introduction', 'overview', 'fundamentals', 'basics', 'basic', 'advanced',
  'prerequisite', 'prerequisites', 'objective', 'objectives', 'outcome', 'outcomes',
  'textbook', 'textbooks', 'reference', 'references', 'evaluation', 'assessment',
]);

export const STOP_WORDS = new Set([...STOPWORDS, ...ACADEMIC_STOPWORDS]);

export function stem(token) {
  if (token.length <= 3) return token;

  let stemmed = token;

  // Plural handling first, so "queues" -> "queue" and "studies" -> "study".
  // Blindly stripping "es" used to produce "queu" and "valu", which broke
  // topic matching between syllabus wording and question wording.
  if (/ies$/.test(stemmed) && stemmed.length > 4) {
    stemmed = stemmed.replace(/ies$/, 'y');
  } else if (/(sses|shes|ches|xes|zes)$/.test(stemmed)) {
    stemmed = stemmed.replace(/es$/, '');
  } else if (/s$/.test(stemmed) && !/ss$/.test(stemmed)) {
    stemmed = stemmed.replace(/s$/, '');
  }

  return stemmed
    .replace(/edly$/, '')
    .replace(/ing$/, '')
    .replace(/ed$/, '');
}

export function tokenize(text, { keepStopwords = false } = {}) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.]+/g, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^\.+|\.+$/g, ''))
    .filter((token) => token.length > 1)
    .filter((token) => keepStopwords || !STOP_WORDS.has(token))
    .map(stem);
}

export function significantTokens(text) {
  return tokenize(text).filter((token) => token.length >= 4);
}

export function normalizeWhitespace(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

export function truncate(text, maxLength = 220) {
  const clean = normalizeWhitespace(text);
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

export function titleCase(text) {
  return String(text || '')
    .split(/\s+/)
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word))
    .join(' ');
}

export function uniqueBy(items, keyFn) {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = keyFn(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export function jaccardTokens(tokensA, tokensB) {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const token of setA) if (setB.has(token)) intersection += 1;
  return intersection / (setA.size + setB.size - intersection);
}

export function romanToNumber(value) {
  const roman = String(value || '').toUpperCase();
  if (!/^[IVXLCDM]+$/.test(roman)) return Number.parseInt(roman, 10) || null;
  const map = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < roman.length; i++) {
    const current = map[roman[i]] || 0;
    const next = map[roman[i + 1]] || 0;
    total += current < next ? -current : current;
  }
  return total || null;
}
