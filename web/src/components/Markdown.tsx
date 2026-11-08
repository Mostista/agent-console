import { memo, useLayoutEffect, useMemo, useRef, type MouseEvent } from 'react';
import { copyText } from '../lib/clipboard';
import { useHighlightVersion } from '../lib/highlight';
import { renderMarkdown } from '../lib/markdown';
import { scrollEdges } from '../lib/scrollHints';
import { streamRenderMs, useThrottledValue } from '../lib/throttle';
import { fileUrl, openPathWithToast, useSecret } from '../lib/openPath';
import { useChat } from './chat/ChatContext';
import { ImageRow } from './chat/Images';
import type { ImageSource } from '../lib/transcript';

interface MarkdownProps {
  text: string;
  /** Shows the blinking caret after the last character (live streaming), drawn by CSS. */
  streaming?: boolean;
  /** Show small previews of image files the text mentions, under the text. */
  previews?: boolean;
}

const COPIED_MS = 1500;

export const Markdown = memo(function Markdown({ text, streaming = false, previews = false }: MarkdownProps) {
  const { cwd, openImage } = useChat();
  const hl = useHighlightVersion();
  // A growing message is parsed and highlighted about 5 times a second, not on every frame (the cost grows with the text so far).
  const shown = useThrottledValue(text, streaming, streamRenderMs(text.length));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `hl` only signals that the highlighter finished loading
  const rendered = useMemo(() => renderMarkdown(shown, cwd), [shown, cwd, hl]);
  const secret = useSecret();
  const box = useRef<HTMLDivElement>(null);

  // Images written as markdown (![alt](C:\x\a.png)) are loaded through the server, which needs the session secret in the URL.
  useLayoutEffect(() => {
    if (secret === null || !box.current) return;
    for (const img of box.current.querySelectorAll<HTMLImageElement>('img.md-img[data-path]')) {
      const src = fileUrl(img.dataset.path!, secret);
      if (img.getAttribute('src') !== src) img.setAttribute('src', src);
    }
  }, [rendered.html, secret]);

  // Code blocks and tables scroll sideways inside their own box. While there is more beyond an edge, the box says so
  // (data-more="l" / "r" / "lr" on the frame: the CSS fades that edge).
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const scrollers = Array.from(root.querySelectorAll<HTMLElement>('.tbl-s, .code pre'));
    if (scrollers.length === 0) return;
    const update = (el: HTMLElement) => {
      const frame = el.parentElement;
      if (!frame) return;
      const more = scrollEdges(el.scrollLeft, el.scrollWidth, el.clientWidth);
      if (more === '') frame.removeAttribute('data-more');
      else if (frame.getAttribute('data-more') !== more) frame.setAttribute('data-more', more);
    };
    const onScroll = (e: Event) => update(e.currentTarget as HTMLElement);
    const all = () => scrollers.forEach(update);
    const ro = new ResizeObserver(all);
    for (const el of scrollers) {
      el.addEventListener('scroll', onScroll, { passive: true });
      ro.observe(el);
      if (el.firstElementChild) ro.observe(el.firstElementChild); // the table / code element: its width is what overflows
    }
    all();
    return () => {
      ro.disconnect();
      for (const el of scrollers) el.removeEventListener('scroll', onScroll);
    };
  }, [rendered.html]);

  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    const reveal = el.closest<HTMLElement>('[data-fl-reveal]');
    if (reveal) {
      e.preventDefault();
      void openPathWithToast(reveal.dataset.path!, true);
      return;
    }
    const link = el.closest<HTMLElement>('a[data-fl]');
    if (link) {
      e.preventDefault();
      void openPathWithToast(link.dataset.path!);
      return;
    }
    const copy = el.closest<HTMLButtonElement>('button[data-copy]');
    if (copy) {
      const code = copy.closest('.code')?.querySelector('pre')?.textContent ?? '';
      void copyText(code).then((ok) => {
        copy.textContent = ok ? 'Copied' : 'Copy failed';
        copy.classList.add('done');
        setTimeout(() => {
          copy.textContent = 'Copy';
          copy.classList.remove('done');
        }, COPIED_MS);
      });
      return;
    }
    const img = el.closest<HTMLImageElement>('img.md-img');
    if (img?.getAttribute('src')) openImage(img.getAttribute('src')!, img.alt);
  };

  const previewSources = useMemo<ImageSource[]>(
    () => (previews && !streaming ? rendered.images.slice(0, 6).map((path) => ({ kind: 'file' as const, path })) : []),
    [previews, streaming, rendered.images],
  );

  return (
    <div className={`md${streaming ? ' streaming' : ''}`}>
      {/* html: false in the renderer escapes raw HTML from the model, and every attribute is escaped, so this is safe. */}
      <div ref={box} onClick={onClick} dangerouslySetInnerHTML={{ __html: rendered.html }} />
      <ImageRow sources={previewSources} caption />
    </div>
  );
});
