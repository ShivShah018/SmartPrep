import { useState } from 'react';
import type { CrossDocQuadrant, CrossDocumentMatrixItem } from '../types';

interface Props {
  matrix?: CrossDocumentMatrixItem[];
}

const QUADRANT_LABELS: Record<'all' | CrossDocQuadrant, string> = {
  all: 'All Topics',
  'high-freq-insufficient-notes': 'High Freq · Notes Gap',
  'high-freq-adequate-notes': 'High Freq · Covered',
  'low-freq-adequate-notes': 'Low Freq · Covered',
  'low-freq-insufficient-notes': 'Low Freq · Notes Gap',
  'not-observed-in-pyqs': 'Not in PYQs',
};

export default function CrossDocMatrixSection({ matrix = [] }: Props) {
  const [filter, setFilter] = useState<'all' | CrossDocQuadrant>('all');

  if (matrix.length === 0) return null;

  const filtered =
    filter === 'all' ? matrix : matrix.filter((item) => item.quadrant === filter);

  return (
    <section className="section">
      <div className="section-head">
        <h3>🔗 Cross-Document Intelligence</h3>
        <p>See how your syllabus topics connect with past questions, exam years, and your study materials.</p>
      </div>

      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
        {(['all', 'high-freq-insufficient-notes', 'high-freq-adequate-notes', 'low-freq-adequate-notes', 'not-observed-in-pyqs'] as const).map((q) => (
          <button
            key={q}
            type="button"
            className={`btn ${filter === q ? 'btn-primary' : 'btn-ghost'}`}
            style={{ padding: '4px 10px', fontSize: '12px' }}
            onClick={() => setFilter(q)}
          >
            {QUADRANT_LABELS[q]}
          </button>
        ))}
      </div>

      <div className="card matrix-card">
        <div className="table-responsive">
          <table className="matrix-table">
            <thead>
              <tr>
                <th>Topic</th>
                <th>Syllabus Unit</th>
                <th>PYQ Frequency &amp; Years</th>
                <th>Notes Coverage</th>
                <th>Priority</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const statusLabel =
                  item.status === 'high-priority' ? 'High Priority' :
                  item.status === 'low-yield' ? 'Low Yield' :
                  item.status === 'covered' ? 'Covered' :
                  'Study Gap';
                return (
                  <tr key={item.topic}>
                    <td>
                      <div className="font-semibold">{item.topic}</div>
                      {item.relevantQuestions && item.relevantQuestions.length > 0 && (
                        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '4px' }}>
                          e.g. &ldquo;{item.relevantQuestions[0].question.slice(0, 95)}
                          {item.relevantQuestions[0].question.length > 95 ? '…' : ''}&rdquo;
                        </div>
                      )}
                    </td>
                    <td>{item.unitName || 'Unassigned'}</td>
                    <td>
                      <span className="pyq-badge">
                        {item.pyqFrequency} of {item.totalPapers} papers
                      </span>
                      {item.years && item.years.length > 0 && (
                        <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '3px' }}>
                          Years: {item.years.join(', ')}
                        </div>
                      )}
                    </td>
                    <td>
                      {item.notesCovered ? (
                        <span className="notes-pill covered">
                          ✓ Covered in Notes
                          {item.notesSources.length > 0 && ` (${item.notesSources[0].documentName})`}
                        </span>
                      ) : (
                        <span className="notes-pill missing">⚠️ Missing from Notes</span>
                      )}
                    </td>
                    <td>
                      <span className={`status-pill status-${item.status}`}>
                        {item.preparationPriority || statusLabel}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '16px' }}>
                    No topics match this filter.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
