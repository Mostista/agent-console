import { memo, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ImageSource } from '../../lib/transcript';
import { fileUrl, useSecret } from '../../lib/openPath';
import { Icon } from '../Icon';
import { useChat } from './ChatContext';

/** The URL an <img> can load for this source, or null while the server secret is still being fetched. */
export function useImageUrl(source: ImageSource): string | null {
  const secret = useSecret();
  if (source.kind === 'data') return `data:${source.mediaType};base64,${source.data}`;
  return secret === null ? null : fileUrl(source.path, secret);
}

function baseName(source: ImageSource): string {
  return source.kind === 'file' ? (source.path.split(/[\\/]/).pop() ?? 'image') : 'pasted image';
}

/** One thumbnail. Click opens the lightbox. Hides itself when the file cannot be loaded (deleted, not an image, server said no). */
export const Thumb = memo(function Thumb({ source, caption = false }: { source: ImageSource; caption?: boolean }) {
  const url = useImageUrl(source);
  const { openImage } = useChat();
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (failed) return null;
  const name = baseName(source);
  return (
    <button type="button" className="thumb" title={source.kind === 'file' ? source.path : name} aria-label={`View ${name}`} onClick={() => url && openImage(url, name)}>
      {url ? <img src={url} alt={name} loading="lazy" onError={() => setFailed(true)} /> : <span className="thumb-ph" />}
      {caption && <span className="thumb-cap mono">{name}</span>}
    </button>
  );
});

/** A row of thumbnails: pasted images in a user message, images in a tool result, image files an agent mentioned. */
export function ImageRow({ sources, caption = false }: { sources: readonly ImageSource[]; caption?: boolean }) {
  if (sources.length === 0) return null;
  return (
    <div className="thumbs">
      {sources.map((s, i) => (
        <Thumb key={s.kind === 'file' ? s.path : `${i}:${s.data.length}`} source={s} caption={caption} />
      ))}
    </div>
  );
}

/** Full-size view: Esc or a click outside the image closes it. */
export function Lightbox({ image, onClose }: { image: { src: string; alt: string } | null; onClose: () => void }) {
  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation(); // do not also close the panel behind
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [image, onClose]);
  if (!image) return null;
  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={image.alt} onClick={onClose}>
      <button type="button" className="lightbox-x icon-btn" aria-label="Close" onClick={onClose}>
        <Icon name="x" />
      </button>
      <img src={image.src} alt={image.alt} onClick={(e) => e.stopPropagation()} />
      <div className="lightbox-cap mono" onClick={(e) => e.stopPropagation()}>
        {image.alt}
      </div>
    </div>,
    document.body,
  );
}
