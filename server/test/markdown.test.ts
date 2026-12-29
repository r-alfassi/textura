import { describe, expect, it } from 'vitest';
import { renderInline, renderMarkdown, splitSentences, stripLeadingRepeats } from '../src/markdown';

describe('markdown in the web view', () => {
  it('renders headings below the card title, starting at h5 and capped at h6', () => {
    const html = renderMarkdown('# Roey\n\n## Pillars\n\n### English layer');
    expect(html).toContain('<h5 dir="auto">Roey</h5>');
    expect(html).toContain('<h6 dir="auto">Pillars</h6>');
    expect(html).toContain('<h6 dir="auto">English layer</h6>');
    expect(renderMarkdown('# A', { headingStart: 3 })).toBe('<h3 dir="auto">A</h3>');
  });

  it('starts at the document\'s highest heading and never skips a level', () => {
    const levels = (md: string) => [...renderMarkdown(md, { headingStart: 3 }).matchAll(/<h(\d)/g)].map((m) => Number(m[1]));
    expect(levels('## Pillars\n\n### Moves')).toEqual([3, 4]);
    expect(levels('### Deep first\n\n# Then top')).toEqual([3, 3]);
    expect(levels('# Top\n\n#### Far below\n\n> ### In a quote')).toEqual([3, 4, 5]);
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
    expect(html).toContain('<ol dir="auto"><li dir="auto"><strong>One.</strong> first</li><li dir="auto">Two</li></ol>');
    expect(html).toContain(
      '<ul dir="auto"><li dir="auto">a<ul dir="auto"><li dir="auto">a1</li></ul></li><li dir="auto">b</li></ul>'
    );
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
    expect(renderMarkdown('- המקף המרווח\n- English item')).toBe(
      '<ul dir="auto"><li dir="auto">המקף המרווח</li><li dir="auto">English item</li></ul>'
    );
  });

  it('drops a leading heading that repeats the title and a leading Source paragraph', () => {
    const { body, source } = stripLeadingRepeats(
      '# Roey\'s Voice!\n\nSource: voice/roey.md,\nand the call.\n\n**Pillars**\n\n# Roey\'s voice',
      '"Roey\'s voice"'
    );
    expect(body.trim()).toBe('**Pillars**\n\n# Roey\'s voice');
    expect(source).toBe('voice/roey.md, and the call.');
    expect(stripLeadingRepeats('**Source:** a file\n\nText', 'T')).toEqual({ body: 'Text', source: 'a file' });
    expect(stripLeadingRepeats('# Another heading\n\nSource: x', 'Title').body).toBe('# Another heading\n\nSource: x');
    expect(stripLeadingRepeats('Text first\n\nSource: later', 'Title').source).toBeNull();
  });

  it('returns the whole stripped Source paragraph, so nothing in it is lost', () => {
    // The real Voice body: a source, then two sentences that are not the source.
    const { body, source } = stripLeadingRepeats(
      "# Roey's voice\n\nSource: voice/main.md in the brand repo, decided by the owner on Dec 12 2026, a LinkedIn post (Dec 3 2025) and a cover letter (Dec 8 2025), and the decisions on the Dec 29 2026 call. The voice describes patterns. It holds no lines to copy.\n\n**Pillars**",
      "Roey's voice"
    );
    expect(body.trim()).toBe('**Pillars**');
    expect(source).toContain('voice/main.md in the brand repo');
    expect(source).toMatch(/The voice describes patterns\. It holds no lines to copy\.$/);
  });

  it('splits a source into sentences without breaking file names or dates', () => {
    expect(
      splitSentences(
        'voice/main.md in the brand repo (Dec 12 2026), and the call. The voice describes patterns. It holds no lines to copy.'
      )
    ).toEqual(['voice/main.md in the brand repo (Dec 12 2026), and the call.', 'The voice describes patterns.', 'It holds no lines to copy.']);
    expect(splitSentences('Google Doc "branding session", as written. The AI letters\nwere left out.')).toEqual([
      'Google Doc "branding session", as written.',
      'The AI letters were left out.',
    ]);
    expect(splitSentences('e.g. a file. אחר כך משפט.')).toEqual(['e.g. a file.', 'אחר כך משפט.']);
    expect(splitSentences('')).toEqual([]);
  });
});
