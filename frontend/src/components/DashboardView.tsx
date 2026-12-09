import type { AnalysisResult, AppTab } from '../types';
import SummaryStats from './SummaryStats';
import SyllabusSection from './SyllabusSection';
import PriorityMatrixSection from './PriorityMatrixSection';
import CrossDocMatrixSection from './CrossDocMatrixSection';
import TopicsSection from './TopicsSection';
import PatternsSection from './PatternsSection';
import YearTrendsSection from './YearTrendsSection';
import PrepOrderSection from './PrepOrderSection';
import CoverageSection from './CoverageSection';

interface Props {
  result: AnalysisResult;
  onReset: () => void;
  onNavigateTopic?: (tab: AppTab, topic: string, subject?: string, unitName?: string) => void;
}

export default function DashboardView({ result, onReset, onNavigateTopic }: Props) {
  return (
    <main className="dashboard">
      <div className="dashboard-toolbar">
        <div>
          <h2>Course Analysis</h2>
          {(result.subjectName || result.courseName) && (
            <p style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 13 }}>
              {[result.subjectName, result.courseName].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        <button type="button" className="btn btn-ghost" onClick={onReset}>
          Re-analyze course
        </button>
      </div>

      <SummaryStats
        summary={result.summary}
        papers={result.papers}
        mappingQuality={result.mappingQuality}
        documentErrors={result.documentErrors}
      />
      <PriorityMatrixSection matrix={result.priorityMatrix || []} onNavigateTopic={onNavigateTopic} />
      <SyllabusSection units={result.syllabusUnits} prerequisites={result.prerequisites} />
      <CrossDocMatrixSection matrix={result.crossDocumentMatrix} />
      <TopicsSection topics={result.topics} />
      <PatternsSection patterns={result.questionPatterns} />
      <YearTrendsSection
        trends={result.yearTrends}
        questionTypes={result.questionTypes}
        unitDistribution={result.unitDistribution}
      />
      <PrepOrderSection order={result.preparationOrder} />
      <CoverageSection papers={result.papers} />
    </main>
  );
}
