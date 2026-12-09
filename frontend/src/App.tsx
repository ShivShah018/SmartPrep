import { useState, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import ChatView from './components/ChatView';
import DocumentsView from './components/DocumentsView';
import DashboardView from './components/DashboardView';
import UploadView from './components/UploadView';
import TeachView from './components/TeachView';
import NotesView from './components/NotesView';
import PracticeView from './components/PracticeView';
import FlashcardsView from './components/FlashcardsView';
import PlannerView from './components/PlannerView';
import AnalyticsView from './components/AnalyticsView';
import FocusAudioPlayer from './components/FocusAudioPlayer';
import AuthView from './components/AuthView';
import { classifyQueryClient } from './utils/router';
import {
  fetchDocuments,
  uploadDocumentsApi,
  deleteDocumentApi,
  fetchConversationsApi,
  fetchConversationMessagesApi,
  sendChatMessageStreamApi,
  deleteConversationApi,
  uploadAndAnalyze,
  fetchAnalysisHistoryApi,
  fetchAnalysisByIdApi,
  fetchMeApi,
  getAuthToken,
  getStoredUser,
  clearAuthSession,
  setAuthSession,
} from './api/client';
import type {
  AnalysisHistoryItem,
  AppTab,
  AuthSession,
  AuthUser,
  DocumentCategory,
  DocumentItem,
  ConversationItem,
  ChatMessage,
  AnalysisPhase,
  AnalysisResult,
} from './types';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('chat');
  const [topicContext, setTopicContext] = useState<{ topic: string; subject: string; unitName: string }>({
    topic: '',
    subject: '',
    unitName: '',
  });
  const [analyticsRefresh, setAnalyticsRefresh] = useState(0);
  const [user, setUser] = useState<AuthUser | null>(getStoredUser());
  const [authChecking, setAuthChecking] = useState(Boolean(getAuthToken()));

  // Documents state
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  
  // Conversations & Chat state
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isChatLoading, setIsChatLoading] = useState(false);

  // Past Paper Analysis state (preserved)
  const [analysisPhase, setAnalysisPhase] = useState<AnalysisPhase>('idle');
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisHistory, setAnalysisHistory] = useState<AnalysisHistoryItem[]>([]);

  // Validate any persisted token before showing the workspace, so an expired
  // session never flashes private-looking UI or fires 401 requests.
  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setDocuments([]);
      setConversations([]);
      setMessages([]);
      setActiveConversationId(null);
      setAnalysisResult(null);
      setAnalysisPhase('idle');
      setAnalysisHistory([]);
    };

    window.addEventListener('smartprep:unauthorized', onUnauthorized);

    const token = getAuthToken();
    if (!token) {
      setAuthChecking(false);
      return () => window.removeEventListener('smartprep:unauthorized', onUnauthorized);
    }

    fetchMeApi()
      .then((me) => {
        setUser(me);
        setAuthSession({ token, user: me });
      })
      .catch(() => {
        clearAuthSession();
        setUser(null);
      })
      .finally(() => setAuthChecking(false));

    return () => window.removeEventListener('smartprep:unauthorized', onUnauthorized);
  }, []);

  // Load per-user data only after authentication.
  useEffect(() => {
    if (!user) return;
    loadDocuments();
    loadConversations();
    loadAnalysisHistory();
  }, [user]);

  const handleAuthenticated = (session: AuthSession) => {
    setUser(session.user);
  };

  const handleLogout = () => {
    clearAuthSession();
    setUser(null);
    setDocuments([]);
    setConversations([]);
    setMessages([]);
    setActiveConversationId(null);
    setAnalysisResult(null);
    setAnalysisPhase('idle');
    setAnalysisError(null);
    setAnalysisHistory([]);
    setActiveTab('chat');
  };

  const loadAnalysisHistory = async () => {
    try {
      const history = await fetchAnalysisHistoryApi();
      setAnalysisHistory(history);
    } catch (err) {
      console.error('Failed to load analysis history:', err);
    }
  };

  const loadDocuments = async () => {
    try {
      const docs = await fetchDocuments();
      setDocuments(docs);
    } catch (err) {
      console.error('Failed to load documents:', err);
    }
  };

  const loadConversations = async () => {
    try {
      const convs = await fetchConversationsApi();
      setConversations(convs);
    } catch (err) {
      console.error('Failed to load conversations:', err);
    }
  };

  const handleSelectConversation = async (id: string) => {
    setActiveConversationId(id);
    setActiveTab('chat');
    try {
      const msgs = await fetchConversationMessagesApi(id);
      setMessages(msgs);
    } catch (err) {
      console.error('Failed to load messages:', err);
    }
  };

  const handleNewChat = () => {
    setActiveConversationId(null);
    setMessages([]);
    setActiveTab('chat');
  };

  const handleDeleteConversation = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteConversationApi(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (activeConversationId === id) {
        handleNewChat();
      }
    } catch (err) {
      console.error('Failed to delete conversation:', err);
    }
  };

  const handleUploadDocuments = async (files: File[], category: DocumentCategory = 'other') => {
    await uploadDocumentsApi(files, category);
    await loadDocuments();
  };

  const handleDeleteDocument = async (id: string) => {
    await deleteDocumentApi(id);
    await loadDocuments();
  };

  const handleSendMessage = async (query: string, mode: 'rag' | 'general') => {
    const userTempId = `user-${Date.now()}`;
    const assistantTempId = `assistant-${Date.now()}`;

    // Instant client classification to ensure immediate correct mode badge & status
    const route = classifyQueryClient(query, mode);
    const initialMessageMode: 'rag' | 'general' = route === 'rag' ? 'rag' : 'general';

    const userMsg: ChatMessage = {
      id: userTempId,
      sender: 'user',
      content: query,
      mode: initialMessageMode,
      sources: [],
      createdAt: new Date().toISOString(),
    };

    const assistantMsg: ChatMessage = {
      id: assistantTempId,
      sender: 'assistant',
      content: '',
      mode: initialMessageMode,
      sources: [],
      createdAt: new Date().toISOString(),
      isProcessing: true,
    };

    // 1. Immediately render user message & assistant placeholder with exact mode
    setMessages((prev) => [...prev, userMsg, assistantMsg]);
    setIsChatLoading(true);

    // 2. Real-time streaming API call
    await sendChatMessageStreamApi({
      conversationId: activeConversationId || undefined,
      query,
      mode,
      onChunk: (chunkText) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantTempId
              ? {
                  ...m,
                  content: m.content + chunkText,
                  isProcessing: false, // First stream chunk removes status animation immediately
                }
              : m
          )
        );
      },
      onDone: async (res) => {
        if (!activeConversationId && res.conversationId) {
          setActiveConversationId(res.conversationId);
          await loadConversations();
        }
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantTempId
              ? {
                  ...m,
                  id: res.assistantMessage.id || assistantTempId,
                  content: res.assistantMessage.content || m.content,
                  mode: res.assistantMessage.mode || m.mode,
                  sources: res.assistantMessage.sources || [],
                  isProcessing: false,
                }
              : m
          )
        );
        setIsChatLoading(false);
      },
      onError: (err) => {
        console.error('Stream error:', err);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantTempId
              ? {
                  ...m,
                  content: m.content || '⚠️ I couldn\'t generate a response right now. Please try again.',
                  sources: [],
                  isProcessing: false,
                }
              : m
          )
        );
        setIsChatLoading(false);
      },
    });
  };

  // Phase 2 Academic Intelligence & Past Paper Analysis
  const handleAnalyze = async (
    dataInput: { pyqFiles?: File[]; syllabusFiles?: File[]; notesFiles?: File[]; files?: File[] } | File[],
    subjectName: string,
    courseName: string
  ) => {
    setAnalysisError(null);
    setAnalysisResult(null);
    setAnalysisPhase('uploading');
    try {
      const payload = Array.isArray(dataInput)
        ? { files: dataInput, subjectName, courseName }
        : { ...dataInput, subjectName, courseName };

      const data = await uploadAndAnalyze({
        ...payload,
        onProgress: (p) => setAnalysisPhase(p),
      });
      setAnalysisResult(data);
      setAnalysisPhase('done');
      await loadAnalysisHistory();
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Something went wrong during analysis.');
      setAnalysisPhase('error');
    }
  };

  const handleOpenSavedAnalysis = async (id: string) => {
    setAnalysisError(null);
    setAnalysisPhase('analyzing');
    try {
      const data = await fetchAnalysisByIdApi(id);
      setAnalysisResult(data);
      setAnalysisPhase('done');
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Failed to load saved analysis.');
      setAnalysisPhase('error');
    }
  };

  const resetAnalysis = () => {
    setAnalysisPhase('idle');
    setAnalysisResult(null);
    setAnalysisError(null);
  };

  const handleNavigateTopic = (tab: AppTab, topic: string, subject = '', unitName = '') => {
    setTopicContext({ topic, subject, unitName });
    setActiveTab(tab);
  };

  if (authChecking) {
    return (
      <div className="auth-shell">
        <div className="auth-card card" style={{ textAlign: 'center' }}>
          <div className="brand-logo">🎓</div>
          <p style={{ color: 'var(--text-muted)' }}>Checking your session…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthView onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="app-container">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        conversations={conversations}
        activeConversationId={activeConversationId}
        onSelectConversation={handleSelectConversation}
        onNewChat={handleNewChat}
        onDeleteConversation={handleDeleteConversation}
        documents={documents}
        user={user}
        onLogout={handleLogout}
      />

      <main className="main-content">
        {activeTab === 'chat' && (
          <ChatView
            messages={messages}
            onSendMessage={handleSendMessage}
            isLoading={isChatLoading}
            documents={documents}
          />
        )}

        {activeTab === 'documents' && (
          <DocumentsView
            documents={documents}
            onUpload={handleUploadDocuments}
            onDelete={handleDeleteDocument}
          />
        )}

        {activeTab === 'analysis' && (
          <div className="analysis-tab-wrapper">
            {analysisPhase === 'done' && analysisResult ? (
              <DashboardView
                result={analysisResult}
                onReset={resetAnalysis}
                onNavigateTopic={handleNavigateTopic}
              />
            ) : (
              <UploadView
                phase={analysisPhase}
                error={analysisError}
                onAnalyze={handleAnalyze}
                onReset={resetAnalysis}
                history={analysisHistory}
                onSelectHistory={handleOpenSavedAnalysis}
              />
            )}
          </div>
        )}

        {activeTab === 'teach' && (
          <TeachView
            initialTopic={topicContext.topic}
            initialSubject={topicContext.subject}
            initialUnit={topicContext.unitName}
            onNavigateTopic={handleNavigateTopic}
          />
        )}

        {activeTab === 'notes' && (
          <NotesView
            initialTopic={topicContext.topic}
            initialSubject={topicContext.subject}
            initialUnit={topicContext.unitName}
          />
        )}

        {activeTab === 'practice' && (
          <PracticeView
            initialTopic={topicContext.topic}
            initialSubject={topicContext.subject}
            onAttemptSubmitted={() => setAnalyticsRefresh((n) => n + 1)}
          />
        )}

        {activeTab === 'flashcards' && (
          <FlashcardsView
            initialTopic={topicContext.topic}
            initialSubject={topicContext.subject}
          />
        )}

        {activeTab === 'planner' && (
          <PlannerView
            onNavigateTopic={handleNavigateTopic}
            onTaskUpdated={() => setAnalyticsRefresh((n) => n + 1)}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsView
            onNavigateTopic={handleNavigateTopic}
            refreshSignal={analyticsRefresh}
          />
        )}
      </main>

      <FocusAudioPlayer />
    </div>
  );
}