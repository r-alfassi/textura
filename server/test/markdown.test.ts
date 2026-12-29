import { describe, expect, it } from 'vitest';
import { renderInline, renderMarkdown } from '../src/markdown';

describe('markdown in the web view', () => {
  it('renders headings below the card title, starting at h3', () => {
    const html = renderMarkdown('# Roey\n\n## Pillars\n\n### English layer');
    expect(html).toContain('<h3 dir="auto">Roey</h3>');
    expect(html).toContain('<h4 dir="auto">Pillars</h4>');
    expect(html).toContain('<h5 dir="auto">English layer</h5>');
  });

  it('renders bold, italic, code and https links', () => {
    expect(renderInline('**Precision** over *comfort* with `code`')).toBe(
      '<strong>Precision</strong> over <em>comfort</em> with <code>code</code>'
    );
    expect(renderInline('[site](https://example.com/a?b=1&c=2)')).toBe(
      '<a href="https://example.com/a?b=1&#38;c=2" rel="noopener noreferrer nofollow">site</a>'
    );
  });

  it('drops links that are not https and keeps their text', () => {
    expect(renderInline('[x](javascript:alert(1))')).not.toContain('<a');
    expect(renderInline('[x](http://example.com)')).not.toContain('<a');
  });

  it('renders bullet and numbered lists, nested by indent', () => {
    const html = renderMarkdown('1. **One.** first\n2. Two\n\n- a\n  - a1\n- b');
    expect(html).toContain('<ol dir="auto"><li><strong>One.</strong> first</li><li>Two</li></ol>');
    expect(html).toContain('<ul dir="auto"><li>a<ul dir="auto"><li>a1</li></ul></li><li>b</li></ul>');
  });

  it('renders block quotes, tables, rules and fenced code', () => {
    const html = renderMarkdown(
      '> line one\n>\n> line two\n\n| Channel | Used? |\n| --- | --- |\n| LinkedIn | Yes |\n\n---\n\n```\n<raw> & code\n```'
    );
    expect(html).toContain('<blockquote dir="auto"><p dir="auto">line one</p>\n<p dir="auto">line two</p></blockquote>');
    expect(html).toContain('<th dir="auto">Channel</th>');
    expect(html).toContain('<td dir="auto">LinkedIn</td>');
    expect(html).toContain('<hr>');
    expect(html).toContain('<pre dir="ltr"><code>&#60;raw&#62; &#38; code</code></pre>');
  });

  it('keeps single line breaks inside a paragraph', () => {
    expect(renderMarkdown('first line\nsecond line')).toBe('<p dir="auto">first line<br>second line</p>');
  });

  it('never lets raw HTML through, in any block', () => {
    const evil = '<script>x()</script>';
    const html = renderMarkdown(
      `# ${evil}\n\n${evil}\n\n- ${evil}\n\n> ${evil}\n\n| ${evil} |\n| --- |\n| ${evil} |\n\n**${evil}** [${evil}](https://e.com/"onmouseover="x)`
    );
    expect(html).not.toMatch(/<script|<\/script|onmouseover="/);
    expect(html).toContain('&#60;script&#62;x()&#60;/script&#62;');
  });

  it('gives Hebrew text its own direction', () => {
    expect(renderMarkdown('- המקף המרווח')).toBe('<ul dir="auto"><li>המקף המרווח</li></ul>');
  });
});
