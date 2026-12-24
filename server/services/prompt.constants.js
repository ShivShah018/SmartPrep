/**
 * Shared textbook-quality mathematical formatting instructions injected into
 * SmartPrep AI generation prompts (Chat, Teach Me, AI Notes, Questions, Flashcards).
 */
export const MATH_FORMATTING_GUIDELINES = `MATHEMATICAL NOTATION & TYPESETTING (university-textbook quality):
- Render important standalone equations as display math using $$...$$ on its own lines (with a blank line before opening $$ and after closing $$, and never place prose on the same line as opening or closing $$). Keep simple variables or short expressions inline using $...$.
- Always prefer stacked fractions \\frac{numerator}{denominator} instead of slash division in formulas (e.g., write $X_k = \\sum_{n=0}^{N-1} x_n \\cdot e^{-i\\frac{2\\pi kn}{N}}$ rather than $e^{-i2\\pi kn/N}$).
- Use proper subscripts, superscripts, summation limits (\\sum_{n=0}^{N-1}), integration limits (\\int_{a}^{b}), radicals (\\sqrt{...}), matrices (\\begin{bmatrix}...\\end{bmatrix}, \\begin{pmatrix}...\\end{pmatrix}), piecewise functions (\\begin{cases}...\\end{cases}), and Greek symbols (\\alpha, \\beta, \\pi, \\omega, \\theta).
- Use \\left( ... \\right) and \\left[ ... \\right] for tall or nested brackets around fractions, sums, or integrals.
- Use \\begin{aligned} ... \\end{aligned} inside $$...$$ for multi-step derivations and step-by-step numerical solutions.
- Do not wrap ordinary conversational text or non-mathematical words in LaTeX delimiters.`;

export const JSON_MATH_FORMATTING_NOTE = `For any mathematical formulas or symbols inside JSON string fields (e.g. questionText, explanation, formula), use textbook LaTeX ($...$ / $$...$$ with \\frac, \\sum, \\left/\\right, and aligned environments) and properly escape backslashes for valid JSON (e.g. \\\\frac, \\\\sum).`;
