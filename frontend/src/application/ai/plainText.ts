/**
 * AI replies are shown as plain text. Models often answer in Markdown
 * anyway; this keeps the words and the line structure (paragraphs, "- "
 * and numbered lists) and drops the marks that would show as stray
 * symbols: **bold**, __bold__, headings, quote marks, `code` ticks.
 */
export function plainText(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, '')
        .replace(/^\s*>\s?/, '')
        .replace(/^(\s*)[*+]\s+/, '$1- ')
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/__(.+?)__/g, '$1')
        .replace(/`([^`\n]+)`/g, '$1'),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Added to the instructions of AI features whose answer is shown as plain text. */
export const PLAIN_TEXT_RULE =
  'Write plain text only, no Markdown: no asterisks, headings or quote marks; short paragraphs, and lists as lines starting with "- ". Answer in the language of the question.';
