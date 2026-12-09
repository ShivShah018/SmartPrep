import axios from 'axios';
import type {
  AnalysisHistoryItem,
  AnalysisResult,
  ApiResponse,
  AuthSession,
  AuthUser,
  DocumentCategory,
  DocumentItem,
  ConversationItem,
  ChatMessage,
  LearningSession,
  GeneratedNote,
  NoteMode,
  QuestionSet,
  QuizAttempt,
  FlashcardDeck,
  StudyPlan,
  StudentAnalytics,
} from '../types';

const AUTH_TOKEN_KEY = 'smartprep.auth.token';
const AUTH_USER_KEY = 'smartprep.auth.user';

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(AUTH_USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function setAuthSession(session: AuthSession): void {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, session.token);
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(session.user));
  } catch {
    // localStorage can be unavailable in privacy mode; the in-memory
    // Authorization header still works for the current page session.
  }
}

export function clearAuthSession(): void {
  try {
    localStorage.removeItem(AUTH_TOKEN_KEY);
    localStorage.removeItem(AUTH_USER_KEY);
  } catch {
    // ignore
  }
}

const client = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '',
  timeout: 180000,
});

client.interceptors.request.use((requestConfig) => {
  const token = getAuthToken();
  if (token) {
    requestConfig.headers = requestConfig.headers || {};
    requestConfig.headers.Authorization = `Bearer ${token}`;
  }
  return requestConfig;
});

client.interceptors.response.use(
  (response) => response,
  (error) => {
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 401 && !String(error.config?.url || '').includes('/api/auth/')) {
        clearAuthSession();
        window.dispatchEvent(new CustomEvent('smartprep:unauthorized'));
      }
      if (error.response?.data?.error?.message) {
        return Promise.reject(new Error(error.response.data.error.message));
      }
    }
    return Promise.reject(error);
  }
);

// Auth API
export async function registerApi(params: {
  email: string;
  password: string;
  name?: string;
}): Promise<AuthSession> {
  const res = await client.post<ApiResponse<AuthSession>>('/api/auth/register', params);
  if (!res.data.success) throw new Error(res.data.error?.message || 'Registration failed.');
  return res.data.data;
}

export async function loginApi(params: { email: string; password: string }): Promise<AuthSession> {
  const res = await client.post<ApiResponse<AuthSession>>('/api/auth/login', params);
  if (!res.data.success) throw new Error(res.data.error?.message || 'Login failed.');
  return res.data.data;
}

export async function fetchMeApi(): Promise<AuthUser> {
  const res = await client.get<ApiResponse<{ user: AuthUser }>>('/api/auth/me');
  if (!res.data.success) throw new Error(res.data.error?.message || 'Could not load profile.');
  return res.data.data.user;
}

export interface UploadAnalysisParams {
  files?: File[];
  pyqFiles?: File[];
  syllabusFiles?: File[];
  notesFiles?: File[];
  subjectName: string;
  courseName: string;
  onProgress?: (phase: 'uploading' | 'processing' | 'analyzing') => void;
}

export async function uploadAndAnalyze({
  files = [],
  pyqFiles = [],
  syllabusFiles = [],
  notesFiles = [],
  subjectName,
  courseName,
  onProgress,
}: UploadAnalysisParams): Promise<AnalysisResult> {
  const formData = new FormData();
  
  if (pyqFiles.length > 0 || syllabusFiles.length > 0 || notesFiles.length > 0) {
    pyqFiles.forEach((file) => formData.append('pyqFiles', file));
    syllabusFiles.forEach((file) => formData.append('syllabusFiles', file));
    notesFiles.forEach((file) => formData.append('notesFiles', file));
  } else {
    files.forEach((file) => formData.append('papers', file));
  }

  if (subjectName) formData.append('subjectName', subjectName);
  if (courseName) formData.append('courseName', courseName);

  onProgress?.('uploading');

  const res = await client.post<ApiResponse<AnalysisResult>>('/api/analysis', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: () => onProgress?.('uploading'),
  });

  if (!res.data.success) {
    throw new Error(res.data.error?.message || 'Analysis failed.');
  }

  onProgress?.('analyzing');
  return res.data.data;
}

export async function fetchAnalysisHistoryApi(): Promise<AnalysisHistoryItem[]> {
  const res = await client.get<ApiResponse<{ results: AnalysisHistoryItem[] }>>('/api/analysis');
  if (!res.data.success) throw new Error(res.data.error?.message || 'Failed to load analysis history.');
  return res.data.data.results;
}

export async function fetchAnalysisByIdApi(id: string): Promise<AnalysisResult> {
  const res = await client.get<ApiResponse<AnalysisResult>>(`/api/analysis/${id}`);
  if (!res.data.success) throw new Error(res.data.error?.message || 'Failed to load analysis.');
  return res.data.data;
}

// Document Management API
export async function fetchDocuments(): Promise<DocumentItem[]> {
  const res = await client.get<ApiResponse<{ documents: DocumentItem[] }>>('/api/documents');
  return res.data.data.documents;
}

export async function uploadDocumentsApi(
  files: File[],
  category: DocumentCategory = 'other'
): Promise<DocumentItem[]> {
  const formData = new FormData();
  formData.append('category', category);
  files.forEach((f) => formData.append('files', f));

  const res = await client.post<ApiResponse<{ documents: DocumentItem[] }>>('/api/documents/upload', formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });

  if (!res.data.success) {
    throw new Error(res.data.error?.message || 'Document upload failed.');
  }
  return res.data.data.documents;
}

export async function deleteDocumentApi(id: string): Promise<void> {
  await client.delete(`/api/documents/${id}`);
}

// Chat API
export async function fetchConversationsApi(): Promise<ConversationItem[]> {
  const res = await client.get<ApiResponse<{ conversations: ConversationItem[] }>>('/api/chat/conversations');
  return res.data.data.conversations;
}

export async function createConversationApi(title?: string): Promise<ConversationItem> {
  const res = await client.post<ApiResponse<{ conversation: ConversationItem }>>('/api/chat/conversations', { title });
  return res.data.data.conversation;
}

export async function fetchConversationMessagesApi(id: string): Promise<ChatMessage[]> {
  const res = await client.get<ApiResponse<{ conversationId: string; messages: ChatMessage[] }>>(`/api/chat/conversations/${id}`);
  return res.data.data.messages;
}

export async function deleteConversationApi(id: string): Promise<void> {
  await client.delete(`/api/chat/conversations/${id}`);
}

export async function sendChatMessageApi(params: {
  conversationId?: string;
  query: string;
  mode?: 'rag' | 'general';
  documentIds?: string[];
}): Promise<{ conversationId: string; userMessage: ChatMessage; assistantMessage: ChatMessage }> {
  const res = await client.post<
    ApiResponse<{ conversationId: string; userMessage: ChatMessage; assistantMessage: ChatMessage }>
  >('/api/chat/message', params);

  if (!res.data.success) {
    throw new Error(res.data.error?.message || 'Failed to generate response.');
  }

  return res.data.data;
}

// Real-Time SSE Stream API
export async function sendChatMessageStreamApi(params: {
  conversationId?: string;
  query: string;
  mode?: 'rag' | 'general';
  documentIds?: string[];
  onChunk: (text: string) => void;
  onDone: (data: { conversationId: string; assistantMessage: ChatMessage }) => void;
  onError: (err: Error) => void;
}): Promise<void> {
  try {
    const token = getAuthToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const apiBase = import.meta.env.VITE_API_URL || '';
    const response = await fetch(`${apiBase}/api/chat/stream`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        conversationId: params.conversationId,
        query: params.query,
        mode: params.mode || 'rag',
        documentIds: params.documentIds,
      }),
    });

    if (!response.ok || !response.body) {
      if (response.status === 401) {
        clearAuthSession();
        window.dispatchEvent(new CustomEvent('smartprep:unauthorized'));
      }
      let message = `HTTP ${response.status}: Streaming connection failed.`;
      try {
        const body = await response.json();
        if (body?.error?.message) message = body.error.message;
      } catch {
        // response was not JSON
      }
      throw new Error(message);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split('\n\n');
      buffer = events.pop() || '';

      for (const eventStr of events) {
        if (!eventStr.trim()) continue;
        const lines = eventStr.split('\n');
        let eventType = '';
        let dataStr = '';

        for (const line of lines) {
          if (line.startsWith('event: ')) {
            eventType = line.slice(7).trim();
          } else if (line.startsWith('data: ')) {
            dataStr = line.slice(6).trim();
          }
        }

        if (eventType === 'chunk' && dataStr) {
          const parsed = JSON.parse(dataStr);
          params.onChunk(parsed.text);
        } else if (eventType === 'done' && dataStr) {
          const parsed = JSON.parse(dataStr);
          params.onDone(parsed);
        } else if (eventType === 'error' && dataStr) {
          const parsed = JSON.parse(dataStr);
          params.onError(new Error(parsed.message || 'Stream processing failed.'));
        }
      }
    }
  } catch (err) {
    params.onError(err instanceof Error ? err : new Error('Stream error.'));
  }
}

// Teach Me API
export async function runTeachApi(params: {
  sessionId?: string | null;
  subject?: string;
  unitName?: string;
  topic: string;
  level?: 'beginner' | 'intermediate' | 'advanced';
  followUp?: string;
}): Promise<LearningSession> {
  const res = await client.post<ApiResponse<{ session: LearningSession }>>('/api/study/teach', params);
  return res.data.data.session;
}

export async function fetchTeachSessionsApi(): Promise<LearningSession[]> {
  const res = await client.get<ApiResponse<{ sessions: LearningSession[] }>>('/api/study/teach');
  return res.data.data.sessions;
}

export async function deleteTeachSessionApi(id: string): Promise<void> {
  await client.delete(`/api/study/teach/${id}`);
}

// AI Notes API
export async function generateNoteApi(params: {
  subject?: string;
  unitName?: string;
  topic: string;
  mode?: NoteMode;
  forceRegenerate?: boolean;
}): Promise<GeneratedNote> {
  const res = await client.post<ApiResponse<{ note: GeneratedNote }>>('/api/study/notes', params);
  return res.data.data.note;
}

export async function fetchNotesApi(): Promise<GeneratedNote[]> {
  const res = await client.get<ApiResponse<{ notes: GeneratedNote[] }>>('/api/study/notes');
  return res.data.data.notes;
}

export async function renameNoteApi(id: string, title: string): Promise<void> {
  await client.patch(`/api/study/notes/${id}`, { title });
}

export async function deleteNoteApi(id: string): Promise<void> {
  await client.delete(`/api/study/notes/${id}`);
}

// Flashcards API
export async function generateFlashcardsApi(params: {
  subject?: string;
  unitName?: string;
  topic: string;
  count?: number;
}): Promise<FlashcardDeck> {
  const res = await client.post<ApiResponse<{ deck: FlashcardDeck }>>('/api/study/flashcards', params);
  return res.data.data.deck;
}

export async function fetchFlashcardsApi(): Promise<FlashcardDeck[]> {
  const res = await client.get<ApiResponse<{ decks: FlashcardDeck[] }>>('/api/study/flashcards');
  return res.data.data.decks;
}

export async function reviewFlashcardApi(deckId: string, cardId: string, rating: 'easy' | 'medium' | 'hard'): Promise<FlashcardDeck> {
  const res = await client.post<ApiResponse<{ deck: FlashcardDeck }>>(`/api/study/flashcards/${deckId}/review`, { cardId, rating });
  return res.data.data.deck;
}

export async function deleteFlashcardDeckApi(id: string): Promise<void> {
  await client.delete(`/api/study/flashcards/${id}`);
}

// Questions, Quizzes & Mock Exams API
export async function generateQuestionSetApi(params: {
  subject?: string;
  unitName?: string;
  topic: string;
  difficulty?: 'easy' | 'medium' | 'hard' | 'mixed';
  questionType?: 'mcq' | 'true_false' | 'short_answer' | 'long_answer' | 'numerical' | 'mixed';
  count?: number;
}): Promise<QuestionSet> {
  const res = await client.post<ApiResponse<{ questionSet: QuestionSet }>>('/api/assessment/questions/generate', params);
  return res.data.data.questionSet;
}

export async function fetchQuestionSetsApi(): Promise<QuestionSet[]> {
  const res = await client.get<ApiResponse<{ questionSets: QuestionSet[] }>>('/api/assessment/questions');
  return res.data.data.questionSets;
}

export async function startAttemptApi(params: {
  mode: 'quiz' | 'mock';
  questionSetId?: string;
  subject?: string;
  topic?: string;
  difficulty?: 'easy' | 'medium' | 'hard' | 'mixed';
  questionType?: 'mcq' | 'true_false' | 'short_answer' | 'long_answer' | 'numerical' | 'mixed';
  count?: number;
  durationMinutes?: number;
  incorrectOnlyFromAttemptId?: string;
}): Promise<QuizAttempt> {
  const res = await client.post<ApiResponse<{ attempt: QuizAttempt }>>('/api/assessment/attempts', params);
  return res.data.data.attempt;
}

export async function fetchAttemptsApi(): Promise<QuizAttempt[]> {
  const res = await client.get<ApiResponse<{ attempts: QuizAttempt[] }>>('/api/assessment/attempts');
  return res.data.data.attempts;
}

export async function saveAttemptProgressApi(id: string, answers: Record<string, string>, markedForReview: string[]): Promise<QuizAttempt> {
  const res = await client.patch<ApiResponse<{ attempt: QuizAttempt }>>(`/api/assessment/attempts/${id}/progress`, { answers, markedForReview });
  return res.data.data.attempt;
}

export async function submitAttemptApi(id: string, answers: Record<string, string>): Promise<QuizAttempt> {
  const res = await client.post<ApiResponse<{ attempt: QuizAttempt }>>(`/api/assessment/attempts/${id}/submit`, { answers });
  return res.data.data.attempt;
}

// Study Planner API
export async function createStudyPlanApi(params: {
  subject?: string;
  examDate: string;
  dailyHours?: number;
  sessionMinutes?: number;
  topics?: string[];
}): Promise<StudyPlan> {
  const res = await client.post<ApiResponse<{ plan: StudyPlan }>>('/api/assessment/plans', params);
  return res.data.data.plan;
}

export async function fetchStudyPlansApi(): Promise<StudyPlan[]> {
  const res = await client.get<ApiResponse<{ plans: StudyPlan[] }>>('/api/assessment/plans');
  return res.data.data.plans;
}

export async function toggleStudyTaskApi(planId: string, taskId: string, completed: boolean): Promise<StudyPlan> {
  const res = await client.patch<ApiResponse<{ plan: StudyPlan }>>(`/api/assessment/plans/${planId}/tasks/${taskId}`, { completed });
  return res.data.data.plan;
}

export async function reschedulePlanApi(planId: string, dailyHours?: number): Promise<StudyPlan> {
  const res = await client.post<ApiResponse<{ plan: StudyPlan }>>(`/api/assessment/plans/${planId}/reschedule`, { dailyHours });
  return res.data.data.plan;
}

// Performance Analytics API
export async function fetchAnalyticsApi(): Promise<StudentAnalytics> {
  const res = await client.get<ApiResponse<{ analytics: StudentAnalytics }>>('/api/assessment/analytics');
  return res.data.data.analytics;
}