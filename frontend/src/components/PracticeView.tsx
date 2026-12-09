import { useState, useEffect, type FormEvent } from 'react';
import {
  startAttemptApi,
  fetchAttemptsApi,
  saveAttemptProgressApi,
  submitAttemptApi,
} from '../api/client';
import type { QuizAttempt } from '../types';

interface Props {
  initialTopic?: string;
  initialSubject?: string;
  onAttemptSubmitted?: () => void;
}

export default function PracticeView({
  initialTopic = '',
  initialSubject = '',
  onAttemptSubmitted,
}: Props) {
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [active, setActive] = useState<QuizAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<string[]>([]);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);

  const [mode, setMode] = useState<'quiz' | 'mock'>('quiz');
  const [topic, setTopic] = useState(initialTopic);
  const [subject, setSubject] = useState(initialSubject);
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard' | 'mixed'>('mixed');
  const [questionType, setQuestionType] = useState<'mcq' | 'true_false' | 'short_answer' | 'long_answer' | 'numerical' | 'mixed'>('mixed');
  const [count, setCount] = useState(5);
  const [durationMinutes, setDurationMinutes] = useState(15);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchAttemptsApi().then(setAttempts).catch(() => {});
  }, []);

  useEffect(() => {
    if (initialTopic) setTopic(initialTopic);
    if (initialSubject) setSubject(initialSubject);
  }, [initialTopic, initialSubject]);

  // Live countdown timer for mock exams; auto-submits when time expires.
  useEffect(() => {
    if (!active || active.status !== 'in_progress' || active.mode !== 'mock' || !active.expiresAt) {
      setRemainingSec(null);
      return;
    }
    const tick = () => {
      const secs = Math.max(0, Math.floor((new Date(active.expiresAt!).getTime() - Date.now()) / 1000));
      setRemainingSec(secs);
      if (secs === 0) {
        submitAttemptApi(active.id, answers)
          .then((res) => {
            setActive(res);
            setAttempts((prev) => [res, ...prev.filter((a) => a.id !== res.id)]);
            onAttemptSubmitted?.();
          })
          .catch(() => {});
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [active, answers, onAttemptSubmitted]);

  const handleStart = async (e: FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const attempt = await startAttemptApi({
        mode,
        topic: topic.trim(),
        subject,
        difficulty,
        questionType,
        count,
        durationMinutes,
      });
      setActive(attempt);
      setAnswers(attempt.answers || {});
      setMarked(attempt.markedForReview || []);
      setAttempts((prev) => [attempt, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start quiz.');
    } finally {
      setBusy(false);
    }
  };

  const handleAnswer = (qId: string, value: string) => {
    setAnswers((prev) => ({ ...prev, [qId]: value }));
  };

  const toggleReview = (qId: string) => {
    setMarked((prev) => (prev.includes(qId) ? prev.filter((id) => id !== qId) : [...prev, qId]));
  };

  const handleSaveProgress = async () => {
    if (!active || active.status !== 'in_progress') return;
    const saved = await saveAttemptProgressApi(active.id, answers, marked);
    setActive(saved);
  };

  const handleSubmit = async () => {
    if (!active || active.status !== 'in_progress' || busy) return;
    setBusy(true);
    setError(null);
    try {
      const graded = await submitAttemptApi(active.id, answers);
      setActive(graded);
      setAttempts((prev) => [graded, ...prev.filter((a) => a.id !== graded.id)]);
      onAttemptSubmitted?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Submission failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRetryIncorrect = async (attemptId: string) => {
    setBusy(true);
    setError(null);
    try {
      const retry = await startAttemptApi({ mode: 'quiz', incorrectOnlyFromAttemptId: attemptId });
      setActive(retry);
      setAnswers({});
      setMarked([]);
      setAttempts((prev) => [retry, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No incorrect questions to retry.');
    } finally {
      setBusy(false);
    }
  };

  const formatTimer = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

  return (
    <div className="documents-view">
      <div className="view-header">
        <h1>Question Generator, Quizzes &amp; Mock Exams</h1>
        <p>Generate grounded practice questions, take quizzes or timed mock exams, and review explanations.</p>
      </div>

      <form className="card" onSubmit={handleStart} style={{ display: 'grid', gap: '12px', marginBottom: '20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Mode</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as 'quiz' | 'mock')} disabled={busy}>
              <option value="quiz">Interactive Quiz</option>
              <option value="mock">Timed Mock Exam</option>
            </select>
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Topic *</span>
            <input type="text" required value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. Binary Search Tree" disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Subject</span>
            <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. CS301" disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Difficulty</span>
            <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as 'easy' | 'medium' | 'hard' | 'mixed')} disabled={busy}>
              <option value="mixed">Mixed</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Type</span>
            <select value={questionType} onChange={(e) => setQuestionType(e.target.value as typeof questionType)} disabled={busy}>
              <option value="mixed">Mixed</option>
              <option value="mcq">MCQ</option>
              <option value="true_false">True / False</option>
              <option value="short_answer">Short Answer</option>
              <option value="long_answer">Long Answer</option>
              <option value="numerical">Numerical</option>
            </select>
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Questions</span>
            <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Number(e.target.value))} disabled={busy} />
          </label>
          {mode === 'mock' && (
            <label>
              <span style={{ fontSize: '12px', fontWeight: 600 }}>Duration (min)</span>
              <input type="number" min={1} max={240} value={durationMinutes} onChange={(e) => setDurationMinutes(Number(e.target.value))} disabled={busy} />
            </label>
          )}
        </div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <span style={{ fontSize: '11.5px', color: 'var(--text-muted)' }}>
            Practice questions are grounded in your materials and are not guaranteed future exam questions.
          </span>
          <button type="submit" className="btn btn-primary" disabled={busy || !topic.trim()}>
            {busy ? 'Generating...' : mode === 'mock' ? 'Start Timed Mock Exam' : 'Start Quiz'}
          </button>
        </div>
      </form>

      {active && (
        <section className="card" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
            <div>
              <h3 style={{ margin: 0 }}>{active.title}</h3>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Status: {active.status.toUpperCase()}
                {active.status !== 'in_progress' && ` · Score: ${active.score}/${active.totalMarks} (${active.accuracy}%)`}
              </span>
            </div>
            {remainingSec !== null && active.status === 'in_progress' && (
              <span className="priority-pill priority-high">Time Remaining: {formatTimer(remainingSec)}</span>
            )}
          </div>

          <div style={{ display: 'grid', gap: '14px' }}>
            {active.questions.map((q, idx) => {
              const result = active.questionResults?.find((r) => r.questionId === q.id);
              const isMarked = marked.includes(q.id);
              return (
                <div key={q.id} style={{ padding: '12px', border: '1px solid var(--border)', borderRadius: '8px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', marginBottom: '8px' }}>
                    <strong>
                      Q{idx + 1}. {q.questionText}
                    </strong>
                    <span className="paper-chip">{q.difficulty} · {q.marks}m</span>
                  </div>

                  {q.options && q.options.length > 0 ? (
                    <div style={{ display: 'grid', gap: '6px' }}>
                      {q.options.map((opt) => (
                        <label key={opt} style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                          <input
                            type="radio"
                            name={`q-${q.id}`}
                            value={opt}
                            checked={(answers[q.id] ?? result?.submittedAnswer ?? '') === opt}
                            disabled={active.status !== 'in_progress'}
                            onChange={() => handleAnswer(q.id, opt)}
                          />
                          <span>{opt}</span>
                        </label>
                      ))}
                    </div>
                  ) : (
                    <textarea
                      rows={3}
                      value={answers[q.id] ?? result?.submittedAnswer ?? ''}
                      disabled={active.status !== 'in_progress'}
                      onChange={(e) => handleAnswer(q.id, e.target.value)}
                      placeholder="Enter your answer..."
                      style={{ width: '100%' }}
                    />
                  )}

                  {active.status === 'in_progress' && (
                    <button type="button" className="btn btn-ghost" style={{ marginTop: '6px', fontSize: '12px' }} onClick={() => toggleReview(q.id)}>
                      {isMarked ? '★ Marked for Review' : '☆ Mark for Review'}
                    </button>
                  )}

                  {result && (
                    <div style={{ marginTop: '8px', padding: '8px', borderRadius: '6px', background: 'var(--bg)', fontSize: '12.5px' }}>
                      <div>
                        <strong>{result.isCorrect ? '✓ Correct' : '✗ Incorrect'}</strong> ({result.marksEarned}/{result.marksPossible} marks)
                      </div>
                      <div><strong>Reference Answer:</strong> {result.correctAnswer}</div>
                      <div><strong>Explanation:</strong> {result.explanation}</div>
                      {result.formativeFeedback && <div style={{ color: 'var(--text-muted)' }}>{result.formativeFeedback}</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '14px' }}>
            {active.status === 'in_progress' ? (
              <>
                <button type="button" className="btn btn-secondary" onClick={handleSaveProgress}>Save Progress</button>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={handleSubmit}>
                  {busy ? 'Submitting...' : 'Submit Answers'}
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-secondary" onClick={() => handleRetryIncorrect(active.id)}>
                Retry Incorrect Questions
              </button>
            )}
          </div>
        </section>
      )}

      {attempts.length > 0 && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Previous Attempts ({attempts.length})</h3>
          <div style={{ display: 'grid', gap: '8px' }}>
            {attempts.map((a) => (
              <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: '8px', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <strong>{a.title}</strong>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    {a.mode.toUpperCase()} · {a.status} · {a.score}/{a.totalMarks} ({a.accuracy}%)
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setActive(a);
                    setAnswers(a.answers || {});
                    setMarked(a.markedForReview || []);
                  }}
                >
                  Open
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
