import type { SearchResult } from './api.js';

const MAX_SUMMARY_CHARS = 400;
const CONTENT_PREVIEW_CHARS = 1200;

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function truncate(text: string, maxChars: number): string {
  const chars = Array.from(text);
  if (chars.length <= maxChars) return text;
  return `${chars.slice(0, maxChars - 3).join('')}...`;
}

export function renderSearchResults(
  query: string,
  results: SearchResult[],
  needContent: boolean,
  minScore?: number,
): string {
  if (results.length === 0) {
    return minScore === undefined
      ? `No results found for "${query}".`
      : `No results scored at or above ${minScore} for "${query}".`;
  }

  const lines: string[] = [];
  results.forEach((result, index) => {
    const score = result.rerankScore === null ? '' : ` [${result.rerankScore.toFixed(2)}]`;
    lines.push(`${index + 1}.${score} ${result.title === '' ? '(untitled)' : result.title}`);
    lines.push(`   ${result.url === '' ? '(no url)' : result.url}`);

    const meta: string[] = [];
    if (result.date !== null) meta.push(result.date);
    if (result.authority !== null) meta.push(`authority ${result.authority}`);
    if (result.siteName !== '') meta.push(result.siteName);
    if (meta.length > 0) lines.push(`   ${meta.join(' · ')}`);

    const source =
      needContent && result.content !== ''
        ? result.content.slice(0, CONTENT_PREVIEW_CHARS)
        : result.snippet;
    const summary = truncate(oneLine(source), MAX_SUMMARY_CHARS);
    if (summary !== '') lines.push(`   ${summary}`);
  });

  return lines.join('\n');
}

export function renderFetchResult(
  title: string,
  content: string,
  originalLength: number,
  truncated: boolean,
): string {
  const heading = title.trim() === '' ? 'Untitled page' : title.trim();
  let text = `# ${heading}\n\n${content}`;
  if (truncated) {
    text += `\n\n[truncated: showing ${content.length} of ${originalLength} characters]`;
  }
  return text;
}
