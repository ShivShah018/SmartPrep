import { useState, useEffect, type FormEvent } from 'react';
import {
  runTeachApi,
  fetchTeachSessionsApi,
  deleteTeachSessionApi,
} from '../api/client';
import MarkdownRenderer from './MarkdownRenderer';
import type { AppTab, LearningSession } from '../types';

interface Props {
  initialTopic?: string;
  initialSubject?: string;
  initialUnit?: string;
  onNavigateTopic?: (tab: AppTab, topic: string, subject?: string, unitName?: string) => void;
}

export default function TeachView({
  initialTopic = '',
  initialSubject = '',
  initialUnit = '',
  onNavigateTopic,
}: Props) {
  const [sessions, setSessions] = useState<LearningSession[]>([]);
  const [active, setActive] = useState<LearningSession | null>(null);
  const [topic, setTopic] = useState(initialTopic);
  const [subject, setSubject] = useState(initialSubject);
  const [unitName, setUnitName] = useState(initialUnit);
  const [level, setLevel] = useState<'beginner' | 'intermediate' | 'advanced'>('intermediate');
  const [followUp, setFollowUp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchTeachSessionsApi()
      .then((list) => setSessions(list))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (initialTopic) setTopic(initialTopic);
    if (initialSubject) setSubject(initialSubject);
    if (initialUnit) setUnitName(initialUnit);
  }, [initialTopic, initialSubject, initialUnit]);

  const startLesson = async (e: FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const session = await runTeachApi({ topic: topic.trim(), subject, unitName, level });
      setActive(session);
      setSessions((prev) => [session, ...prev.filter((s) => s.id !== session.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start tutoring session.');
    } finally {
      setBusy(false);
    }
  };

  const sendFollowUp = async (e: FormEvent) => {
    e.preventDefault();
    if (!active || !followUp.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await runTeachApi({
        sessionId: active.id,
        topic: active.topic,
        level: active.level,
        followUp: followUp.trim(),
      });
      setActive(updated);
      setFollowUp('');
      setSessions((prev) => [updated, ...prev.filter((s) => s.id !== updated.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send follow-up.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    await deleteTeachSessionApi(id);
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (active?.id === id) setActive(null);
  };

  return (
    <div className="documents-view">
      <div className="view-header">
        <h1>AI Teach Me</h1>
        <p>Structured, citation-grounded concept explanations tailored to your level.</p>
      </div>

      <form className="card" onSubmit={startLesson} style={{ display: 'grid', gap: '12px', marginBottom: '20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Topic *</span>
            <input
              type="text"
              required
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g. Fourier Transform"
              disabled={busy}
            />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Subject</span>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Digital Signal Processing"
              disabled={busy}
            />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Unit</span>
            <input
              type="text"
              value={unitName}
              onChange={(e) => setUnitName(e.target.value)}
              placeholder="e.g. Unit 2"
              disabled={busy}
            />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Level</span>
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value as 'beginner' | 'intermediate' | 'advanced')}
              disabled={busy}
            >
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>
          </label>
        </div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary" disabled={busy || !topic.trim()}>
            {busy ? 'Preparing lesson...' : 'Start Guided Lesson'}
          </button>
        </div>
      </form>

      {active && (
        <section className="card" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
            <div>
              <h3 style={{ margin: 0 }}>{active.topic}</h3>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                {[active.subject, active.unitName, `${active.level} level`].filter(Boolean).join(' · ')}
              </span>
            </div>
            {onNavigateTopic && (
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-secondary" onClick={() => onNavigateTopic('notes', active.topic, active.subject, active.unitName)}>
                  Generate Notes
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => onNavigateTopic('practice', active.topic, active.subject, active.unitName)}>
                  Practice Quiz
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => onNavigateTopic('flashcards', active.topic, active.subject, active.unitName)}>
                  Flashcards
                </button>
              </div>
            )}
          </div>

          <div style={{ display: 'grid', gap: '14px' }}>
            {active.messages.map((m) => (
              <div key={m.id} style={{ padding: '12px', borderRadius: '8px', background: m.role === 'user' ? 'var(--bg)' : 'transparent', border: '1px solid var(--border)' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 700, marginBottom: '6px', color: 'var(--text-muted)' }}>
                  {m.role === 'user' ? 'YOU' : 'SMARTPREP TUTOR'}
                </div>
                <MarkdownRenderer content={m.content} />
              </div>
            ))}
          </div>

          {active.sources && active.sources.length > 0 && (
            <div style={{ marginTop: '12px', fontSize: '12px', color: 'var(--text-muted)' }}>
              <strong>Grounded Sources:</strong>{' '}
              {active.sources.map((s) => `${s.documentName} (p. ${s.pageNumber})`).join(', ')}
            </div>
          )}

          <form onSubmit={sendFollowUp} style={{ display: 'flex', gap: '8px', marginTop: '14px' }}>
            <input
              type="text"
              value={followUp}
              onChange={(e) => setFollowUp(e.target.value)}
              placeholder="Ask a follow-up question about this topic..."
              disabled={busy}
              style={{ flex: 1 }}
            />
            <button type="submit" className="btn btn-primary" disabled={busy || !followUp.trim()}>
              {busy ? 'Thinking...' : 'Ask Follow-up'}
            </button>
          </form>
        </section>
      )}

      {sessions.length > 0 && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Saved Learning Sessions ({sessions.length})</h3>
          <div style={{ display: 'grid', gap: '8px' }}>
            {sessions.map((s) => (
              <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: '8px' }}>
                <div>
                  <strong>{s.topic}</strong>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                    {s.level} · {s.messages.length / 2} turn(s)
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setActive(s)}>Open</button>
                  <button type="button" className="btn btn-ghost" onClick={() => handleDelete(s.id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
