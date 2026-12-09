import { useState, useEffect, type FormEvent } from 'react';
import {
  createStudyPlanApi,
  fetchStudyPlansApi,
  toggleStudyTaskApi,
  reschedulePlanApi,
} from '../api/client';
import type { AppTab, StudyPlan } from '../types';

interface Props {
  onNavigateTopic?: (tab: AppTab, topic: string, subject?: string, unitName?: string) => void;
  onTaskUpdated?: () => void;
}

export default function PlannerView({ onNavigateTopic, onTaskUpdated }: Props) {
  const [plans, setPlans] = useState<StudyPlan[]>([]);
  const [active, setActive] = useState<StudyPlan | null>(null);
  const [subject, setSubject] = useState('');
  const [examDate, setExamDate] = useState(() => {
    const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [dailyHours, setDailyHours] = useState(3);
  const [sessionMinutes, setSessionMinutes] = useState(45);
  const [customTopics, setCustomTopics] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchStudyPlansApi()
      .then((list) => {
        setPlans(list);
        if (list.length > 0) setActive(list[0]);
      })
      .catch(() => {});
  }, []);

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const topics = customTopics
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const plan = await createStudyPlanApi({
        subject,
        examDate,
        dailyHours,
        sessionMinutes,
        topics,
      });
      setActive(plan);
      setPlans((prev) => [plan, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not build study plan.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTask = async (taskId: string, completed: boolean) => {
    if (!active) return;
    const updated = await toggleStudyTaskApi(active.id, taskId, completed);
    setActive(updated);
    setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    onTaskUpdated?.();
  };

  const handleReschedule = async () => {
    if (!active || busy) return;
    setBusy(true);
    try {
      const nextPlan = await reschedulePlanApi(active.id, dailyHours);
      setActive(nextPlan);
      setPlans((prev) => [nextPlan, ...prev.filter((p) => p.id !== nextPlan.id)]);
    } finally {
      setBusy(false);
    }
  };

  const completedCount = active ? active.tasks.filter((t) => t.completed).length : 0;

  return (
    <div className="documents-view">
      <div className="view-header">
        <h1>Personalized Study Planner</h1>
        <p>Deterministic deadline-aware scheduling using Exam Priority scores, prerequisites, and weak topics.</p>
      </div>

      <form className="card" onSubmit={handleGenerate} style={{ display: 'grid', gap: '12px', marginBottom: '20px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Exam Date *</span>
            <input type="date" required value={examDate} onChange={(e) => setExamDate(e.target.value)} disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Daily Study Hours</span>
            <input type="number" min={0.5} max={14} step={0.5} value={dailyHours} onChange={(e) => setDailyHours(Number(e.target.value))} disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Session (min)</span>
            <input type="number" min={20} max={120} step={5} value={sessionMinutes} onChange={(e) => setSessionMinutes(Number(e.target.value))} disabled={busy} />
          </label>
          <label>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Subject</span>
            <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Auto from latest analysis" disabled={busy} />
          </label>
        </div>
        <label>
          <span style={{ fontSize: '12px', fontWeight: 600 }}>Topics (optional comma-separated; leave blank to use Exam Priority Matrix)</span>
          <input type="text" value={customTopics} onChange={(e) => setCustomTopics(e.target.value)} placeholder="e.g. Stacks, Binary Search Tree, Dijkstra" disabled={busy} />
        </label>
        {error && <div className="error-banner" role="alert">{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? 'Scheduling...' : 'Generate Study Plan'}
          </button>
        </div>
      </form>

      {active && (
        <section className="card" style={{ marginBottom: '20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
            <div>
              <h3 style={{ margin: 0 }}>{active.subject} — Exam {active.examDate}</h3>
              <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                Progress: {completedCount}/{active.tasks.length} tasks completed · {active.dailyHours} hrs/day
              </span>
            </div>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={handleReschedule}>
              Reschedule Remaining
            </button>
          </div>

          {active.unscheduledTopics && active.unscheduledTopics.length > 0 && (
            <div className="no-docs-warning" style={{ marginBottom: '12px' }}>
              ⚠️ {active.unscheduledTopics.length} topic(s) could not fit before {active.examDate}:{' '}
              {active.unscheduledTopics.map((u) => u.topic).join(', ')}
            </div>
          )}

          <div className="table-responsive">
            <table className="matrix-table">
              <thead>
                <tr>
                  <th>Done</th>
                  <th>Date</th>
                  <th>Topic</th>
                  <th>Task</th>
                  <th>Duration</th>
                  <th>Priority</th>
                  <th>Quick Launch</th>
                </tr>
              </thead>
              <tbody>
                {active.tasks.map((task) => (
                  <tr key={task.id} style={{ opacity: task.completed ? 0.65 : 1 }}>
                    <td>
                      <input
                        type="checkbox"
                        checked={task.completed}
                        onChange={(e) => handleToggleTask(task.id, e.target.checked)}
                        aria-label={`Mark ${task.topic} complete`}
                      />
                    </td>
                    <td>{task.date}</td>
                    <td><strong>{task.topic}</strong></td>
                    <td>{task.taskType.replace(/_/g, ' ')}</td>
                    <td>{task.durationMinutes} min</td>
                    <td><span className={`priority-pill priority-${task.priority.toLowerCase()}`}>{task.priority}</span></td>
                    <td>
                      {onNavigateTopic && (
                        <div style={{ display: 'flex', gap: '4px' }}>
                          <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px', fontSize: '11.5px' }} onClick={() => onNavigateTopic('teach', task.topic, active.subject, task.unitName)}>
                            Teach
                          </button>
                          <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px', fontSize: '11.5px' }} onClick={() => onNavigateTopic('practice', task.topic, active.subject, task.unitName)}>
                            Quiz
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {plans.length > 1 && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Saved Plans ({plans.length})</h3>
          <div style={{ display: 'grid', gap: '6px' }}>
            {plans.map((p) => (
              <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 10px', border: '1px solid var(--border)', borderRadius: '6px' }}>
                <span>{p.subject} (Exam: {p.examDate})</span>
                <button type="button" className="btn btn-secondary" onClick={() => setActive(p)}>Open</button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
