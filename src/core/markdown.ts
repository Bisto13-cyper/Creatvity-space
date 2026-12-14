/**
 * Minimal, safe Markdown renderer for note objects.
 *
 * Security model: the source is HTML-escaped FIRST, then a small set of
 * Markdown constructs is transformed into a fixed set of tags we generate.
 * Raw HTML in the source (e.g. `<script>`, `<img onerror=…>`) is therefore
 * always rendered as inert text — there is no path for user markup to reach
 * the DOM. Links only become anchors for http/https/mailto URLs.
 *
 * Supported: #–###### headings, **bold**, *italic*, `code`, ``` code blocks,
 * - / * / + bullet lists, 1. numbered lists, - [ ] / - [x] task lists,
 * > blockquotes, [links](url), --- horizontal rules, ~~strikethrough~~.
 * Deliberately not supported: raw HTML, images, tables, nested lists.
 */

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/** Inline formatting on already-escaped text. */
function renderInline(escaped: string): string {
  // Protect code spans first so their contents are never reformatted.
  const codeSpans: string[] = [];
  let s = escaped.replace(/`([^`\n]+)`/g, (_m, code: string) => {
    codeSpans.push(`<code>${code}</code>`);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });

  // Links: [label](url). The url is already HTML-escaped (& -> &amp; is
  // correct inside an href attribute); only safe protocols become anchors.
  s = s.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (whole, label: string, url: string) => {
    const rawUrl = url.replace(/&amp;/g, '&');
    if (!SAFE_LINK.test(rawUrl)) return whole; // e.g. javascript: stays text
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  s = s
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+)__/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
    .replace(/(^|[^A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])/g, '$1<em>$2</em>')
    .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');

  return s.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => codeSpans[Number(i)] ?? '');
}

const inline = (raw: string) => renderInline(escapeHtml(raw));

/**
 * Render Markdown source to a safe HTML string.
 * Task-list checkboxes carry `data-md-line` (0-based source line) so the UI
 * can toggle them and write the change back into the source.
 */
export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;

  const isBlank = (l: string) => l.trim() === '';
  const listItem = (l: string) => /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);

  while (i < lines.length) {
    const line = lines[i];

    if (isBlank(line)) {
      i++;
      continue;
    }

    // Fenced code block
    if (/^```/.test(line.trim())) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) buf.push(lines[i++]);
      i++; // closing fence (or EOF)
      out.push(`<pre><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }

    // Heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length, 6);
      out.push(`<h${level}>${inline(heading[2].trim())}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push('<hr />');
      i++;
      continue;
    }

    // Blockquote (consecutive > lines)
    if (/^\s*>/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      out.push(`<blockquote>${renderMarkdown(buf.join('\n'))}</blockquote>`);
      continue;
    }

    // Lists (flat; indentation is tolerated but not nested)
    if (listItem(line)) {
      const ordered = /^\s*\d+[.)]/.test(line);
      const items: string[] = [];
      while (i < lines.length) {
        const m = listItem(lines[i]);
        if (!m || /^\s*\d+[.)]/.test(lines[i]) !== ordered) break;
        const lineIndex = i;
        const content = m[3];
        const task = /^\[([ xX])\]\s+(.*)$/.exec(content);
        if (task && !ordered) {
          const checked = task[1].toLowerCase() === 'x';
          items.push(
            `<li class="md-task"><input type="checkbox" data-md-line="${lineIndex}"${checked ? ' checked' : ''} /> <span>${inline(task[2])}</span></li>`,
          );
        } else {
          items.push(`<li>${inline(content)}</li>`);
        }
        i++;
      }
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }

    // Paragraph: consecutive plain lines joined with <br />
    const buf: string[] = [];
    while (
      i < lines.length &&
      !isBlank(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^```/.test(lines[i].trim()) &&
      !/^\s*>/.test(lines[i]) &&
      !listItem(lines[i]) &&
      !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(lines[i])
    ) {
      buf.push(inline(lines[i]));
      i++;
    }
    out.push(`<p>${buf.join('<br />')}</p>`);
  }

  return out.join('\n');
}

/** Toggle a `- [ ]` / `- [x]` task on the given source line. Returns new source. */
export function toggleMarkdownTask(source: string, lineIndex: number): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const line = lines[lineIndex];
  if (line === undefined) return source;
  lines[lineIndex] = line.replace(
    /^(\s*[-*+]\s+)\[([ xX])\]/,
    (_m, prefix: string, mark: string) => `${prefix}[${mark.toLowerCase() === 'x' ? ' ' : 'x'}]`,
  );
  return lines.join('\n');
}

/** First meaningful line as plain text (for layer/inspector previews). */
export function markdownPreview(source: string, maxLength = 28): string {
  for (const raw of source.split('\n')) {
    const text = raw
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*>\s?/, '')
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '')
      .replace(/^\[[ xX]\]\s+/, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .trim();
    if (text) return text.slice(0, maxLength);
  }
  return '';
}
