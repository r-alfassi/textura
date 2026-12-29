import { escape } from './pages';

/**
 * A small Markdown renderer for brand documents in the read-only web view.
 *
 * Safety comes from the order of work: every piece of text is escaped first,
 * and only then are a few known Markdown marks turned into a fixed set of
 * tags. Raw HTML in a document is never passed through, so it shows as text.
 * Links are kept only for https addresses and open with no referrer.
 *
 * Supported: headings, paragraphs, bullet and numbered lists (nested by
 * indent), block quotes, tables, fenced code, horizontal rules, **bold**,
 * *italic*, `code` and [text](https://...) links. Every block gets dir="auto"
 * so Hebrew reads right to left.
 */

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^(\s*)([-*+])\s+(.*)$/;
const NUMBERED = /^(\s*)(\d+)[.)]\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const FENCE = /^\s*```/;
const TABLE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** Inline marks on one line of raw text. */
export function renderInline(raw: string): string {
  const codes: string[] = [];
  // Pull code spans out first so nothing inside them is formatted.
  let text = raw.replace(/`([^`]+)`/g, (_, code: string) => {
    codes.push(`<code>${escape(code)}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  text = escape(text);
  // Links: the address must be https and contain no spaces.
  text = text.replace(/\[([^\]]+)\]\((https:\/\/[^\s()]+)\)/g, (_, label: string, href: string) =>
    `<a href="${href}" rel="noopener noreferrer nofollow">${label}</a>`
  );
  text = text.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[^*\w])\*(?=\S)([^*]+?)(?<=\S)\*(?!\*)/g, '$1<em>$2</em>');
  return text.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]);
}

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

interface ListItem {
  indent: number;
  ordered: boolean;
  text: string;
}

/** Nest list items by indent: a deeper item goes inside the item before it. */
function renderList(items: ListItem[]): string {
  let html = '';
  const open: { indent: number; tag: string }[] = [];
  for (const item of items) {
    const tag = item.ordered ? 'ol' : 'ul';
    while (open.length && item.indent < open[open.length - 1].indent) {
      html += `</li></${open.pop()!.tag}>`;
    }
    const top = open[open.length - 1];
    if (!top || item.indent > top.indent) {
      html += `<${tag} dir="auto">`;
      open.push({ indent: item.indent, tag });
    } else {
      html += '</li>';
      if (top.tag !== tag) {
        html += `</${top.tag}><${tag} dir="auto">`;
        top.tag = tag;
      }
    }
    html += `<li>${renderInline(item.text)}`;
  }
  while (open.length) html += `</li></${open.pop()!.tag}>`;
  return html;
}

export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    if (FENCE.test(line)) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) code.push(lines[i++]);
      i++; // the closing fence, if any
      out.push(`<pre dir="ltr"><code>${escape(code.join('\n'))}</code></pre>`);
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      // Document headings sit under the card's own title, so they start at h3.
      const level = Math.min(heading[1].length + 2, 6);
      out.push(`<h${level} dir="auto">${renderInline(heading[2].replace(/\s+#+\s*$/, ''))}</h${level}>`);
      i++;
      continue;
    }

    if (RULE.test(line)) {
      out.push('<hr>');
      i++;
      continue;
    }

    if (line.trim().startsWith('|') && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1])) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) rows.push(cells(lines[i++]));
      const th = head.map((c) => `<th dir="auto">${renderInline(c)}</th>`).join('');
      const tr = rows
        .map((r) => `<tr>${head.map((_, k) => `<td dir="auto">${renderInline(r[k] ?? '')}</td>`).join('')}</tr>`)
        .join('');
      out.push(`<div class="table"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`);
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quoted.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push(`<blockquote dir="auto">${renderMarkdown(quoted.join('\n'))}</blockquote>`);
      continue;
    }

    if (BULLET.test(line) || NUMBERED.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const b = BULLET.exec(lines[i]);
        const n = b ? null : NUMBERED.exec(lines[i]);
        const m = b ?? n;
        if (m) {
          items.push({ indent: m[1].length, ordered: !b, text: m[3] });
          i++;
        } else if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) {
          items[items.length - 1].text += ' ' + lines[i].trim(); // a wrapped line of the item above
          i++;
        } else break;
      }
      out.push(renderList(items));
      continue;
    }

    // A paragraph runs until a blank line or the start of another block.
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !HEADING.test(lines[i]) &&
      !FENCE.test(lines[i]) &&
      !RULE.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) &&
      !BULLET.test(lines[i]) &&
      !NUMBERED.test(lines[i]) &&
      !(lines[i].trim().startsWith('|') && i + 1 < lines.length && TABLE_SEPARATOR.test(lines[i + 1]))
    ) {
      para.push(lines[i++].trim());
    }
    // Single line breaks are kept: brand material is often written line by line.
    out.push(`<p dir="auto">${para.map(renderInline).join('<br>')}</p>`);
  }
  return out.join('\n');
}
