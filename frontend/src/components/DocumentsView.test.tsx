import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DocumentsView from './DocumentsView';
import type { DocumentItem } from '../types';

const DOCS: DocumentItem[] = [
  {
    id: '1',
    originalName: 'CS301_Syllabus.pdf',
    mimeType: 'application/pdf',
    category: 'syllabus',
    fileSize: 2048,
    totalPages: 2,
    totalChunks: 4,
    createdAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: '2',
    originalName: 'DSA_Notes.pdf',
    mimeType: 'application/pdf',
    category: 'notes',
    fileSize: 4096,
    totalPages: 5,
    totalChunks: 12,
    createdAt: '2026-12-01T11:00:00.000Z',
  },
];

describe('DocumentsView', () => {
  it('renders category badges and filters library by material type', () => {
    render(<DocumentsView documents={DOCS} onUpload={vi.fn()} onDelete={vi.fn()} />);

    expect(screen.getByText('CS301_Syllabus.pdf')).toBeInTheDocument();
    expect(screen.getByText('DSA_Notes.pdf')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Syllabus' }));
    expect(screen.getByText('CS301_Syllabus.pdf')).toBeInTheDocument();
    expect(screen.queryByText('DSA_Notes.pdf')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(screen.getByText('DSA_Notes.pdf')).toBeInTheDocument();
  });

  it('renders empty state when no materials are uploaded', () => {
    render(<DocumentsView documents={[]} onUpload={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText('Your study library is empty')).toBeInTheDocument();
  });
});
