import { describe, expect, it } from 'vitest';
import { classifyQueryClient } from './router';

describe('client query router', () => {
  it('keeps greetings and thanks in general mode', () => {
    expect(classifyQueryClient('hi', 'rag')).toBe('general');
    expect(classifyQueryClient('how r u', 'rag')).toBe('general');
    expect(classifyQueryClient('how are you?', 'rag')).toBe('general');
    expect(classifyQueryClient('thanks!', 'rag')).toBe('general');
    expect(classifyQueryClient('what can you do?', 'rag')).toBe('general');
  });

  it('routes content questions through retrieval when RAG is selected', () => {
    expect(classifyQueryClient('explain binary search', 'rag')).toBe('rag');
    expect(classifyQueryClient('what is the time complexity of BFS?', 'rag')).toBe('rag');
  });

  it('honours explicit general mode for content questions', () => {
    expect(classifyQueryClient('explain binary search', 'general')).toBe('general');
  });

  it('treats empty input as general', () => {
    expect(classifyQueryClient('   ', 'rag')).toBe('general');
  });
});
