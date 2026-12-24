const DISPLAY_ENV_NAMES = [
  'aligned',
  'gathered',
  'cases',
  'dcases',
  'bmatrix',
  'pmatrix',
  'vmatrix',
  'Bmatrix',
  'Vmatrix',
  'matrix',
  'split',
  'array',
];

const BARE_ENV_REGEX = new RegExp(
  `(\\\\begin\\{(${DISPLAY_ENV_NAMES.join('|')})\\}[\\s\\S]*?\\\\end\\{\\2\\})`,
  'g'
);

/**
 * Wrap bare `\begin{env}...\end{env}` blocks in `$$...$$` if they are not already
 * inside `$...$`, `$$...$$`, `\[...\]`, or `\(...\)`.
 */
function wrapBareMathEnvironments(text: string): string {
  // Split by existing math blocks so we never double-wrap
  const parts = text.split(/(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+\$)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part.replace(BARE_ENV_REGEX, (match) => `\n\n$$\n${match.trim()}\n$$\n\n`);
    })
    .join('');
}

/**
 * Ensure every `$$...$$` block with newlines or environments has both opening
 * and closing `$$` on their own lines so remark-math parses it as `mathFlow`
 * instead of swallowing subsequent Markdown headings/lists.
 */
function isolateBlockMathDelimiters(text: string): string {
  // Match paired $$...$$ blocks
  return text.replace(/\$\$([\s\S]*?)\$\$/g, (full, inner: string) => {
    const trimmed = inner.trim();
    const isMultilineOrEnv =
      inner.includes('\n') ||
      /\\begin\{/.test(trimmed) ||
      trimmed.includes('\\\\');

    if (!isMultilineOrEnv) {
      return full;
    }

    return `\n\n$$\n${trimmed}\n$$\n\n`;
  });
}

/**
 * During SSE streaming, an unclosed `$$` or `\[` at the tail of the message
 * would otherwise cause remark-math to consume the rest of the document and
 * render raw red KaTeX errors. Convert a trailing unclosed math block into a
 * neutral code-style block until its closing delimiter arrives.
 */
function guardIncompleteTrailingMath(text: string): string {
  // Count non-escaped $$ occurrences outside code
  const matches = [...text.matchAll(/(?<!\\)\$\$/g)];
  if (matches.length % 2 === 1) {
    const lastIdx = matches[matches.length - 1].index ?? -1;
    if (lastIdx !== -1) {
      const before = text.slice(0, lastIdx);
      const pending = text.slice(lastIdx + 2).trimStart();
      return `${before}\n\`\`\`latex\n${pending}\n\`\`\`\n`;
    }
  }

  // Check for trailing unclosed \[
  const lastOpenBracket = text.lastIndexOf('\\[');
  if (lastOpenBracket !== -1) {
    const lastCloseBracket = text.lastIndexOf('\\]');
    if (lastCloseBracket < lastOpenBracket) {
      const before = text.slice(0, lastOpenBracket);
      const pending = text.slice(lastOpenBracket + 2).trimStart();
      return `${before}\n\`\`\`latex\n${pending}\n\`\`\`\n`;
    }
  }

  return text;
}

/**
 * Normalize LaTeX delimiters (`\[...\]`, `\(...\)`), bare math environments,
 * block `$$` placement, and incomplete streaming math blocks outside fenced
 * code blocks and inline code spans so remark-math + rehype-katex render
 * complex derivations and matrices reliably.
 */
export function normalizeMathDelimiters(markdown: string): string {
  if (!markdown) return '';
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  const processed = segments
    .map((segment, index) => {
      // Odd indices are code blocks or inline code spans; leave untouched
      if (index % 2 === 1) return segment;

      let out = segment
        .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expr: string) => `\n\n$$\n${expr.trim()}\n$$\n\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_match, expr: string) => `$${expr.trim()}$`);

      out = wrapBareMathEnvironments(out);
      out = isolateBlockMathDelimiters(out);
      return out;
    })
    .join('');

  // Guard trailing incomplete math only across non-code tail
  const tailSegments = processed.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  const lastIdx = tailSegments.length - 1;
  if (lastIdx >= 0 && lastIdx % 2 === 0) {
    tailSegments[lastIdx] = guardIncompleteTrailingMath(tailSegments[lastIdx]);
  }

  return tailSegments.join('').replace(/\n{3,}/g, '\n\n');
}
