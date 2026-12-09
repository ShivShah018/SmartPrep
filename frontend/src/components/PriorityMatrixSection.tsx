import type { AppTab, PriorityMatrixItem } from '../types';

interface Props {
  matrix: PriorityMatrixItem[];
  onNavigateTopic?: (tab: AppTab, topic: string, subject?: string, unitName?: string) => void;
}

export default function PriorityMatrixSection({ matrix, onNavigateTopic }: Props) {
  if (matrix.length === 0) return null;

  return (
    <section className="section">
      <div className="section-head">
        <h3>🧭 Exam Priority Matrix</h3>
        <p>
          Ranked with a transparent score: past-paper frequency (50%), notes gaps (20%), syllabus
          unit position (15%) and recency (15%). Every value comes from the uploaded documents.
        </p>
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="matrix-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Topic</th>
              <th>Unit</th>
              <th>Papers</th>
              <th>Notes</th>
              <th>Score</th>
              <th>Evidence</th>
            </tr>
          </thead>
          <tbody>
            {matrix.map((row) => (
              <tr key={`${row.rank}-${row.topic}`}>
                <td>
                  <span className="matrix-rank">{row.rank}</span>
                </td>
                <td>
                  <strong>{row.topic}</strong>
                </td>
                <td>{row.unitName || '—'}</td>
                <td>
                  {row.pyqFrequency}
                  {row.totalPapers ? ` / ${row.totalPapers}` : ''}
                </td>
                <td>
                  {row.notesCovered ? (
                    <span className="priority-pill priority-low">Covered</span>
                  ) : (
                    <span className="priority-pill priority-high">Revise</span>
                  )}
                </td>
                <td className="matrix-score">
                  {Math.round(row.priorityScore * 100)}
                  {row.priorityTier && (
                    <span
                      className={`priority-pill priority-${row.priorityTier.toLowerCase()}`}
                      style={{ marginLeft: '6px' }}
                    >
                      {row.priorityTier}
                    </span>
                  )}
                </td>
                <td style={{ color: 'var(--text-muted)' }}>
                  <div>{row.evidence}</div>
                  {onNavigateTopic && (
                    <div style={{ display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                      <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px', fontSize: '11.5px' }} onClick={() => onNavigateTopic('teach', row.topic, '', row.unitName || '')}>
                        Teach Me
                      </button>
                      <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px', fontSize: '11.5px' }} onClick={() => onNavigateTopic('notes', row.topic, '', row.unitName || '')}>
                        Notes
                      </button>
                      <button type="button" className="btn btn-ghost" style={{ padding: '2px 6px', fontSize: '11.5px' }} onClick={() => onNavigateTopic('practice', row.topic, '', row.unitName || '')}>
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
  );
}
