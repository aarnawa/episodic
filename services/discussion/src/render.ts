/**
 * A small, safe Markdown subset for forum posts. Everything is HTML-escaped first, so the
 * only markup in the output is what this file emits.
 *
 *   **bold**  *italic* or _italic_  `code`  > quote  ||spoiler||  bare https:// links
 *   Blank lines separate paragraphs; single newlines become line breaks.
 */

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const MAX_LINK_TEXT = 60;
// Placeholder markers for protected code spans. Private-use characters never survive escaping into output.
const MARK = '\uE000';
const MARKED = /\uE000(\d+)\uE000/g;

function inline(text: string): string {
  const codes: string[] = [];
  // Protect code spans from every other rule.
  let out = text.replace(/`([^`\n]+)`/g, (_, code: string) => {
    codes.push(`<code>${code}</code>`);
    return `${MARK}${codes.length - 1}${MARK}`;
  });
  out = out
    .replace(/\|\|(.+?)\|\|/g, '<span class="spoiler" data-spoiler="">$1</span>')
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?=\S)(.+?)(?<=\S)\*(?!\*)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_(?=\S)(.+?)(?<=\S)_(?!\w)/g, '$1<em>$2</em>')
    .replace(/https:\/\/[^\s<>()]+[^\s<>().,!?;:'"]/g, (url) => {
      // `url` is already escaped; &amp; is fine inside href.
      const label = url.length > MAX_LINK_TEXT ? `${url.slice(8, MAX_LINK_TEXT + 5)}…` : url.slice(8);
      return `<a href="${url}" rel="nofollow ugc noopener noreferrer" target="_blank">${label}</a>`;
    });
  return out.replace(MARKED, (_, i: string) => codes[Number(i)]!);
}

export function renderPost(source: string): string {
  const clean = source.replace(/\uE000/g, '').replace(/\r\n?/g, '\n').trim();
  const blocks = escapeHtml(clean).split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split('\n');
      if (lines.every((l) => l.startsWith('&gt;'))) {
        const inner = lines.map((l) => l.replace(/^&gt;\s?/, '')).join('\n');
        return `<blockquote><p>${inline(inner).replace(/\n/g, '<br>')}</p></blockquote>`;
      }
      return `<p>${inline(block).replace(/\n/g, '<br>')}</p>`;
    })
    .join('');
}

/** Plain text for feeds, notifications and events: spoilers masked, markup removed. */
export function excerpt(source: string, max = 200): string {
  const flat = source
    .replace(/\|\|[\s\S]*?\|\|/g, '▒▒▒')
    .replace(/^>\s?/gm, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}
