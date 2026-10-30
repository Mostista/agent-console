import { memo, useLayoutEffect, useMemo, useRef, type MouseEvent } from 'react';
import { copyText } from '../lib/clipboard';
import { useHighlightVersion } from '../lib/highlight';
import { renderMarkdown } from '../lib/markdown';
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
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `hl` only signals that the highlighter finished loading
  const rendered = useMemo(() => renderMarkdown(text, cwd), [text, cwd, hl]);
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
