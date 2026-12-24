/**
 * Convert LaTeX delimiters `\[...\]` and `\(...\)` into `$$...$$` and `$...$`
 * outside fenced code blocks and inline code spans so remark-math renders them
 * with KaTeX.
 */
export function normalizeMathDelimiters(markdown: string): string {
  if (!markdown) return '';
  const segments = markdown.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return segments
    .map((segment, index) => {
      // Odd indices are code blocks or inline code spans; leave untouched
      if (index % 2 === 1) return segment;
      return segment
        .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expr: string) => `\n$$\n${expr.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_match, expr: string) => `$${expr.trim()}$`);
    })
    .join('');
}
