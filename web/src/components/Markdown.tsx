import { memo, useMemo } from 'react';
import MarkdownIt from 'markdown-it';

// html: false means raw HTML in the model's text is escaped, and markdown-it refuses javascript: links,
// so rendering its output with dangerouslySetInnerHTML is safe.
const md = new MarkdownIt({ html: false, linkify: false, breaks: false });

const defaultLink = md.renderer.rules.link_open;
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  tokens[idx]!.attrSet('target', '_blank');
  tokens[idx]!.attrSet('rel', 'noreferrer noopener');
  return defaultLink ? defaultLink(tokens, idx, options, env, self) : self.renderToken(tokens, idx, options);
};

interface MarkdownProps {
  text: string;
  /** Shows the blinking caret after the last character (live streaming), drawn by CSS. */
  streaming?: boolean;
}

export const Markdown = memo(function Markdown({ text, streaming = false }: MarkdownProps) {
  const html = useMemo(() => md.render(text), [text]);
  return (
    <div className={`md${streaming ? ' streaming' : ''}`}>
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
});
