export type Importance = 'high' | 'medium' | 'low';

export interface SyllabusUnit {
  unitNumber: number;
  unitName: string;
  topics: string[];
  weightage: string | null;
  sourceDocument?: string | null;
}

export interface PrerequisiteItem {
  topic: string;
  prerequisiteTopic: string;
  reason: string;
  sourceDocument?: string;
}

export interface YearTrendItem {
  topic: string;
  yearlyCounts: Record<string, number>;
}

export interface QuestionTypeItem {
  type: 'theory' | 'numerical' | 'derivation' | 'diagram' | 'other';
  count: number;
  percentage: number;
}

export interface NotesSource {
  documentName: string;
  pageNumber: number;
}

export interface RelevantPyqQuestion {
  paperName: string;
  year: string;
  question: string;
  uncertain?: boolean;
}

export type CrossDocQuadrant =
  | 'high-freq-adequate-notes'
  | 'high-freq-insufficient-notes'
  | 'low-freq-adequate-notes'
  | 'low-freq-insufficient-notes'
  | 'not-observed-in-pyqs';

export interface CrossDocumentMatrixItem {
  topic: string;
  unitName: string | null;
  pyqFrequency: number;
  totalPapers: number;
  years?: string[];
  relevantQuestions?: RelevantPyqQuestion[];
  notesCovered: boolean;
  notesSources: NotesSource[];
  notesAvailable?: boolean;
  coverageConfidence?: number;
  status: 'high-priority' | 'gap' | 'covered' | 'low-yield';
  quadrant?: CrossDocQuadrant;
  preparationPriority?: 'High' | 'Medium' | 'Low';
}

export interface UnitDistributionItem {
  unitNumber: number;
  unitName: string;
  questionCount: number;
  paperCount: number;
  totalPapers: number;
  percentage: number;
  coveredTopicsCount?: number;
  totalTopicsCount?: number;
  topics: string[];
}

export interface Topic {
  name: string;
  unitName?: string | null;
  frequency: number;
  totalPapers: number;
  papers: string[];
  importance: Importance;
  questionPatterns: string[];
  reason: string;
  source?: 'syllabus' | 'pyq';
  mappingConfidence?: number;
  uncertainMappings?: number;
  evidenceQuestions?: number;
}

export interface QuestionPattern {
  pattern: string;
  type?: 'theory' | 'numerical' | 'derivation' | 'diagram' | 'other';
  frequency: number;
  examples: string[];
}

export interface PreparationOrderItem {
  topic: string;
  priority: number;
  reason: string;
}

export interface PriorityMatrixItem {
  rank: number;
  topic: string;
  unitName?: string | null;
  pyqFrequency: number;
  totalPapers?: number;
  frequencyRatio: number;
  notesCovered: boolean;
  priorityScore: number;
  priorityTier?: 'High' | 'Medium' | 'Low';
  evidence: string;
}

export interface AnalyzedQuestion {
  question: string;
  type?: 'theory' | 'numerical' | 'derivation' | 'diagram' | 'other';
  topics?: string[];
  mappingConfidence?: number;
  uncertain?: boolean;
}

export interface PaperStatus {
  id: string;
  name: string;
  status: 'ok' | 'failed';
  error: string | null;
  year?: string | null;
  questions: AnalyzedQuestion[];
}

export interface DocumentError {
  name: string;
  category: 'pyq' | 'syllabus' | 'notes';
  error: string;
}

export interface AnalysisSummary {
  papersUploaded: number;
  papersAnalyzed: number;
  papersFailed: number;
  syllabusDocsCount?: number;
  notesDocsCount?: number;
  questionsDetected: number;
  topicsDetected: number;
  repeatedPatternsDetected: number;
  unitsDetected?: number;
}

export interface MappingQuality {
  totalQuestions: number;
  confidentMappings: number;
  uncertainMappings: number;
  unmappedQuestions: number;
  method: string;
  notes?: string;
}

export interface AnalysisResult {
  id?: string;
  createdAt?: string;
  subjectName?: string;
  courseName?: string;
  summary: AnalysisSummary;
  papers: PaperStatus[];
  syllabusUnits?: SyllabusUnit[];
  prerequisites?: PrerequisiteItem[];
  topics: Topic[];
  questionPatterns: QuestionPattern[];
  yearTrends?: YearTrendItem[];
  questionTypes?: QuestionTypeItem[];
  unitDistribution?: UnitDistributionItem[];
  crossDocumentMatrix?: CrossDocumentMatrixItem[];
  preparationOrder: PreparationOrderItem[];
  priorityMatrix?: PriorityMatrixItem[];
  mappingQuality?: MappingQuality;
  analysisMethod?: string;
  analyzedAt?: string;
  documentErrors?: DocumentError[];
}

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
  error?: { message: string; stack?: string };
}

export type AnalysisPhase = 'idle' | 'uploading' | 'processing' | 'analyzing' | 'done' | 'error';

// Auth Types
export interface AuthUser {
  id: string;
  email: string;
  name?: string;
  createdAt?: string;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
}

// RAG & Chat Types
export type DocumentCategory = 'syllabus' | 'notes' | 'pyq' | 'other';

export interface DocumentItem {
  id: string;
  originalName: string;
  mimeType: string;
  category?: DocumentCategory;
  fileSize: number;
  totalPages: number;
  totalChunks: number;
  createdAt: string;
}

export interface AnalysisHistoryItem {
  id: string;
  createdAt: string;
  subjectName: string;
  courseName: string;
  summary: AnalysisSummary;
}

export interface ConversationItem {
  id: string;
  title: string;
  createdAt: string;
}

export interface SourceReference {
  documentId: string;
  documentName: string;
  pageNumber: number;
  excerpt: string;
  score: number;
}

export interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  content: string;
  mode: 'rag' | 'general';
  sources: SourceReference[];
  createdAt: string;
  isProcessing?: boolean;
}

export type AppTab =
  | 'chat'
  | 'documents'
  | 'analysis'
  | 'teach'
  | 'notes'
  | 'practice'
  | 'flashcards'
  | 'planner'
  | 'analytics';

export interface LearningSession {
  id: string;
  subject: string;
  unitName: string;
  topic: string;
  level: 'beginner' | 'intermediate' | 'advanced';
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    sources?: SourceReference[];
    createdAt: string;
  }>;
  sources: SourceReference[];
  createdAt: string;
  updatedAt: string;
}

export type NoteMode =
  | 'topic'
  | 'chapter'
  | 'unit'
  | 'definitions'
  | 'concepts'
  | 'formulas'
  | 'quick_revision'
  | 'exam_oriented';

export interface GeneratedNote {
  id: string;
  subject: string;
  unitName: string;
  topic: string;
  mode: NoteMode;
  title: string;
  content: string;
  sources: SourceReference[];
  reused?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PracticeQuestion {
  id: string;
  questionText: string;
  questionType: 'mcq' | 'true_false' | 'short_answer' | 'long_answer' | 'numerical';
  options: string[];
  correctAnswer?: string;
  explanation?: string;
  topic: string;
  unitName: string;
  difficulty: 'easy' | 'medium' | 'hard';
  marks: number;
  sourceReferences?: Array<{ documentName: string; pageNumber: number }>;
}

export interface QuestionSet {
  id: string;
  subject: string;
  unitName: string;
  topic: string;
  difficulty: string;
  questionType: string;
  disclaimer?: string;
  questions: PracticeQuestion[];
  createdAt: string;
}

export interface QuizAttempt {
  id: string;
  questionSetId: string | null;
  mode: 'quiz' | 'mock';
  subject: string;
  title: string;
  questions: PracticeQuestion[];
  answers: Record<string, string>;
  markedForReview: string[];
  durationSeconds: number;
  startedAt: string;
  expiresAt: string | null;
  submittedAt: string | null;
  status: 'in_progress' | 'submitted' | 'expired';
  score: number;
  totalMarks: number;
  accuracy: number;
  topicBreakdown: Record<string, { correct: number; total: number; accuracy: number }>;
  questionResults?: Array<{
    questionId: string;
    submittedAnswer: string | null;
    correctAnswer: string;
    isCorrect: boolean;
    unanswered: boolean;
    marksEarned: number;
    marksPossible: number;
    explanation: string;
    formativeFeedback: string | null;
  }>;
}

export interface Flashcard {
  id: string;
  type: 'definition' | 'concept' | 'formula' | 'qa' | 'pyq_inspired';
  front: string;
  back: string;
  formula?: string;
  sourceReference?: string;
  difficulty: 'easy' | 'medium' | 'hard';
  intervalDays: number;
  easeFactor: number;
  reviewCount: number;
  lastReviewedAt: string | null;
  nextReviewAt: string;
}

export interface FlashcardDeck {
  id: string;
  subject: string;
  unitName: string;
  topic: string;
  title: string;
  cards: Flashcard[];
  createdAt: string;
}

export interface StudyTask {
  id: string;
  date: string;
  topic: string;
  unitName: string;
  taskType: string;
  durationMinutes: number;
  priority: 'High' | 'Medium' | 'Low';
  completed: boolean;
}

export interface StudyPlan {
  id: string;
  subject: string;
  examDate: string;
  dailyHours: number;
  sessionMinutes: number;
  cycleDetected?: boolean;
  cycleNodes?: string[];
  tasks: StudyTask[];
  unscheduledTopics: Array<{ topic: string; reason: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface StudentAnalytics {
  summary: {
    totalQuizzesAttempted: number;
    totalMocksAttempted: number;
    overallObjectiveAccuracy: number;
    objectiveDenominator: string;
    completedStudyTasks: number;
    remainingStudyTasks: number;
    flashcardsTotal: number;
    flashcardsDue: number;
    flashcardsReviewed: number;
    syllabusPreparationProgress: number;
    generatedNotesCount: number;
  };
  subjectAccuracy: Array<{ subject: string; attempts: number; correct: number; total: number; accuracy: number }>;
  topicAccuracy: Array<{ topic: string; correct: number; total: number; accuracy: number }>;
  recentTrends: Array<{ id: string; title: string; mode: string; accuracy: number; score: number; totalMarks: number; submittedAt: string }>;
  strongTopics: Array<{ topic: string; accuracy: number; attempts: number; correct: number }>;
  weakTopics: Array<{
    topic: string;
    accuracy: number | null;
    attempts: number;
    correct: number;
    weaknessScore: number;
    hasNotesGap: boolean;
    insufficientEvidence: boolean;
    reason: string;
    actions: string[];
  }>;
}
