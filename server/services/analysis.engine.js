import {
  tokenize,
  normalizeWhitespace,
  truncate,
  uniqueBy,
  romanToNumber,
} from './text.util.js';

/**
 * Deterministic course-analysis engine.
 *
 * Every number produced here is derived from extracted document text:
 * - syllabus units/topics are parsed from explicit syllabus headings,
 * - PYQ topics are clusters of phrases that actually recur across papers,
 * - frequency = number of distinct papers containing a mapped question,
 * - cross-document coverage is checked against the notes' page text,
 * - priority is a transparent, documented score, not an AI opinion.
 *
 * Gemini is intentionally not used for counting or evidence. Free-form model
 * output cannot reliably count occurrences, so counts are computed here and
 * uncertain question-to-topic matches are explicitly flagged.
 */

const ACRONYMS = new Set([
  'bfs', 'dfs', 'bst', 'avl', 'adc', 'tcp', 'udp', 'http', 'https', 'api',
  'dbms', 'sql', 'os', 'cn', 'ai', 'ml', 'nlp', 'cpu', 'ram', 'rom', 'dns',
  'ip', 'tls', 'ssl', 'json', 'xml', 'html', 'css', 'js', 'ui', 'ux', 'oop',
]);

const GENERIC_TOPIC_TOKENS = new Set([
  'operation', 'algorithm', 'time', 'complexity', 'example', 'structure',
  'method', 'application', 'technique', 'system', 'process', 'concept',
  'type', 'following', 'various', 'different', 'suitable', 'real', 'world',
  'primary', 'major', 'basic', 'given', 'sample', 'advantage', 'disadvantage',
  'limitation', 'property', 'feature', 'role', 'use', 'used', 'using', 'way',
  'case', 'best', 'average', 'worst', 'term', 'step', 'detail', 'brief',
]);

const SYLLABUS_SKIP_LINE = /^(text\s*books?|reference\s*books?|references?|course\s*outcomes?|learning\s*outcomes?|evaluation|assessment|marks?\s*distribution|exam\s*pattern|credits?|contact\s*hours?|prerequisites?)\b/i;
const TOPIC_LINE = /^\s*(?:[-*•·▪◦]|\d+(?:\.\d+)*[.)]?|[a-z][.)])\s+(.{2,160})$/i;
const UNIT_LINE = /^\s*(unit|module|part)\s*[-:]?\s*([ivxlcdm]+|\d+)\b\s*[:.\-–—]?\s*(.*)$/i;
const WEIGHTAGE = /(\d+(?:\.\d+)?)\s*(marks?|%|percent|hours?|hrs?|periods?)/i;

function normalizeCompounds(text) {
  // Treat hyphens as word separators so "breadth-first" and "breadth first"
  // produce the same tokens. Punctuation is handled by the tokenizer too, but
  // normalizing here keeps candidate generation and matching consistent.
  return String(text || '').replace(/[-–—]/g, ' ');
}

function engineTokens(text) {
  return tokenize(normalizeCompounds(text)).filter(
    (token) => token.length >= 4 || ACRONYMS.has(token)
  );
}

/**
 * Map spelling variants onto one comparable token sequence so that syllabus
 * "BFS" and PYQ "Breadth First Search" are the same topic instead of two.
 * Longest phrases are folded first, so "binary search tree" becomes "bst",
 * not "bs tree".
 */
const PHRASE_ACRONYMS = [
  { phrase: ['breadth', 'first', 'search'], acronym: 'bfs' },
  { phrase: ['depth', 'first', 'search'], acronym: 'dfs' },
  { phrase: ['binary', 'search', 'tree'], acronym: 'bst' },
  { phrase: ['binary', 'search'], acronym: 'bs' },
];

function canonicalizeTokens(tokens) {
  const out = [];
  let i = 0;
  while (i < tokens.length) {
    let matched = false;
    for (const { phrase, acronym } of PHRASE_ACRONYMS) {
      if (phrase.every((word, offset) => tokens[i + offset] === word)) {
        out.push(acronym);
        i += phrase.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out.push(tokens[i]);
      i += 1;
    }
  }
  return [...new Set(out)];
}

function uniqueTokens(text) {
  const seen = new Set();
  const out = [];
  for (const token of engineTokens(text)) {
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

function formatTopicName(tokens) {
  if (!tokens || tokens.length === 0) return 'Unnamed topic';
  return tokens
    .map((token) => (ACRONYMS.has(token) ? token.toUpperCase() : token[0].toUpperCase() + token.slice(1)))
    .join(' ');
}

function formatAcronymsInText(text) {
  return String(text || '').replace(/\b(bfs|dfs|bst|avl|adc|tcp|udp|http|api|dbms|sql|cpu|ram|rom|dns|ip)\b/gi, (m) =>
    m.toUpperCase()
  );
}

function canonicalTopicName(tokens) {
  const set = new Set(tokens);
  if (set.has('tree') && tokens.some((token) => /order$/.test(token))) return 'Tree Traversal';
  if (set.has('queue') && set.has('circular')) return 'Circular Queue';
  if (set.has('search') && set.has('first') && set.has('breadth')) return 'Breadth First Search';
  if (set.has('search') && set.has('first') && set.has('depth')) return 'Depth First Search';
  if (set.has('graph') && (set.has('represent') || set.has('representation'))) return 'Graph Representation';
  return formatAcronymsInText(formatTopicName(tokens));
}

/**
 * Technical n-grams must not bridge punctuation or conjunctions. Otherwise
 * "simple queue and a circular queue" yields the meaningless phrase
 * "queue circular".
 */
function topicClauses(text) {
  return normalizeCompounds(text)
    .split(/[.;:!?()[\]{}]|\b(?:and|or|with|using|between|versus|vs)\b/gi)
    .map((clause) => engineTokens(clause))
    .filter((tokens) => tokens.length > 0);
}

function cleanTopicLabel(value) {
  return normalizeWhitespace(value)
    .replace(/\s*[.;:,]\s*$/, '')
    .replace(/^(topics?|contents?|syllabus)\s*[:-]\s*/i, '')
    .trim();
}

function splitTopicList(value) {
  return String(value || '')
    .split(/\s*(?:,|;|\band\b|\/|\|)\s*/i)
    .map(cleanTopicLabel)
    .filter((topic) => topic.length >= 3 && topic.length <= 120)
    .filter((topic) => !SYLLABUS_SKIP_LINE.test(topic))
    .filter((topic) => engineTokens(topic).length > 0);
}

/* ------------------------------------------------------------------ */
/* Syllabus parsing                                                    */
/* ------------------------------------------------------------------ */

export function parseSyllabus(syllabusDocs = [], meta = {}) {
  const units = [];
  const explicitPrerequisites = [];

  for (const doc of syllabusDocs) {
    const lines = String(doc.text || '').split('\n');
    let current = null;
    let inExplicitTopicBlock = false;

    const flush = () => {
      if (current && (current.unitName || current.topics.length > 0)) {
        if (!current.unitName) current.unitName = `Unit ${current.unitNumber}`;
        current.topics = uniqueBy(current.topics, (t) => t.toLowerCase());
        if (current.topics.length === 0) {
          current.topics = splitTopicList(current.unitName);
        }
        units.push(current);
      }
      current = null;
    };

    for (const rawLine of lines) {
      const line = normalizeWhitespace(rawLine);
      if (!line) continue;

      const prereqMatch = line.match(/^prerequisites?\s*[:\-–—]\s*(.+)$/i);
      if (prereqMatch) {
        for (const item of splitTopicList(prereqMatch[1])) {
          explicitPrerequisites.push({
            topic: item,
            prerequisiteTopic: 'Prior course material',
            reason: 'Stated explicitly in the uploaded syllabus.',
            sourceDocument: doc.name,
          });
        }
        continue;
      }

      const unitMatch = line.match(UNIT_LINE);
      if (unitMatch) {
        flush();
        const remainder = cleanTopicLabel(unitMatch[3] || '');
        const weightageMatch = line.match(WEIGHTAGE);
        let unitName = remainder;
        let topics = [];

        // "Unit 1: Data Structures - Stack, Queue" style lines keep the
        // trailing list as explicit topics.
        const dashSplit = remainder.split(/\s*[-–—:]\s*/);
        if (dashSplit.length > 1) {
          const maybeTopics = splitTopicList(dashSplit.slice(1).join(' - '));
          if (maybeTopics.length >= 2) {
            unitName = cleanTopicLabel(dashSplit[0]);
            topics = maybeTopics;
          }
        }

        const parsedNumber = romanToNumber(unitMatch[2]);
        current = {
          unitNumber: parsedNumber || units.length + 1,
          unitName: unitName || `Unit ${units.length + 1}`,
          topics,
          weightage: weightageMatch ? normalizeWhitespace(weightageMatch[0]) : null,
          sourceDocument: doc.name,
        };
        inExplicitTopicBlock = false;
        continue;
      }

      // "Topics:" or "Contents:" headings switch the current unit into a list.
      if (/^(topics?|contents?|syllabus)\s*[:-]?\s*$/i.test(line)) {
        inExplicitTopicBlock = true;
        continue;
      }

      if (!current) continue;

      const topicMatch = line.match(TOPIC_LINE);
      if (topicMatch) {
        const label = cleanTopicLabel(topicMatch[1]);
        if (label && label.length <= 120) {
          const parts = splitTopicList(label);
          current.topics.push(...(parts.length > 0 ? parts : [label]));
          inExplicitTopicBlock = true;
        }
        continue;
      }

      // Short prose lines inside a unit are topic headings in many syllabi
      // (e.g. "Arrays and Strings"). Very long lines are course descriptions.
      if (inExplicitTopicBlock && line.length >= 3 && line.length <= 90 && !/[.!?]$/.test(line)) {
        const parts = splitTopicList(line);
        if (parts.length > 0) current.topics.push(...parts);
      }
    }

    flush();
  }

  // No explicit unit headings: treat bullet/numbered lines as one syllabus unit.
  if (units.length === 0) {
    const inferredTopics = [];
    for (const doc of syllabusDocs) {
      for (const rawLine of String(doc.text || '').split('\n')) {
        const line = normalizeWhitespace(rawLine);
        const match = line.match(TOPIC_LINE);
        if (!match) continue;
        const label = cleanTopicLabel(match[1]);
        if (!label || label.length > 120) continue;
        const parts = splitTopicList(label);
        inferredTopics.push(...(parts.length > 0 ? parts : [label]));
      }
    }
    const uniqueTopics = uniqueBy(inferredTopics, (t) => t.toLowerCase()).slice(0, 40);
    if (uniqueTopics.length >= 2) {
      units.push({
        unitNumber: 1,
        unitName: meta.subjectName || meta.courseName || 'Syllabus topics',
        topics: uniqueTopics,
        weightage: null,
        sourceDocument: syllabusDocs[0]?.name || null,
      });
    }
  }

  // Keep unit numbers stable and unique for the UI.
  const seenUnitNumbers = new Set();
  let nextUnitNumber = 1;
  for (const unit of units) {
    while (seenUnitNumbers.has(unit.unitNumber)) unit.unitNumber = nextUnitNumber++;
    seenUnitNumbers.add(unit.unitNumber);
    nextUnitNumber = Math.max(nextUnitNumber, unit.unitNumber + 1);
  }

  return {
    units,
    prerequisites: uniqueBy(
      explicitPrerequisites.filter((p) => p.topic.toLowerCase() !== p.prerequisiteTopic.toLowerCase()),
      (p) => `${p.topic}|${p.prerequisiteTopic}`.toLowerCase()
    ).slice(0, 20),
  };
}

/* ------------------------------------------------------------------ */
/* PYQ topic discovery                                                 */
/* ------------------------------------------------------------------ */

function buildNgramCandidates(papers) {
  const candidates = new Map();

  for (let paperIndex = 0; paperIndex < papers.length; paperIndex += 1) {
    for (const question of papers[paperIndex].questions) {
      const seenInQuestion = new Set();

      for (const clauseTokens of topicClauses(question.question)) {
        const tokens = clauseTokens
          .filter((token) => !GENERIC_TOPIC_TOKENS.has(token))
          .filter((token) => token.length >= 4 || ACRONYMS.has(token));

        for (let n = 1; n <= 3; n += 1) {
          for (let i = 0; i + n <= tokens.length; i += 1) {
            const phraseTokens = tokens.slice(i, i + n);
            if (phraseTokens.length === 0) continue;
            if (new Set(phraseTokens).size !== phraseTokens.length) continue;
            if (phraseTokens.some((t) => GENERIC_TOPIC_TOKENS.has(t))) continue;
            const key = formatTopicName(phraseTokens).toLowerCase();
            if (seenInQuestion.has(key)) continue;
            seenInQuestion.add(key);

            if (!candidates.has(key)) {
              candidates.set(key, {
                tokens: phraseTokens,
                canonical: canonicalizeTokens(phraseTokens),
                paperIndexes: new Set(),
                occurrences: 0,
              });
            }
            const candidate = candidates.get(key);
            candidate.paperIndexes.add(paperIndex);
            candidate.occurrences += 1;
          }
        }
      }
    }
  }

  const minUnigramPapers = papers.length >= 2 ? Math.max(2, Math.ceil(papers.length * 0.8)) : 1;
  const filtered = [...candidates.values()]
    .filter((candidate) =>
      candidate.tokens.length > 1
        ? candidate.paperIndexes.size >= Math.min(2, papers.length)
        : candidate.paperIndexes.size >= minUnigramPapers
    )
    .map((candidate) => ({
      ...candidate,
      name: canonicalTopicName(candidate.tokens),
      evidencePapers: candidate.paperIndexes.size,
      score:
        candidate.paperIndexes.size * 100 +
        candidate.tokens.length * 8 +
        Math.min(candidate.occurrences, 20),
    }))
    .sort((a, b) => b.score - a.score);

  const selected = [];
  for (const candidate of filtered) {
    if (selected.length >= 30) break;

    const duplicate = selected.some(
      (existing) =>
        existing.canonical.length === candidate.canonical.length &&
        existing.canonical.every((token, i) => token === candidate.canonical[i])
    );
    if (duplicate) continue;

    // Drop a bare token when a multi-word phrase with the same evidence is
    // already selected ("search" -> "Binary Search"). Multi-word phrases are
    // kept even when nested ("Binary Search" and "Binary Search Tree") because
    // the longest match wins during question assignment.
    if (candidate.canonical.length === 1) {
      const coveredByPhrase = selected.some(
        (existing) =>
          existing.canonical.length > 1 &&
          existing.canonical.includes(candidate.canonical[0]) &&
          existing.paperIndexes.size >= candidate.paperIndexes.size
      );
      if (coveredByPhrase) continue;
    }

    selected.push(candidate);
  }

  return selected;
}

function mergeTopicCandidates(syllabusUnits, pyqCandidates) {
  const candidates = [];

  for (const unit of syllabusUnits) {
    for (const topic of unit.topics) {
      const tokens = uniqueTokens(topic);
      if (tokens.length === 0) continue;
      candidates.push({
        // Preserve the syllabus's own wording for display ("Queues", "BFS").
        name: formatAcronymsInText(cleanTopicLabel(topic)),
        tokens,
        canonical: canonicalizeTokens(tokens),
        unitName: unit.unitName,
        unitNumber: unit.unitNumber,
        source: 'syllabus',
        syllabusTopic: topic,
        evidencePapers: Number.MAX_SAFE_INTEGER,
      });
    }
  }

  for (const pyq of pyqCandidates) {
    const overlapping = candidates.find((candidate) => {
      const sameSet =
        candidate.canonical.length === pyq.canonical.length &&
        candidate.canonical.every((token) => pyq.canonical.includes(token));
      if (sameSet) return true;

      // Only a syllabus topic may absorb a derived PYQ phrase (e.g. syllabus
      // "Stacks" absorbs PYQ "stack operations"). Nested PYQ phrases are kept,
      // so "Binary Search" and "Binary Search Tree" remain distinct topics.
      if (candidate.source !== 'syllabus') return false;
      return pyq.canonical.every((token) => candidate.canonical.includes(token));
    });
    if (overlapping) continue;

    candidates.push({
      name: canonicalTopicName(pyq.tokens),
      tokens: pyq.tokens,
      canonical: pyq.canonical,
      unitName: null,
      unitNumber: null,
      source: 'pyq',
      syllabusTopic: null,
      evidencePapers: pyq.evidencePapers || pyq.paperIndexes?.size || 0,
    });
  }

  return uniqueBy(candidates, (c) => c.canonical.join(' '));
}

function matchQuestionToTopics(questionText, candidates) {
  const rawTokens = engineTokens(questionText);
  const questionTokens = new Set(rawTokens);
  const questionCanonical = new Set(canonicalizeTokens(rawTokens));
  if (questionTokens.size === 0) {
    return { matches: [], confidence: 0, uncertain: false };
  }

  const tokenCounts = new Map();
  for (const token of rawTokens) tokenCounts.set(token, (tokenCounts.get(token) || 0) + 1);
  const occurrenceScore = (candidate) =>
    candidate.tokens.reduce((sum, token) => sum + (tokenCounts.get(token) || 0), 0);
  const earliestPosition = (candidate) => {
    let earliest = Number.MAX_SAFE_INTEGER;
    candidate.tokens.forEach((token) => {
      const index = rawTokens.indexOf(token);
      if (index !== -1 && index < earliest) earliest = index;
    });
    return earliest;
  };

  const exact = candidates
    .filter((candidate) => candidate.canonical.every((token) => questionCanonical.has(token)))
    .sort((a, b) => {
      if (a.source !== b.source) return a.source === 'syllabus' ? -1 : 1;

      // Prefer a specific multi-word phrase over a broad unigram ("Breadth
      // First Search" over "Graph").
      const aSpecific = a.canonical.length > 1 ? 1 : 0;
      const bSpecific = b.canonical.length > 1 ? 1 : 0;
      if (aSpecific !== bSpecific) return bSpecific - aSpecific;

      // Prefer the concept the question focuses on ("stack" repeated in a
      // question that only mentions "array" once at the end), then the concept
      // mentioned first (the usual subject of the question).
      if (occurrenceScore(b) !== occurrenceScore(a)) {
        return occurrenceScore(b) - occurrenceScore(a);
      }
      if (earliestPosition(a) !== earliestPosition(b)) {
        return earliestPosition(a) - earliestPosition(b);
      }

      // Then the phrase seen in more papers, then the longer phrase
      // ("Binary Search Tree" over "Binary Search").
      if ((b.evidencePapers || 0) !== (a.evidencePapers || 0)) {
        return (b.evidencePapers || 0) - (a.evidencePapers || 0);
      }
      if (b.canonical.length !== a.canonical.length) return b.canonical.length - a.canonical.length;
      return b.tokens.join(' ').length - a.tokens.join(' ').length;
    });

  if (exact.length > 0) {
    const best = exact[0];
    const confidence = best.canonical.length > 1 ? 0.94 : 0.86;

    // A question may genuinely cover two syllabus topics ("explain BFS and
    // DFS", "factorial ... stack frames"). Add secondary matches only when
    // they are explicit syllabus topics, the wording coordinates them, and
    // they do not share tokens with the primary topic. Derived PYQ phrases are
    // never added as secondaries, which prevents fragments like "Order".
    const coordinated = /\b(and|or|compare|contrast|differentiate|distinguish|versus|vs\.?)\b/i.test(
      questionText
    );
    const matches = [best];
    if (coordinated) {
      for (const candidate of exact.slice(1)) {
        if (candidate.source !== 'syllabus') continue;
        const overlapsPrimary = candidate.canonical.some((token) => best.canonical.includes(token));
        if (overlapsPrimary) continue;
        matches.push(candidate);
        if (matches.length >= 2) break;
      }
    }

    return { matches, confidence, uncertain: false };
  }

  // Partial-evidence fallback: only accept when at least half of a multi-word
  // topic phrase is present, and always mark it as uncertain.
  let best = null;
  for (const candidate of candidates) {
    if (candidate.canonical.length < 2) continue;
    const shared = candidate.canonical.filter((token) => questionCanonical.has(token)).length;
    const coverage = shared / candidate.canonical.length;
    if (!best || coverage > best.coverage) best = { candidate, coverage };
  }

  if (best && best.coverage >= 0.5) {
    return {
      matches: [best.candidate],
      confidence: Math.round(best.coverage * 70) / 100,
      uncertain: true,
    };
  }

  return { matches: [], confidence: 0, uncertain: false };
}

/* ------------------------------------------------------------------ */
/* Question classification and patterns                                */
/* ------------------------------------------------------------------ */

export function classifyQuestionType(questionText) {
  const text = String(questionText || '').toLowerCase();

  if (/\b(calculate|compute|find the value|numerical|solve|evaluate the expression|how many|what is the value)\b/.test(text)) {
    return 'numerical';
  }
  if (/\b(derive|derivation|prove|proof)\b/.test(text)) return 'derivation';
  if (/\b(diagram|draw|flowchart|sketch|trace|illustrate (?:with|using) (?:a|an)?\s*(?:tree|graph|diagram))\b/.test(text)) {
    return 'diagram';
  }
  if (/\b(numerical|number|value|complexity of|time complexity)\b/.test(text) && /\b(calculate|compute|find|solve)\b/.test(text)) {
    return 'numerical';
  }
  return 'theory';
}

function buildQuestionPatterns(topicEntries) {
  const patterns = [];

  for (const topic of topicEntries) {
    if (topic.refs.length < 2) continue;

    const refsByPaper = uniqueBy(topic.refs, (ref) => ref.paperName);
    if (refsByPaper.length < 2) continue;

    const sorted = [...topic.refs].sort((a, b) => a.question.length - b.question.length);
    const representative = sorted[Math.floor(sorted.length / 2)];

    const types = topic.refs.map((ref) => classifyQuestionType(ref.question));
    const type = types
      .slice()
      .sort((a, b) => types.filter((t) => t === b).length - types.filter((t) => t === a).length)[0] || 'theory';

    patterns.push({
      pattern: truncate(representative.question, 240),
      type,
      frequency: refsByPaper.length,
      examples: uniqueBy(topic.refs, (ref) => normalizeWhitespace(ref.question).toLowerCase())
        .slice(0, 8)
        .map((ref) => truncate(ref.question, 220)),
      topic: topic.name,
    });
  }

  return patterns
    .sort((a, b) => b.frequency - a.frequency)
    .slice(0, 30)
    .map(({ topic: _topic, ...pattern }) => pattern);
}

/* ------------------------------------------------------------------ */
/* Cross-document coverage                                             */
/* ------------------------------------------------------------------ */

function buildNotesIndex(notesDocs) {
  const pages = [];
  for (const doc of notesDocs) {
    for (const page of doc.pages || []) {
      pages.push({
        documentName: doc.name,
        pageNumber: page.pageNumber || 1,
        text: page.text || '',
        tokens: new Set(engineTokens(page.text || '')),
        lowerText: normalizeWhitespace(page.text || '').toLowerCase(),
      });
    }
  }
  return pages;
}

function findNotesCoverage(topic, notesPages) {
  if (notesPages.length === 0) {
    return { covered: false, sources: [], confidence: 0, notesAvailable: false };
  }

  const topicTokens = topic.tokens.filter((token) => token.length >= 4 || ACRONYMS.has(token));
  if (topicTokens.length === 0) {
    return { covered: false, sources: [], confidence: 0, notesAvailable: true };
  }

  let best = { coverage: 0, page: null };
  const sourcesByDoc = new Map();

  for (const page of notesPages) {
    const shared = topicTokens.filter((token) => page.tokens.has(token)).length;
    let coverage = shared / topicTokens.length;

    // Exact phrase presence is stronger evidence than token overlap.
    const phrase = topic.tokens.join(' ');
    if (phrase && page.lowerText.includes(phrase)) coverage = Math.max(coverage, 0.9);

    if (coverage > best.coverage) best = { coverage, page };
    if (coverage >= 0.5) {
      const key = `${page.documentName}|${page.pageNumber}`;
      if (!sourcesByDoc.has(key) || sourcesByDoc.get(key).confidence < coverage) {
        sourcesByDoc.set(key, {
          documentName: page.documentName,
          pageNumber: page.pageNumber,
          confidence: Math.round(coverage * 100) / 100,
        });
      }
    }
  }

  const sources = [...sourcesByDoc.values()]
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, 4)
    .map(({ confidence: _confidence, ...source }) => source);

  const covered = best.coverage >= 0.75;
  return {
    covered,
    sources: covered ? sources : [],
    confidence: Math.round(best.coverage * 100) / 100,
    notesAvailable: true,
  };
}

/* ------------------------------------------------------------------ */
/* Priority scoring                                                    */
/* ------------------------------------------------------------------ */

function computePriorityRows(topicEntries, { analyzedPaperCount, unitsCount, latestYear }) {
  const displayable = topicEntries.filter(
    (topic) => topic.source === 'syllabus' || topic.refs.length > 0
  );

  const rows = displayable.map((topic) => {
    const frequencyRatio = analyzedPaperCount > 0 ? topic.papers.size / analyzedPaperCount : 0;
    const coverageScore = topic.notesCovered ? 1 : 0;
    const unitFactor =
      topic.unitNumber && unitsCount > 0 ? 1 - (topic.unitNumber - 1) / Math.max(unitsCount, 1) : 0.5;

    let recency = 0;
    if (latestYear && topic.years.size > 0) {
      recency = topic.years.has(String(latestYear)) ? 1 : 0.35;
    }

    const score =
      0.50 * frequencyRatio +
      0.20 * (1 - coverageScore) +
      0.15 * unitFactor +
      0.15 * recency;

    const priorityTier = score >= 0.6 ? 'High' : score >= 0.35 ? 'Medium' : 'Low';
    const yearsSorted = [...topic.years].filter((y) => y !== 'Unknown').sort();
    const evidenceParts = [
      analyzedPaperCount > 0
        ? `Observed in ${topic.papers.size} of ${analyzedPaperCount} past paper(s)${yearsSorted.length > 0 ? ` (${yearsSorted.join(', ')})` : ''}.`
        : 'No past papers were provided for this topic.',
      topic.notesCovered
        ? 'Notes coverage is adequate.'
        : topic.notesAvailable
          ? 'Notes coverage is missing or insufficient.'
          : 'No study notes were uploaded to verify coverage.',
    ];
    if (topic.unitName) {
      evidenceParts.push(`Syllabus unit: ${topic.unitName}.`);
    }

    return {
      topic: topic.name,
      unitName: topic.unitName,
      pyqFrequency: topic.papers.size,
      frequencyRatio: Math.round(frequencyRatio * 100) / 100,
      notesCovered: topic.notesCovered,
      priorityScore: Math.round(score * 1000) / 1000,
      priorityTier,
      evidence: evidenceParts.join(' '),
    };
  });

  rows.sort((a, b) => {
    if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
    if (b.pyqFrequency !== a.pyqFrequency) return b.pyqFrequency - a.pyqFrequency;
    return a.topic.localeCompare(b.topic);
  });

  return rows.map((row, index) => ({ ...row, rank: index + 1 }));
}

/* ------------------------------------------------------------------ */
/* Main entry point                                                    */
/* ------------------------------------------------------------------ */

export function analyzeCourseData({
  papers = [],
  syllabusDocs = [],
  notesDocs = [],
  meta = {},
} = {}) {
  const analyzedPapers = papers.filter((paper) => paper.status === 'ok');
  const { units, prerequisites } = parseSyllabus(syllabusDocs, meta);

  const pyqCandidates = buildNgramCandidates(analyzedPapers);
  const candidates = mergeTopicCandidates(units, pyqCandidates);

  const topicMap = new Map();
  for (const candidate of candidates) {
    const key = candidate.canonical.join(' ');
    if (!topicMap.has(key)) {
      topicMap.set(key, {
        name: candidate.name,
        tokens: candidate.tokens,
        canonical: candidate.canonical,
        unitName: candidate.unitName,
        unitNumber: candidate.unitNumber,
        source: candidate.source,
        syllabusTopic: candidate.syllabusTopic,
        refs: [],
        papers: new Set(),
        years: new Set(),
      });
    }
  }

  let totalQuestions = 0;
  let confidentMappings = 0;
  let uncertainMappings = 0;
  let unmappedQuestions = 0;

  const notesPages = buildNotesIndex(notesDocs);
  const yearList = analyzedPapers.map((paper) => paper.year).filter(Boolean).sort();
  const latestYear = yearList[yearList.length - 1] || null;

  const normalizedPapers = papers.map((paper) => {
    if (paper.status !== 'ok') return paper;

    const mappedQuestions = paper.questions.map((question) => {
      totalQuestions += 1;
      const match = matchQuestionToTopics(question.question, [...topicMap.values()]);

      const topicNames = [];
      for (const matched of match.matches) {
        const entry = topicMap.get(matched.canonical.join(' '));
        if (!entry) continue;
        topicNames.push(entry.name);
        entry.refs.push({
          paperName: paper.name,
          paperId: paper.id,
          year: paper.year || 'Unknown',
          question: question.question,
          confidence: match.confidence,
          uncertain: match.uncertain,
        });
        entry.papers.add(paper.name);
        entry.years.add(paper.year || 'Unknown');
      }

      if (match.matches.length === 0) {
        unmappedQuestions += 1;
      } else if (match.uncertain) {
        uncertainMappings += 1;
      } else {
        confidentMappings += 1;
      }

      return {
        ...question,
        type: classifyQuestionType(question.question),
        topics: topicNames,
        mappingConfidence: match.confidence,
        uncertain: match.matches.length > 0 && match.uncertain,
      };
    });

    return { ...paper, questions: mappedQuestions };
  });

  // Compute coverage before topic cards/priority so both can use it.
  const topicEntries = [...topicMap.values()].map((topic) => {
    const coverage = findNotesCoverage(topic, notesPages);
    return {
      ...topic,
      notesCovered: coverage.covered,
      notesSources: coverage.sources,
      coverageConfidence: coverage.confidence,
      notesAvailable: coverage.notesAvailable,
    };
  });

  const analyzedPaperCount = analyzedPapers.length;

  const topics = topicEntries
    .filter((topic) => topic.source === 'syllabus' || topic.refs.length > 0)
    .map((topic) => {
      const frequency = topic.papers.size;
      const ratio = analyzedPaperCount > 0 ? frequency / analyzedPaperCount : 0;
      const importance = ratio >= 0.6 ? 'high' : ratio >= 0.3 ? 'medium' : 'low';

      const confidenceValues = topic.refs.map((ref) => ref.confidence);
      const averageConfidence =
        confidenceValues.length > 0
          ? Math.round((confidenceValues.reduce((sum, value) => sum + value, 0) / confidenceValues.length) * 100) / 100
          : 0;

      const uniquePatterns = uniqueBy(
        topic.refs
          .map((ref) => truncate(ref.question, 180))
          .filter(Boolean),
        (value) => normalizeWhitespace(value).toLowerCase()
      ).slice(0, 4);

      let reason;
      if (topic.source === 'syllabus') {
        reason = `Listed in the syllabus under "${topic.unitName || 'the course structure'}".`;
        if (analyzedPaperCount > 0) {
          reason += ` Mapped to ${frequency} of ${analyzedPaperCount} past paper(s).`;
        }
      } else {
        reason = analyzedPaperCount > 0
          ? `Recurring phrase found in ${frequency} of ${analyzedPaperCount} past paper(s); derived from question text, not a fixed topic list.`
          : 'Derived from question text.';
      }
      if (topic.refs.some((ref) => ref.uncertain)) {
        reason += ' Some question mappings are uncertain (partial wording match).';
      }

      return {
        name: topic.name,
        unitName: topic.unitName,
        frequency,
        totalPapers: analyzedPaperCount,
        papers: [...topic.papers],
        importance,
        questionPatterns: uniquePatterns,
        reason,
        source: topic.source,
        mappingConfidence: averageConfidence,
        uncertainMappings: topic.refs.filter((ref) => ref.uncertain).length,
        evidenceQuestions: topic.refs.length,
      };
    })
    .sort((a, b) => {
      if (b.frequency !== a.frequency) return b.frequency - a.frequency;
      return a.name.localeCompare(b.name);
    });

  const yearTrends = topicEntries
    .filter((topic) => topic.refs.length > 0)
    .map((topic) => {
      const yearlyCounts = {};
      for (const ref of topic.refs) {
        const year = ref.year || 'Unknown';
        yearlyCounts[year] = (yearlyCounts[year] || 0) + 1;
      }
      return { topic: topic.name, yearlyCounts };
    })
    .sort((a, b) => Object.values(b.yearlyCounts).reduce((s, v) => s + v, 0) - Object.values(a.yearlyCounts).reduce((s, v) => s + v, 0));

  const allQuestions = normalizedPapers
    .filter((paper) => paper.status === 'ok')
    .flatMap((paper) => paper.questions);

  const questionTypeCounts = new Map();
  for (const question of allQuestions) {
    const type = classifyQuestionType(question.question);
    questionTypeCounts.set(type, (questionTypeCounts.get(type) || 0) + 1);
  }
  const questionTypes = [...questionTypeCounts.entries()]
    .map(([type, count]) => ({
      type,
      count,
      percentage: allQuestions.length > 0 ? Math.round((count / allQuestions.length) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const crossDocumentMatrix = topicEntries
    .filter((topic) => topic.source === 'syllabus' || topic.refs.length > 0)
    .map((topic) => {
      const ratio = analyzedPaperCount > 0 ? topic.papers.size / analyzedPaperCount : 0;
      let status;
      if (topic.papers.size === 0) status = 'low-yield';
      else if (!topic.notesCovered && ratio >= 0.5) status = 'high-priority';
      else if (!topic.notesCovered) status = 'gap';
      else if (ratio >= 0.4) status = 'covered';
      else status = 'low-yield';

      let quadrant;
      if (topic.papers.size === 0) {
        quadrant = 'not-observed-in-pyqs';
      } else if (ratio >= 0.5) {
        quadrant = topic.notesCovered
          ? 'high-freq-adequate-notes'
          : 'high-freq-insufficient-notes';
      } else {
        quadrant = topic.notesCovered
          ? 'low-freq-adequate-notes'
          : 'low-freq-insufficient-notes';
      }

      const years = [...topic.years].sort();
      const relevantQuestions = uniqueBy(topic.refs, (ref) => normalizeWhitespace(ref.question).toLowerCase())
        .slice(0, 5)
        .map((ref) => ({
          paperName: ref.paperName,
          year: ref.year || 'Unknown',
          question: truncate(ref.question, 220),
          uncertain: Boolean(ref.uncertain),
        }));

      const preparationPriority =
        status === 'high-priority'
          ? 'High'
          : status === 'gap' || status === 'covered'
            ? 'Medium'
            : 'Low';

      return {
        topic: topic.name,
        unitName: topic.unitName,
        pyqFrequency: topic.papers.size,
        totalPapers: analyzedPaperCount,
        years,
        relevantQuestions,
        notesCovered: topic.notesCovered,
        notesSources: topic.notesSources,
        notesAvailable: topic.notesAvailable,
        coverageConfidence: topic.coverageConfidence,
        status,
        quadrant,
        preparationPriority,
      };
    })
    .sort((a, b) => {
      const rank = { 'high-priority': 0, gap: 1, covered: 2, 'low-yield': 3 };
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return b.pyqFrequency - a.pyqFrequency;
    });

  const priorityRows = computePriorityRows(topicEntries, {
    analyzedPaperCount,
    unitsCount: units.length,
    latestYear,
  });

  const preparationOrder = priorityRows
    .filter((row) => row.pyqFrequency > 0 || units.length > 0)
    .slice(0, 30)
    .map((row) => ({
      topic: row.topic,
      priority: row.rank,
      reason: [
        row.evidence,
        row.notesCovered
          ? 'Already covered in your notes.'
          : row.pyqFrequency > 0
            ? 'Not clearly covered in the uploaded notes - revise it explicitly.'
            : 'No past-paper evidence yet.',
      ].join(' '),
    }));

  const priorityMatrix = priorityRows
    .filter((row) => row.pyqFrequency > 0 || units.length > 0)
    .slice(0, 40)
    .map((row, index) => ({
      rank: index + 1,
      topic: row.topic,
      unitName: row.unitName,
      pyqFrequency: row.pyqFrequency,
      totalPapers: analyzedPaperCount,
      frequencyRatio: row.frequencyRatio,
      notesCovered: row.notesCovered,
      priorityScore: row.priorityScore,
      priorityTier: row.priorityTier,
      evidence: row.evidence,
    }));

  const questionPatterns = buildQuestionPatterns(topicEntries);

  const questionsDetected = allQuestions.length;

  // Unit-wise PYQ question frequency & syllabus unit coverage
  const unitDistribution = units.map((unit) => {
    const unitTopicEntries = topicEntries.filter((t) => t.unitName === unit.unitName);
    const unitPapers = new Set();
    const unitQuestions = new Set();
    const matchedTopicNames = [];
    for (const t of unitTopicEntries) {
      if (t.refs.length > 0) {
        matchedTopicNames.push(t.name);
        for (const ref of t.refs) {
          unitQuestions.add(`${ref.paperId}|${ref.question}`);
        }
        for (const p of t.papers) unitPapers.add(p);
      }
    }
    const questionCount = unitQuestions.size;
    const coveredCount = unitTopicEntries.filter((t) => t.notesCovered).length;
    return {
      unitNumber: unit.unitNumber,
      unitName: unit.unitName,
      questionCount,
      paperCount: unitPapers.size,
      totalPapers: analyzedPaperCount,
      percentage: questionsDetected > 0 ? Math.min(100, Math.round((questionCount / questionsDetected) * 1000) / 10) : 0,
      coveredTopicsCount: coveredCount,
      totalTopicsCount: unitTopicEntries.length,
      topics: matchedTopicNames,
    };
  });

  return {
    summary: {
      papersUploaded: papers.length,
      papersAnalyzed: analyzedPaperCount,
      papersFailed: papers.filter((paper) => paper.status === 'failed').length,
      syllabusDocsCount: syllabusDocs.length,
      notesDocsCount: notesDocs.length,
      questionsDetected,
      topicsDetected: topics.length,
      repeatedPatternsDetected: questionPatterns.length,
      unitsDetected: units.length,
    },
    papers: normalizedPapers,
    syllabusUnits: units.map((unit) => ({
      unitNumber: unit.unitNumber,
      unitName: unit.unitName,
      topics: unit.topics,
      weightage: unit.weightage,
      sourceDocument: unit.sourceDocument,
    })),
    prerequisites,
    topics,
    questionPatterns,
    yearTrends,
    questionTypes,
    unitDistribution,
    crossDocumentMatrix,
    preparationOrder,
    priorityMatrix,
    mappingQuality: {
      totalQuestions,
      confidentMappings,
      uncertainMappings,
      unmappedQuestions,
      method: 'deterministic-token-evidence-v1',
      notes:
        'Topic counts are computed from extracted question text. Mappings without strong wording evidence are marked uncertain.',
    },
    analysisMethod: 'deterministic-evidence-engine',
    analyzedAt: new Date().toISOString(),
  };
}
