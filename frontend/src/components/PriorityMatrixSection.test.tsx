import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import PriorityMatrixSection from './PriorityMatrixSection';
import type { PriorityMatrixItem } from '../types';

const matrix: PriorityMatrixItem[] = [
  {
    rank: 1,
    topic: 'Binary Search Tree',
    unitName: 'Unit 2',
    pyqFrequency: 3,
    totalPapers: 3,
    frequencyRatio: 1,
    notesCovered: false,
    priorityScore: 0.91,
    evidence: 'Appears in 3 of 3 past paper(s).',
  },
  {
    rank: 2,
    topic: 'Stacks',
    unitName: 'Unit 1',
    pyqFrequency: 2,
    totalPapers: 3,
    frequencyRatio: 0.67,
    notesCovered: true,
    priorityScore: 0.62,
    evidence: 'Appears in 2 of 3 past paper(s).',
  },
];

describe('PriorityMatrixSection', () => {
  it('renders ranked, evidence-based priority rows', () => {
    render(<PriorityMatrixSection matrix={matrix} />);

    expect(screen.getByText(/Exam Priority Matrix/)).toBeInTheDocument();
    expect(screen.getByText('Binary Search Tree')).toBeInTheDocument();
    expect(screen.getByText('Appears in 3 of 3 past paper(s).')).toBeInTheDocument();
    expect(screen.getByText('3 / 3')).toBeInTheDocument();
    expect(screen.getByText('91')).toBeInTheDocument();
    expect(screen.getByText('Revise')).toBeInTheDocument();
    expect(screen.getByText('Covered')).toBeInTheDocument();
  });

  it('renders nothing when no priority data is available', () => {
    const { container } = render(<PriorityMatrixSection matrix={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
