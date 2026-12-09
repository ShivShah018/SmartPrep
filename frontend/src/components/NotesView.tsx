import { useState, useEffect, type FormEvent } from 'react';
import {
  generateNoteApi,
  fetchNotesApi,
  renameNoteApi,
  deleteNoteApi,
} from '../api/client';
import MarkdownRenderer from './MarkdownRenderer';
import type { GeneratedNote, NoteMode } from '../types';

const MODE_OPTIONS: Array<{ value: NoteMode; label: string }> = [
  { value: 'topic', label: 'Topic-wise Notes' },
  { value: 'chapter', label: 'Chapter-wise Summary' },
  { value: 'unit', label: 'Unit-wise Summary' },
  { value: 'definitions', label: 'Important Definitions' },
  { value: 'concepts', label: 'Key Concepts' },
  { value: 'formulas', label: 'Formula Sheet' },
  { value: 'quick_revision', label: 'Quick Revision Notes' },
  { value: 'exam_oriented', label: 'Examination-Oriented Notes' },
];

interface Props {
  initialTopic?: string;
  initialSubject?: string;
  initialUnit?: string;
}

export default function NotesView({ initialTopic = '', initialSubject = '', initialUnit = '' }: Props) {
  const [notes, setNotes] = useState<GeneratedNote[]>([]);
  const [active, setActive] = useState<GeneratedNote | null>(null);
  const [topic, setTopic] = useState(initialTopic);
  const [subject, setSubject] = useState(initialSubject);
  const [unitName, setUnitName] = useState(initialUnit);
  const [mode, setMode] = useState<NoteMode>('topic');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    fetchNotesApi().then(setNotes).catch(() => {});
  }, []);

  useEffect(() => {
    if (initialTopic) setTopic(initialTopic);
    if (initialSubject) setSubject(initialSubject);
    if (initialUnit) setUnitName(initialUnit);
  }, [initialTopic, initialSubject, initialUnit]);

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    if (!topic.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const note = await generateNoteApi({ topic: topic.trim(), subject, unitName, mode });
      setActive(note);
      setNotes((prev) => [note, ...prev.filter((n) => n.id !== note.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate notes.');
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (note: GeneratedNote) => {
    const nextTitle = window.prompt('Rename note:', note.title);
    if (!nextTitle || !nextTitle.trim()) return;
    await renameNoteApi(note.id, nextTitle.trim());
    setNotes((prev) => prev.map((n) => (n.id === note.id ? { ...n, title: nextTitle.trim() } : n)));
    if (active?.id === note.id) setActive({ ...active, title: nextTitle.trim() });
  };

  const handleDelete = async (id: string) => {
    await deleteNoteApi(id);
    setNotes((prev) => prev.filter((n) => n.id !== id));
    if (active?.id === id) setActive(null);
  };

  const handleCopy = async () => {
    if (!active) return;
    await navigator.clipboard?.writeText(active.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownloadMd = () => {
    if (!active) return;
    const blob = new Blob([active.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${active.topic.replace(/[^a-z0-9]+/gi, '_')}_${active.mode}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="documents-view">
      <div className="view-header">
        <h1>AI Notes &amp; Summarization</h1>
        <p>Generate grounded study notes, formula sheets, and exam revision summaries.</p>
      </div>

      <form className="card" onSubmit={handleGenerate} style={{ display: 'grid', gap: '12px', marginBottom: '20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Topic *</span>
            <input type="text" required value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. AVL Trees" disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Subject</span>
            <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Data Structures" disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Unit</span>
            <input type="text" value={unitName} onChange={(e) => setUnitName(e.target.value)} placeholder="e.g. Unit 3" disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Note Format</span>
            <select value={mode} onChange={(e) => setMode(e.target.value as NoteMode)} disabled={busy}>
              {MODE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
        </div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary" disabled={busy || !topic.trim()}>
            {busy ? 'Generating notes...' : 'Generate Study Notes'}
          </button>
        </div>
      </form>

      {active && (
        <section className="card" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
            <div>
              <h3 style={{ margin: 0 }}>{active.title}</h3>
              {active.reused && (
                <span style={{ fontSize: '11.5px', color: 'var(--primary)' }}>Reused saved note (avoids duplicate AI call)</span>
              )}
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button type="button" className="btn btn-secondary" onClick={handleCopy}>{copied ? 'Copied!' : 'Copy'}</button>
              <button type="button" className="btn btn-secondary" onClick={handleDownloadMd}>Download .md</button>
            </div>
          </div>
          <MarkdownRenderer content={active.content} />
          {active.sources && active.sources.length > 0 && (
            <div style={{ marginTop: '12px', fontSize: '12px', color: 'var(--text-muted)' }}>
              <strong>Sources:</strong> {active.sources.map((s) => `${s.documentName} (p. ${s.pageNumber})`).join(', ')}
            </div>
          )}
        </section>
      )}

      {notes.length > 0 && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Saved Notes ({notes.length})</h3>
          <div style={{ display: 'grid', gap: '8px' }}>
            {notes.map((n) => (
              <div key={n.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 10px', border: '1px solid var(--border)', borderRadius: '8px', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <strong>{n.title}</strong>
                  <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>{n.subject || 'General'} · {n.mode}</div>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => setActive(n)}>Open</button>
                  <button type="button" className="btn btn-ghost" onClick={() => handleRename(n)}>Rename</button>
                  <button type="button" className="btn btn-ghost" onClick={() => handleDelete(n.id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
