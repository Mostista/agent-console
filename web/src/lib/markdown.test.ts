import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

const CWD = 'C:\\agent-console\\data\\workspace';
const render = (text: string, cwd: string | null = CWD) => renderMarkdown(text, cwd);
/** The same HTML without the line-break opportunities that path text carries. */
const flat = (html: string) => html.replace(/<wbr>/g, '');
const paths = (html: string) => [...html.matchAll(/<a class="fl[^"]*" [^>]*data-path="([^"]*)"/g)].map((m) => m[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));

describe('file links', () => {
  it('turns the file:// link from the user example into an open button', () => {
    const { html } = render("Here's the file: [hello.docx](file:///C:/agent-console/data/workspace/hello.docx)");
    expect(paths(html)).toEqual(['C:\\agent-console\\data\\workspace\\hello.docx']);
    expect(html).toContain('data-kind="file"');
    expect(html).toContain('>hello.docx</a>');
    expect(html).toContain('class="fl-reveal"');
    expect(html).not.toContain('target="_blank"');
  });

  it('links bare Windows paths, keeping backslash sequences that markdown would eat', () => {
    const { html } = render('Config is at C:\\Users\\moham\\.claude\\settings.json and C:/agent-console/data/workspace/notes.md.');
    expect(paths(html)).toEqual(['C:\\Users\\moham\\.claude\\settings.json', 'C:\\agent-console\\data\\workspace\\notes.md']);
    expect(flat(html)).toContain('>C:\\Users\\moham\\.claude\\settings.json</a>');
  });

  it('links a bare path inside bold or a list', () => {
    expect(paths(render('**C:\\a\\b.txt**').html)).toEqual(['C:\\a\\b.txt']);
    expect(paths(render('- C:\\a\\b.txt\n- C:\\a\\c\\').html)).toEqual(['C:\\a\\b.txt', 'C:\\a\\c\\']);
  });

  it('lets a path wrap after its separators only (line-break opportunities, never inside a word)', () => {
    const { html } = render(String.raw`Saved C:\Users\moham\annotated_notes\final-draft.docx and ` + '`src/lib/pathBreaks.ts` and [the notes](./docs/annotated-notes.md).');
    expect(html).toContain(String.raw`>C:\<wbr>Users\<wbr>moham\<wbr>annotated_<wbr>notes\<wbr>final-<wbr>draft.docx</a>`);
    expect(html).toContain('<code>src/<wbr>lib/<wbr>pathBreaks.ts</code>');
    expect(html).toContain('>the notes</a>');
    expect(flat(html)).toContain('annotated_notes');
  });

  it('breaks a long path-like word in prose that is not a link, and leaves other words alone', () => {
    const text = String.raw`See some\very\long\unlinked\annotated-bibliography\folder\2026 for a normal sentence.`;
    const { html } = render(text, null);
    expect(html).toContain('<wbr>');
    expect(flat(html)).toContain(text.replace('See ', ''));
  });

  it('marks folders', () => {
    expect(render('open C:\\agent-console\\data\\workspace\\').html).toContain('data-kind="dir"');
  });

  it('links inline code that is a path, absolute or relative', () => {
    const { html } = render('Wrote `C:\\agent-console\\data\\workspace\\hello.docx` and `src/app.ts`.');
    expect(paths(html)).toEqual(['C:\\agent-console\\data\\workspace\\hello.docx', 'C:\\agent-console\\data\\workspace\\src\\app.ts']);
    expect(flat(html)).toContain('<code>C:\\agent-console\\data\\workspace\\hello.docx</code>');
  });

  it('links relative paths in prose against the working folder, and only then', () => {
    expect(paths(render('I changed src/app.ts and made hello.docx').html)).toEqual(['C:\\agent-console\\data\\workspace\\src\\app.ts', 'C:\\agent-console\\data\\workspace\\hello.docx']);
    expect(paths(render('I changed src/app.ts and made hello.docx', null).html)).toEqual([]);
  });

  it('turns relative markdown link targets into file links', () => {
    expect(paths(render('[notes](./docs/notes.md)').html)).toEqual(['C:\\agent-console\\data\\workspace\\docs\\notes.md']);
  });

  it('never nests links: paths inside link text or code inside links stay plain', () => {
    const { html } = render('[see C:\\a\\b.txt](https://example.com) and [`src/app.ts`](https://example.com/x)');
    expect(paths(html)).toEqual([]);
    expect((html.match(/<a /g) ?? []).length).toBe(2);
  });

  it('leaves code blocks alone', () => {
    const { html } = render('```\nC:\\a\\b.txt\nsrc/app.ts\n```');
    expect(paths(html)).toEqual([]);
  });

  it('does not link things that only look a bit like paths', () => {
    const { html } = render('Use 1/2 cup, a/b, v1.2.3, Node.js, `console.log`, `npm run build`, and https://example.com/docs/a.md');
    expect(paths(html)).toEqual([]);
  });

  it('escapes attributes', () => {
    const { html } = render('[x](file:///C:/a%22%20onmouseover=%22alert(1)/b.txt)');
    expect(html).not.toMatch(/onmouseover="/);
    expect(html).toContain('&quot;');
  });
});

describe('web links and safety', () => {
  it('opens http(s) links in a new tab without opener access', () => {
    const { html } = render('[docs](https://example.com/a) and https://example.org/b');
    expect(html).toContain('href="https://example.com/a"');
    expect(html).toContain('href="https://example.org/b"');
    expect((html.match(/target="_blank" rel="noreferrer noopener"/g) ?? []).length).toBe(2);
  });

  it('does not make README.md or index.py into web links', () => {
    expect(render('see README.md and index.py', null).html).not.toContain('<a ');
  });

  it('refuses javascript: and data: links and escapes raw html', () => {
    const { html } = render('[x](javascript:alert(1)) [y](data:text/html;base64,AAAA) <script>alert(1)</script>');
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('href="data');
    expect(html).not.toContain('<script>');
  });
});

describe('images', () => {
  it('lists image files the text mentions, once each, in order', () => {
    const { images } = render('Saved `C:\\out\\a.png`, see [b](file:///C:/out/b.jpg) and C:\\out\\a.png again, also notes.pdf and shots/c.webp');
    expect(images).toEqual(['C:\\out\\a.png', 'C:\\out\\b.jpg', 'C:\\agent-console\\data\\workspace\\shots\\c.webp']);
  });

  it('shows markdown images from local files through the server, and web images as links', () => {
    const local = render('![chart](C:\\out\\chart.png)').html;
    expect(local).toContain('class="md-img"');
    expect(local).toContain('data-path="C:\\out\\chart.png"');
    expect(local).not.toContain(' src=');
    const web = render('![tracker](https://evil.example/p.png)').html;
    expect(web).not.toContain('<img');
    expect(web).toContain('href="https://evil.example/p.png"');
  });
});

describe('code blocks and tables', () => {
  it('wraps a fence with a language label and a copy button, escaping the code', () => {
    const { html } = render('```ts\nconst a = "<b>";\n```');
    expect(html).toContain('<span class="code-lang">ts</span>');
    expect(html).toContain('data-copy="1"');
    expect(html).toContain('const a = &quot;&lt;b&gt;&quot;;');
  });

  it('renders a block without a language', () => {
    const { html } = render('```\nplain\n```');
    expect(html).toContain('<span class="code-lang"></span>');
    expect(html).toContain('<pre><code>plain</code></pre>');
  });

  it('renders GFM tables inside their own scroll box', () => {
    const { html } = render('| a | b |\n|---|---|\n| 1 | 2 |');
    expect(html).toContain('<div class="tbl"><div class="tbl-s"><table>');
    expect(html).toContain('<th>a</th>');
    expect(html).toContain('<td>2</td>');
    expect(html).toContain('</table></div></div>');
  });

  it('keeps inline code simple', () => {
    expect(render('use `foo()` here').html).toContain('<code>foo()</code>');
  });
});
