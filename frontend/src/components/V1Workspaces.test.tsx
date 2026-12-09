import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import TeachView from './TeachView';
import NotesView from './NotesView';
import PracticeView from './PracticeView';
import FlashcardsView from './FlashcardsView';
import PlannerView from './PlannerView';
import AnalyticsView from './AnalyticsView';

vi.mock('../api/client', () => ({
  runTeachApi: vi.fn(async ({ topic, level }) => ({
    id: 's1',
    subject: 'DSA',
    unitName: 'Unit 1',
    topic,
    level,
    messages: [
      { id: 'm1', role: 'user', content: `Teach me ${topic}`, createdAt: '2026-12-10T00:00:00Z' },
      { id: 'm2', role: 'assistant', content: `### ${topic}\nStep-by-step explanation.`, createdAt: '2026-12-10T00:00:00Z' },
    ],
    sources: [{ documentId: 'd1', documentName: 'DSA.pdf', pageNumber: 2, excerpt: '...', score: 0.9 }],
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
  })),
  fetchTeachSessionsApi: vi.fn(async () => []),
  deleteTeachSessionApi: vi.fn(async () => {}),
  generateNoteApi: vi.fn(async ({ topic, mode }) => ({
    id: 'n1',
    subject: 'DSA',
    unitName: 'Unit 1',
    topic,
    mode,
    title: `${topic} — Formula Sheet`,
    content: '# Formulas\n$O(\\log n)$',
    sources: [],
    reused: false,
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
  })),
  fetchNotesApi: vi.fn(async () => []),
  renameNoteApi: vi.fn(async () => {}),
  deleteNoteApi: vi.fn(async () => {}),
  startAttemptApi: vi.fn(async ({ topic }) => ({
    id: 'a1',
    questionSetId: 'qset1',
    mode: 'quiz',
    subject: 'DSA',
    title: `${topic} Quiz`,
    questions: [
      {
        id: 'q1',
        questionText: 'What is binary search complexity?',
        questionType: 'mcq',
        options: ['O(log n)', 'O(n)'],
        topic,
        unitName: '',
        difficulty: 'easy',
        marks: 1,
      },
    ],
    answers: {},
    markedForReview: [],
    durationSeconds: 0,
    startedAt: '2026-12-10T00:00:00Z',
    expiresAt: null,
    submittedAt: null,
    status: 'in_progress',
    score: 0,
    totalMarks: 1,
    accuracy: 0,
    topicBreakdown: {},
  })),
  fetchAttemptsApi: vi.fn(async () => []),
  saveAttemptProgressApi: vi.fn(async (id, answers, markedForReview) => ({
    id,
    questionSetId: 'qset1',
    mode: 'quiz',
    subject: 'DSA',
    title: 'Quiz',
    questions: [],
    answers,
    markedForReview,
    durationSeconds: 0,
    startedAt: '2026-12-10T00:00:00Z',
    expiresAt: null,
    submittedAt: null,
    status: 'in_progress',
    score: 0,
    totalMarks: 1,
    accuracy: 0,
    topicBreakdown: {},
  })),
  submitAttemptApi: vi.fn(async (id, answers) => ({
    id,
    questionSetId: 'qset1',
    mode: 'quiz',
    subject: 'DSA',
    title: 'Binary Search Quiz',
    questions: [
      {
        id: 'q1',
        questionText: 'What is binary search complexity?',
        questionType: 'mcq',
        options: ['O(log n)', 'O(n)'],
        correctAnswer: 'O(log n)',
        explanation: 'Halves search space.',
        topic: 'Binary Search',
        unitName: '',
        difficulty: 'easy',
        marks: 1,
      },
    ],
    answers,
    markedForReview: [],
    durationSeconds: 0,
    startedAt: '2026-12-10T00:00:00Z',
    expiresAt: null,
    submittedAt: '2026-12-10T00:01:00Z',
    status: 'submitted',
    score: 1,
    totalMarks: 1,
    accuracy: 100,
    topicBreakdown: {},
    questionResults: [
      {
        questionId: 'q1',
        submittedAnswer: answers.q1,
        correctAnswer: 'O(log n)',
        isCorrect: true,
        unanswered: false,
        marksEarned: 1,
        marksPossible: 1,
        explanation: 'Halves search space.',
        formativeFeedback: null,
      },
    ],
  })),
  generateFlashcardsApi: vi.fn(async ({ topic }) => ({
    id: 'd1',
    subject: 'OS',
    unitName: '',
    topic,
    title: `${topic} Flashcards`,
    cards: [
      {
        id: 'c1',
        type: 'definition',
        front: 'What is a page fault?',
        back: 'Trap when virtual page is not in RAM.',
        difficulty: 'medium',
        intervalDays: 1,
        easeFactor: 2.5,
        reviewCount: 0,
        lastReviewedAt: null,
        nextReviewAt: '2026-12-10T00:00:00Z',
      },
    ],
    createdAt: '2026-12-10T00:00:00Z',
  })),
  fetchFlashcardsApi: vi.fn(async () => []),
  reviewFlashcardApi: vi.fn(async (deckId, cardId, rating) => ({
    id: deckId,
    subject: 'OS',
    unitName: '',
    topic: 'Paging',
    title: 'Paging Flashcards',
    cards: [
      {
        id: cardId,
        type: 'definition',
        front: 'What is a page fault?',
        back: 'Trap when virtual page is not in RAM.',
        difficulty: rating,
        intervalDays: 3,
        easeFactor: 2.6,
        reviewCount: 1,
        lastReviewedAt: '2026-12-10T00:00:00Z',
        nextReviewAt: '2026-12-13T00:00:00Z',
      },
    ],
    createdAt: '2026-12-10T00:00:00Z',
  })),
  deleteFlashcardDeckApi: vi.fn(async () => {}),
  createStudyPlanApi: vi.fn(async ({ examDate }) => ({
    id: 'p1',
    subject: 'DSA',
    examDate,
    dailyHours: 3,
    sessionMinutes: 45,
    tasks: [
      { id: 't1', date: '2026-12-11', topic: 'Stacks', unitName: 'Unit 1', taskType: 'learn_and_notes', durationMinutes: 45, priority: 'High', completed: false },
    ],
    unscheduledTopics: [],
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
  })),
  fetchStudyPlansApi: vi.fn(async () => []),
  toggleStudyTaskApi: vi.fn(async (planId, taskId, completed) => ({
    id: planId,
    subject: 'DSA',
    examDate: '2026-12-20',
    dailyHours: 3,
    sessionMinutes: 45,
    tasks: [
      { id: taskId, date: '2026-12-11', topic: 'Stacks', unitName: 'Unit 1', taskType: 'learn_and_notes', durationMinutes: 45, priority: 'High', completed },
    ],
    unscheduledTopics: [],
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T00:00:00Z',
  })),
  reschedulePlanApi: vi.fn(),
  fetchAnalyticsApi: vi.fn(async () => ({
    summary: {
      totalQuizzesAttempted: 2,
      totalMocksAttempted: 1,
      overallObjectiveAccuracy: 80,
      objectiveDenominator: '8/10',
      completedStudyTasks: 3,
      remainingStudyTasks: 2,
      flashcardsTotal: 6,
      flashcardsDue: 2,
      flashcardsReviewed: 4,
      syllabusPreparationProgress: 50,
      generatedNotesCount: 2,
    },
    subjectAccuracy: [],
    topicAccuracy: [{ topic: 'Fourier Transform', correct: 1, total: 2, accuracy: 50 }],
    recentTrends: [],
    strongTopics: [],
    weakTopics: [
      {
        topic: 'Fourier Transform',
        accuracy: 50,
        attempts: 2,
        correct: 1,
        weaknessScore: 0.72,
        hasNotesGap: true,
        insufficientEvidence: false,
        reason: 'Quiz accuracy is 50% (1/2). Notes coverage gap.',
        actions: ['teach_me', 'generate_notes', 'practice_quiz'],
      },
    ],
  })),
}));

describe('V1.0 Workspaces', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('TeachView generates a guided lesson with grounded sources', async () => {
    render(<TeachView initialTopic="Fourier Transform" />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Guided Lesson' }));
    await waitFor(() => expect(screen.getByText(/DSA\.pdf \(p\. 2\)/)).toBeInTheDocument());
  });

  it('NotesView generates and displays structured study notes', async () => {
    render(<NotesView initialTopic="AVL Trees" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Study Notes' }));
    await waitFor(() => expect(screen.getAllByText('AVL Trees — Formula Sheet').length).toBeGreaterThanOrEqual(1));
  });

  it('PracticeView starts a quiz, accepts an answer, and grades on submit', async () => {
    render(<PracticeView initialTopic="Binary Search" />);
    fireEvent.click(screen.getByRole('button', { name: 'Start Quiz' }));
    await waitFor(() => expect(screen.getByText(/What is binary search complexity/)).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText('O(log n)'));
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answers' }));
    await waitFor(() => expect(screen.getByText(/✓ Correct/)).toBeInTheDocument());
  });

  it('FlashcardsView flips a card and updates spaced-repetition interval', async () => {
    render(<FlashcardsView initialTopic="Paging" />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Flashcard Deck' }));
    await waitFor(() => expect(screen.getByText('What is a page fault?')).toBeInTheDocument());
    fireEvent.click(screen.getByText('What is a page fault?'));
    expect(screen.getByText('Trap when virtual page is not in RAM.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Easy' }));
    await waitFor(() => expect(screen.getByText(/Interval: 3d/)).toBeInTheDocument());
  });

  it('PlannerView generates a schedule and toggles task completion', async () => {
    render(<PlannerView />);
    fireEvent.click(screen.getByRole('button', { name: 'Generate Study Plan' }));
    await waitFor(() => expect(screen.getByText('Stacks')).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText('Mark Stacks complete'));
    await waitFor(() => expect(screen.getByText(/1\/1 tasks completed/)).toBeInTheDocument());
  });

  it('AnalyticsView renders real metrics and launches Teach Me for weak topics', async () => {
    const onNavigate = vi.fn();
    render(<AnalyticsView onNavigateTopic={onNavigate} />);
    await waitFor(() => expect(screen.getByText('80%')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Teach Me' }));
    expect(onNavigate).toHaveBeenCalledWith('teach', 'Fourier Transform');
  });
});
