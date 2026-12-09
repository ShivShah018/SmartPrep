import { useState, useEffect } from 'react';
import { fetchAnalyticsApi } from '../api/client';
import type { AppTab, StudentAnalytics } from '../types';

interface Props {
  onNavigateTopic?: (tab: AppTab, topic: string, subject?: string, unitName?: string) => void;
  refreshSignal?: number;
}

export default function AnalyticsView({ onNavigateTopic, refreshSignal = 0 }: Props) {
  const [data, setData] = useState<StudentAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetchAnalyticsApi()
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load analytics.'))
      .finally(() => setLoading(false));
  }, [refreshSignal]);

  if (loading) return <div className="card">Loading performance analytics...</div>;
  if (error) return <div className="error-banner" role="alert">{error}</div>;
  if (!data) return null;

  const s = data.summary;

  return (
    <div className="documents-view">
      <div className="view-header">
        <h1>Performance Analytics &amp; Weak-Topic Intelligence</h1>
        <p>Metrics calculated directly from your persisted quizzes, mock exams, flashcards, and study plans.</p>
      </div>

      <section className="summary-stats" style={{ marginBottom: '20px' }}>
        <div className="stat-card card">
          <div className="stat-value">{s.totalQuizzesAttempted} / {s.totalMocksAttempted}</div>
          <div className="stat-label">Quizzes / Mocks</div>
        </div>
        <div className="stat-card card">
          <div className="stat-value">{s.overallObjectiveAccuracy}%</div>
          <div className="stat-label">Objective Accuracy ({s.objectiveDenominator})</div>
        </div>
        <div className="stat-card card">
          <div className="stat-value">{s.completedStudyTasks}/{s.completedStudyTasks + s.remainingStudyTasks}</div>
          <div className="stat-label">Study Tasks Done</div>
        </div>
        <div className="stat-card card">
          <div className="stat-value">{s.flashcardsDue}/{s.flashcardsTotal}</div>
          <div className="stat-label">Flashcards Due</div>
        </div>
        <div className="stat-card card">
          <div className="stat-value">{s.syllabusPreparationProgress}%</div>
          <div className="stat-label">Syllabus Progress</div>
        </div>
      </section>

      {data.weakTopics.length > 0 && (
        <section className="card" style={{ marginBottom: '20px' }}>
          <h3 style={{ marginTop: 0 }}>Weak Topics &amp; Recommended Actions</h3>
          <div style={{ display: 'grid', gap: '10px' }}>
            {data.weakTopics.map((wt) => (
              <div key={wt.topic} style={{ padding: '12px', border: '1px solid var(--border)', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                <div style={{ flex: 1, minWidth: '220px' }}>
                  <strong>{wt.topic}</strong>
                  {wt.insufficientEvidence && (
                    <span className="uncertain-badge" style={{ marginLeft: '8px' }}>Preliminary (&lt;2 attempts)</span>
                  )}
                  <div style={{ fontSize: '12.5px', color: 'var(--text-muted)', marginTop: '4px' }}>{wt.reason}</div>
                </div>
                {onNavigateTopic && (
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-secondary" onClick={() => onNavigateTopic('teach', wt.topic)}>Teach Me</button>
                    <button type="button" className="btn btn-secondary" onClick={() => onNavigateTopic('notes', wt.topic)}>Notes</button>
                    <button type="button" className="btn btn-primary" onClick={() => onNavigateTopic('practice', wt.topic)}>Practice Quiz</button>
                    <button type="button" className="btn btn-ghost" onClick={() => onNavigateTopic('flashcards', wt.topic)}>Flashcards</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {data.topicAccuracy.length > 0 && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Topic-Wise Accuracy</h3>
          <table className="matrix-table">
            <thead>
              <tr>
                <th>Topic</th>
                <th>Correct / Total</th>
                <th>Accuracy</th>
              </tr>
            </thead>
            <tbody>
              {data.topicAccuracy.map((t) => (
                <tr key={t.topic}>
                  <td><strong>{t.topic}</strong></td>
                  <td>{t.correct}/{t.total}</td>
                  <td>{t.accuracy}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}
