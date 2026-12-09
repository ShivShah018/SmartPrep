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
