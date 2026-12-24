import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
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

  it('renders Two-point DFT aligned derivation without KaTeX errors', () => {
    const md = `
$$
\\begin{aligned}
X_0 &= \\sum_{n=0}^{1}x_n e^{-i\\frac{2\\pi(0)n}{2}} \\\\
    &= x_0e^0+x_1e^0 \\\\
    &= x_0+x_1
\\end{aligned}
$$

### Next Section
Normal paragraph after derivation.
`;
    const { container } = render(<MarkdownRenderer content={md} />);
    expect(container.querySelector('.katex-error')).toBeNull();
    expect(container.querySelector('.katex-display')).not.toBeNull();
    expect(screen.getByText('Next Section')).toBeInTheDocument();
    expect(screen.getByText('Normal paragraph after derivation.')).toBeInTheDocument();
    expect(container.querySelector('.katex-html')?.textContent || '').not.toContain('\\end{aligned}');
    expect(container.querySelector('.katex-html')?.textContent || '').not.toContain('$$');
  });

  it('renders Four-point DFT 4x4 bmatrix equation without KaTeX errors', () => {
    const md = `
$$
\\begin{bmatrix}
X_0\\\\
X_1\\\\
X_2\\\\
X_3
\\end{bmatrix}
=
\\begin{bmatrix}
1&1&1&1\\\\
1&-i&-1&i\\\\
1&-1&1&-1\\\\
1&i&-1&-i
\\end{bmatrix}
\\begin{bmatrix}
x_0\\\\
x_1\\\\
x_2\\\\
x_3
\\end{bmatrix}
$$

- Bullet point after matrix
`;
    const { container } = render(<MarkdownRenderer content={md} />);
    expect(container.querySelector('.katex-error')).toBeNull();
    expect(container.querySelector('.katex-display')).not.toBeNull();
    expect(screen.getByText('Bullet point after matrix')).toBeInTheDocument();
    expect(container.querySelector('.katex-html')?.textContent || '').not.toContain('\\end{bmatrix}');
  });

  it('renders piecewise cases, gathered, pmatrix, vmatrix, nested fractions, and Laplace/ODEs', () => {
    const md = `
$$
f(x)=
\\begin{cases}
x^2, & x\\geq 0\\\\
-x, & x<0
\\end{cases}
$$

$$
\\begin{gathered}
\\mathcal{L}\\{y''(t)\\} = s^2 Y(s) - s y(0) - y'(0) \\\\
\\frac{1}{1 + \\frac{1}{s + a}} = \\frac{s + a}{s + a + 1}
\\end{gathered}
$$

$$
\\det\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} = \\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}
$$
`;
    const { container } = render(<MarkdownRenderer content={md} />);
    expect(container.querySelector('.katex-error')).toBeNull();
    expect(container.querySelectorAll('.katex-display').length).toBe(3);
  });

  it('isolates $$ when prose appears on the same line or inside numbered lists', () => {
    const md = `
1. Step one: $$
\\begin{aligned}
a &= b \\\\
c &= d
\\end{aligned}
$$ where $a, b$ are real.
2. Step two

### Summary Heading
Final text.
`;
    const { container } = render(<MarkdownRenderer content={md} />);
    expect(container.querySelector('.katex-error')).toBeNull();
    expect(container.querySelector('.katex-display')).not.toBeNull();
    expect(screen.getByText('Summary Heading')).toBeInTheDocument();
    expect(screen.getByText('Final text.')).toBeInTheDocument();
    expect(container.textContent).not.toContain('$$');
  });

  it('wraps bare aligned/bmatrix environments and handles incomplete SSE streaming chunks gracefully', () => {
    const bare = `\\begin{aligned}\nx &= 1 \\\\\ny &= 2\n\\end{aligned}`;
    const { container: bareContainer } = render(<MarkdownRenderer content={bare} />);
    expect(bareContainer.querySelector('.katex-error')).toBeNull();
    expect(bareContainer.querySelector('.katex-display')).not.toBeNull();

    const streamingPartial = `### Heading Before\n$$\n\\begin{aligned}\nX_0 &= x_0 + x_1 \\\\`;
    const { container: streamContainer, rerender } = render(
      <MarkdownRenderer content={streamingPartial} />
    );
    expect(streamContainer.querySelector('.katex-error')).toBeNull();
    expect(screen.getByText('Heading Before')).toBeInTheDocument();

    const streamingComplete = `${streamingPartial}\n\\end{aligned}\n$$\n\n### Heading After`;
    rerender(<MarkdownRenderer content={streamingComplete} />);
    expect(streamContainer.querySelector('.katex-error')).toBeNull();
    expect(streamContainer.querySelector('.katex-display')).not.toBeNull();
    expect(screen.getByText('Heading After')).toBeInTheDocument();
  });
});
