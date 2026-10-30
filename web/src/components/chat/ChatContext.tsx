import { createContext, useContext } from 'react';

export interface ChatCtx {
  /** Folder that relative paths in this agent's messages are resolved against. */
  cwd: string | null;
  /** Shows an image full size (lightbox). */
  openImage: (src: string, alt?: string) => void;
}

/** Provided by the Transcript; the defaults keep a bare Markdown or message component usable (no relative paths, no lightbox). */
export const ChatContext = createContext<ChatCtx>({ cwd: null, openImage: () => undefined });

export const useChat = (): ChatCtx => useContext(ChatContext);
