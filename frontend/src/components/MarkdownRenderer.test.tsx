import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import MarkdownRenderer from './MarkdownRenderer';
import { normalizeMathDelimiters } from '../utils/math';

describe('MarkdownRenderer math rendering', () => {
  it('normalizes \\[...\\] and \\(...\\) outside code blocks', () => {
    const input = 'Inline \\(x^2\\) and block:\n\\[\\sum_{n=0}^{N-1} x(n)\\]\n`\\(keep_in_code\\)`';
    const normalized = normalizeMathDelimiters(input);
    expect(normalized).toContain('$x^2$');
    expect(normalized).toContain('$$\n\\sum_{n=0}^{N-1} x(n)\n$$');
    expect(normalized).toContain('`\\(keep_in_code\\)`');
  });

  it('renders Fourier transform summation using KaTeX', () => {
    const { container } = render(
      <MarkdownRenderer
        content={'\\[X(k) = \\sum_{n=0}^{N-1} x(n) e^{-j 2\\pi k n / N}\\]'}
      />
    );
    expect(container.querySelector('.katex')).not.toBeNull();
    expect(container.querySelector('.katex-display')).not.toBeNull();
  });
});
