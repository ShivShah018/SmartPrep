import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import UploadView from './UploadView';
import type { AnalysisHistoryItem } from '../types';

const HISTORY: AnalysisHistoryItem[] = [
  {
    id: 'analysis-1',
    createdAt: '2026-12-01T10:00:00.000Z',
    subjectName: 'Data Structures',
    courseName: 'CS301',
    summary: {
      papersUploaded: 3,
      papersAnalyzed: 3,
      papersFailed: 0,
      questionsDetected: 24,
      topicsDetected: 11,
      repeatedPatternsDetected: 5,
    },
  },
];

describe('UploadView', () => {
  it('renders saved analysis history and invokes onSelectHistory', () => {
    const onSelectHistory = vi.fn();
    render(
      <UploadView
        phase="idle"
        error={null}
        onAnalyze={vi.fn()}
        onReset={vi.fn()}
        history={HISTORY}
        onSelectHistory={onSelectHistory}
      />
    );

    expect(screen.getByText('Previous Course Analyses')).toBeInTheDocument();
    expect(screen.getByText('Data Structures · CS301')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View Report' }));
    expect(onSelectHistory).toHaveBeenCalledWith('analysis-1');
  });

  it('shows error banner and try-again action when phase is error', () => {
    const onReset = vi.fn();
    render(
      <UploadView
        phase="error"
        error="No readable text found."
        onAnalyze={vi.fn()}
        onReset={onReset}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('No readable text found.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });
});
