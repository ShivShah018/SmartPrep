import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { analyzeCourseData, parseSyllabus, classifyQuestionType } from '../services/analysis.engine.js';
import { splitQuestions } from '../services/questionSplitter.service.js';
import { validateAnalysis } from '../schemas/analysis.schema.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLES = join(__dirname, '..', '..', 'samples');

function loadSamplePapers() {
  return ['CS301-2022.txt', 'CS301-2023.txt', 'CS301-2024.txt'].map((name, index) => ({
    id: `paper-${index + 1}`,
    name,
    status: 'ok',
    error: null,
    year: name.match(/(20\d{2})/)?.[1] || null,
    questions: splitQuestions(readFileSync(join(SAMPLES, name), 'utf8')),
  }));
}

const SYLLABUS_TEXT = [
  'Unit 1: Linear Structures (20 Marks)',
  'Topics:',
  '- Arrays',
  '- Stacks',
  '- Queues',
  'Unit 2: Searching and Trees (25 Marks)',
  '- Binary Search',
  '- Binary Search Tree',
  '- Tree Traversals',
  'Unit 3: Graphs (20 Marks)',
  '- Graph Representation',
  '- BFS',
  '- DFS',
  'Unit 4: Recursion (15 Marks)',
  '- Recursion',
  '- Factorial',
].join('\n');

const SYLLABUS = [
  {
    name: 'syllabus.txt',
    pages: [{ pageNumber: 1, text: SYLLABUS_TEXT }],
    text: SYLLABUS_TEXT,
  },
];

test('parses syllabus units, topics and marks weightage', () => {
  const { units } = parseSyllabus(SYLLABUS, { subjectName: 'Data Structures' });
  assert.equal(units.length, 4);
  assert.equal(units[0].unitNumber, 1);
  assert.equal(units[0].weightage, '20 Marks');
  assert.deepEqual(units[0].topics, ['Arrays', 'Stacks', 'Queues']);
  assert.deepEqual(units[2].topics, ['Graph Representation', 'BFS', 'DFS']);
  assert.equal(units[3].topics.length, 2);
});

test('detects recurring topics from real sample papers with bounded frequency', () => {
  const result = validateAnalysis(analyzeCourseData({ papers: loadSamplePapers() }));

  assert.equal(result.summary.papersUploaded, 3);
  assert.equal(result.summary.papersAnalyzed, 3);
  assert.equal(result.summary.questionsDetected, 24);
  assert.ok(result.topics.length > 5);

  for (const topic of result.topics) {
    assert.ok(topic.frequency <= topic.totalPapers);
    assert.equal(topic.totalPapers, 3);
    assert.ok(topic.reason.length > 0);
  }

  const stack = result.topics.find((topic) => /^stacks?$/i.test(topic.name));
  assert.ok(stack);
  assert.equal(stack.frequency, 3);

  const total =
    result.mappingQuality.confidentMappings +
    result.mappingQuality.uncertainMappings +
    result.mappingQuality.unmappedQuestions;
  assert.equal(total, 24);
});

test('maps acronym and full-name variants to one topic', () => {
  const paper = {
    id: 'paper-1',
    name: 'graph-paper.txt',
    status: 'ok',
    error: null,
    year: '2024',
    questions: [
      { question: 'Explain breadth first search with an example.' },
      { question: 'Compare BFS and DFS traversal strategies.' },
    ],
  };

  const result = validateAnalysis(
    analyzeCourseData({ papers: [paper], syllabusDocs: SYLLABUS, notesDocs: [] })
  );

  const bfsTopics = result.topics.filter((topic) => /\b(bfs|breadth first search)\b/i.test(topic.name));
  assert.equal(bfsTopics.length, 1, 'BFS and Breadth First Search must not be double-counted');
  assert.equal(bfsTopics[0].frequency, 1);
  assert.equal(bfsTopics[0].totalPapers, 1);

  // The single-topic question maps to BFS; the explicitly comparative question
  // legitimately maps to both BFS and DFS.
  assert.equal(result.papers[0].questions[0].topics.length, 1);
  assert.match(result.papers[0].questions[0].topics[0], /bfs|breadth first search/i);
  assert.equal(result.papers[0].questions[1].topics.length, 2);
});

test('flags notes coverage with document and page evidence', () => {
  const notes = [
    {
      name: 'unit1-notes.txt',
      pages: [
        { pageNumber: 1, text: 'An array stores elements at contiguous indexes.' },
        { pageNumber: 2, text: 'A stack supports push and pop operations.' },
      ],
    },
  ];

  const result = validateAnalysis(
    analyzeCourseData({ papers: loadSamplePapers(), syllabusDocs: SYLLABUS, notesDocs: notes })
  );

  const stackRow = result.crossDocumentMatrix.find((row) => /^stacks?$/i.test(row.topic));
  assert.ok(stackRow);
  assert.equal(stackRow.notesCovered, true);
  assert.ok(
    stackRow.notesSources.some(
      (source) => source.documentName === 'unit1-notes.txt' && source.pageNumber === 2
    )
  );
  assert.equal(result.summary.notesDocsCount, 1);

  const arraysRow = result.crossDocumentMatrix.find((row) => /^arrays?$/i.test(row.topic));
  if (arraysRow?.notesCovered) {
    assert.ok(arraysRow.notesSources.some((source) => source.documentName === 'unit1-notes.txt'));
  }
});

test('priority matrix is ranked and evidence-based', () => {
  const result = validateAnalysis(
    analyzeCourseData({ papers: loadSamplePapers(), syllabusDocs: SYLLABUS })
  );

  assert.ok(result.priorityMatrix.length > 0);
  for (let i = 0; i < result.priorityMatrix.length; i += 1) {
    assert.equal(result.priorityMatrix[i].rank, i + 1);
    if (i > 0) {
      assert.ok(result.priorityMatrix[i - 1].priorityScore >= result.priorityMatrix[i].priorityScore);
    }
  }
  for (const row of result.priorityMatrix) {
    assert.ok(row.pyqFrequency <= (row.totalPapers ?? 3));
    assert.ok(row.evidence.length > 0);
  }
});

test('classifies question types deterministically', () => {
  assert.equal(classifyQuestionType('Calculate the time complexity of binary search.'), 'numerical');
  assert.equal(classifyQuestionType('Derive the recurrence relation.'), 'derivation');
  assert.equal(classifyQuestionType('Draw the adjacency matrix for the graph.'), 'diagram');
  assert.equal(classifyQuestionType('Explain the concept of recursion.'), 'theory');
});

test('computes unitDistribution, cross-document quadrants, years, and priorityTier', () => {
  const notes = [
    {
      name: 'dsa-notes.txt',
      pages: [
        { pageNumber: 1, text: 'Stack push pop array implementation and Binary Search Tree insertion.' },
      ],
    },
  ];
  const result = validateAnalysis(
    analyzeCourseData({ papers: loadSamplePapers(), syllabusDocs: SYLLABUS, notesDocs: notes })
  );

  assert.ok(Array.isArray(result.unitDistribution));
  assert.equal(result.unitDistribution.length, result.syllabusUnits.length);
  for (const unit of result.unitDistribution) {
    assert.ok(unit.percentage >= 0 && unit.percentage <= 100);
    assert.ok(unit.paperCount <= unit.totalPapers);
  }

  for (const row of result.crossDocumentMatrix) {
    assert.ok(Array.isArray(row.years));
    assert.ok(Array.isArray(row.relevantQuestions));
    assert.ok(
      [
        'high-freq-adequate-notes',
        'high-freq-insufficient-notes',
        'low-freq-adequate-notes',
        'low-freq-insufficient-notes',
        'not-observed-in-pyqs',
      ].includes(row.quadrant)
    );
    assert.ok(['High', 'Medium', 'Low'].includes(row.preparationPriority));
  }

  for (const row of result.priorityMatrix) {
    assert.ok(['High', 'Medium', 'Low'].includes(row.priorityTier));
  }
});

test('handles edge cases: syllabus-only, missing notes, duplicate questions, unrecognized years', () => {
  // 1. Syllabus-only without PYQs or notes
  const syllabusOnly = validateAnalysis(analyzeCourseData({ syllabusDocs: SYLLABUS }));
  assert.equal(syllabusOnly.summary.papersAnalyzed, 0);
  assert.equal(syllabusOnly.syllabusUnits.length, 4);
  assert.ok(syllabusOnly.crossDocumentMatrix.every((row) => row.quadrant === 'not-observed-in-pyqs'));

  // 2. PYQ with duplicate questions & unknown year, no syllabus, no notes
  const dupPapers = [
    {
      id: 'p-dup',
      name: 'undated-paper.txt',
      status: 'ok',
      year: null,
      questions: [
        { question: 'Q1. Explain Stack push and pop operations.' },
        { question: 'Q2. Explain Stack push and pop operations.' },
      ],
    },
  ];
  const dupResult = validateAnalysis(analyzeCourseData({ papers: dupPapers }));
  assert.equal(dupResult.summary.papersAnalyzed, 1);
  for (const topic of dupResult.topics) {
    assert.ok(topic.frequency <= 1, 'Frequency counts distinct papers, not duplicate questions in one paper');
  }
});
