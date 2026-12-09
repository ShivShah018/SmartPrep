import type { AnalysisSummary, DocumentError, MappingQuality, PaperStatus } from '../types';

interface Props {
  summary: AnalysisSummary;
  papers: PaperStatus[];
  mappingQuality?: MappingQuality;
  documentErrors?: DocumentError[];
}

export default function SummaryStats({ summary, papers, mappingQuality, documentErrors }: Props) {
  const stats = [
    { label: 'Papers analyzed', value: `${summary.papersAnalyzed}/${summary.papersUploaded}` },
    { label: 'Questions detected', value: summary.questionsDetected },
    { label: 'Major topics', value: summary.topicsDetected },
    { label: 'Repeated patterns', value: summary.repeatedPatternsDetected },
  ];

  const failed = papers.filter((p) => p.status === 'failed');
  const unread = documentErrors || [];

  return (
    <section className="summary-stats">
      {stats.map((s) => (
        <div key={s.label} className="stat-card card">
          <div className="stat-value">{s.value}</div>
          <div className="stat-label">{s.label}</div>
        </div>
      ))}

      {mappingQuality && (
        <div className="mapping-quality card" style={{ gridColumn: '1 / -1' }}>
          <span>
            Mapping method: <strong>{mappingQuality.method}</strong>
          </span>
          <span>
            Confident: <strong>{mappingQuality.confidentMappings}</strong>
          </span>
          <span>
            Uncertain: <strong>{mappingQuality.uncertainMappings}</strong>
          </span>
          <span>
            Unmapped: <strong>{mappingQuality.unmappedQuestions}</strong>
          </span>
          <span>
            Total questions: <strong>{mappingQuality.totalQuestions}</strong>
          </span>
        </div>
      )}

      {failed.length > 0 && (
        <div className="failed-note card">
          <strong>{failed.length} paper{failed.length > 1 ? 's' : ''} could not be read:</strong>
          <ul>
            {failed.map((p) => (
              <li key={p.id}>
                {p.name} — {p.error}
              </li>
            ))}
          </ul>
        </div>
      )}

      {unread.length > 0 && (
        <div className="failed-note card">
          <strong>{unread.length} supporting document{unread.length > 1 ? 's' : ''} could not be read:</strong>
          <ul className="document-errors">
            {unread.map((item) => (
              <li key={`${item.category}-${item.name}`}>
                {item.name} ({item.category}) — {item.error}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
