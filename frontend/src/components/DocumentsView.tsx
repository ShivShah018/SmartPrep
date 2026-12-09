import React, { useState } from 'react';
import type { DocumentCategory, DocumentItem } from '../types';

const CATEGORY_LABELS: Record<DocumentCategory, string> = {
  syllabus: 'Syllabus',
  notes: 'Notes & Textbooks',
  pyq: 'Past Papers (PYQ)',
  other: 'Other',
};

interface DocumentsViewProps {
  documents: DocumentItem[];
  onUpload: (files: File[], category: DocumentCategory) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export default function DocumentsView({ documents, onUpload, onDelete }: DocumentsViewProps) {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [category, setCategory] = useState<DocumentCategory>('notes');
  const [filterCategory, setFilterCategory] = useState<'all' | DocumentCategory>('all');
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setSelectedFiles(Array.from(e.target.files));
      setUploadError(null);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFiles.length === 0) return;

    setIsUploading(true);
    setUploadError(null);
    try {
      await onUpload(selectedFiles, category);
      setSelectedFiles([]);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Document processing failed.');
    } finally {
      setIsUploading(false);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="documents-view">
      <div className="view-header">
        <h1>Study Materials</h1>
        <p>Upload your syllabus, past papers, notes, or textbooks to build your personal study workspace.</p>
      </div>

      <div className="upload-card card">
        <h3>Add Study Material</h3>
        <p className="upload-subtitle">Supports PDF, DOCX, TXT, and Markdown files up to 25MB.</p>

        <form onSubmit={handleUploadSubmit} className="upload-form">
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <label htmlFor="doc-category" style={{ fontSize: '13px', fontWeight: 600 }}>
              Material Type:
            </label>
            <select
              id="doc-category"
              value={category}
              disabled={isUploading}
              onChange={(e) => setCategory(e.target.value as DocumentCategory)}
              style={{
                padding: '6px 10px',
                borderRadius: '8px',
                border: '1px solid var(--border)',
                background: 'var(--surface)',
                color: 'var(--text)',
                fontSize: '13px',
              }}
            >
              <option value="syllabus">Syllabus</option>
              <option value="notes">Notes &amp; Textbooks</option>
              <option value="pyq">Past Papers (PYQ)</option>
              <option value="other">Other</option>
            </select>
          </div>

          <div className="file-input-wrapper">
            <input
              type="file"
              id="doc-files"
              multiple
              accept=".pdf,.docx,.txt,.md"
              onChange={handleFileChange}
              disabled={isUploading}
            />
            <label htmlFor="doc-files" className="file-drop-label">
              <span className="drop-icon">📁</span>
              <span className="drop-text">
                {selectedFiles.length > 0
                  ? `${selectedFiles.length} file(s) selected`
                  : 'Drag & drop files here or click to browse'}
              </span>
            </label>
          </div>

          {selectedFiles.length > 0 && (
            <div className="file-preview-list">
              {selectedFiles.map((f, i) => (
                <div key={i} className="file-preview-chip">
                  <span>📄 {f.name}</span>
                  <span className="chip-size">({formatFileSize(f.size)})</span>
                </div>
              ))}
            </div>
          )}

          {uploadError && <div className="error-banner">{uploadError}</div>}

          <button
            type="submit"
            className="submit-btn btn btn-primary"
            disabled={selectedFiles.length === 0 || isUploading}
          >
            {isUploading ? 'Preparing your study materials...' : 'Add Materials'}
          </button>
        </form>
      </div>

      <div className="indexed-docs-section">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
          <h3 style={{ margin: 0 }}>Your Study Library ({documents.length})</h3>
          {documents.length > 0 && (
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {(['all', 'syllabus', 'notes', 'pyq', 'other'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`btn ${filterCategory === cat ? 'btn-primary' : 'btn-ghost'}`}
                  style={{ padding: '4px 10px', fontSize: '12px' }}
                  onClick={() => setFilterCategory(cat)}
                >
                  {cat === 'all' ? 'All' : CATEGORY_LABELS[cat]}
                </button>
              ))}
            </div>
          )}
        </div>

        {documents.length === 0 ? (
          <div className="empty-docs-card card" style={{ textAlign: 'center', padding: '36px 20px' }}>
            <div className="empty-icon" style={{ fontSize: '36px', marginBottom: '8px' }}>📚</div>
            <h4 style={{ margin: '0 0 4px 0' }}>Your study library is empty</h4>
            <p style={{ color: 'var(--text-muted)', fontSize: '13.5px', margin: 0 }}>
              Upload your syllabus, past papers or notes above to build your study workspace.
            </p>
          </div>
        ) : (
          <div className="docs-grid">
            {documents
              .filter((doc) => filterCategory === 'all' || (doc.category || 'other') === filterCategory)
              .map((doc) => {
                const docCat = doc.category || 'other';
                return (
                  <div key={doc.id} className="doc-card card">
                    <div className="doc-icon">📄</div>
                    <div className="doc-info">
                      <h4 className="doc-name" title={doc.originalName}>
                        {doc.originalName}
                      </h4>
                      <div className="doc-meta">
                        <span className="paper-chip" style={{ marginRight: '4px' }}>
                          {CATEGORY_LABELS[docCat]}
                        </span>
                        <span>{doc.totalPages} Page(s)</span> • <span style={{ color: 'var(--primary)', fontWeight: 600 }}>✓ Ready to use</span> • <span>{formatFileSize(doc.fileSize)}</span>
                      </div>
                    </div>
                    <button
                      className="doc-delete-btn"
                      onClick={() => onDelete(doc.id)}
                      title="Remove material"
                    >
                      🗑️
                    </button>
                  </div>
                );
              })}
          </div>
        )}
      </div>
    </div>
  );
}
