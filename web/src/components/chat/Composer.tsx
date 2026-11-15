import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { MAX_IMAGES_PER_MESSAGE, type AgentFileEntry, type AgentSummary, type ImageInput, type ModelImageType } from '@console/shared';
import { isBusy } from '../../lib/agentView';
import { resumeOne, reviveAgent } from '../../lib/agentActions';
import { api } from '../../lib/api';
import { errText } from '../../lib/errText';
import {
  MAX_FILES_PER_MESSAGE,
  applyMention,
  applySlash,
  classifyAttachment,
  composeMessage,
  configChips,
  findMention,
  formatSize,
  slashMatches,
  type Mention,
  type SlashCommand,
} from '../../lib/composer';
import { shortModel } from '../../lib/format';
import { TOKEN_MODES, effortLabel } from '../../lib/models';
import { useStore } from '../../state/store';
import { EffortMenuBody, ModeMenuBody, ModelMenuBody } from '../ConfigMenus';
import { Icon } from '../Icon';
import { ChipMenu } from '../Menu';
import '../../styles/composer.css';

const MIN_H = 46;
const MAX_H = 180;
const ERROR_MS = 7000;

/** One muted line above the box of a subagent's chat: who it works for, and that its final reply goes back to that agent. */
function SubagentNote({ agent }: { agent: AgentSummary }) {
  const parentId = agent.config.spawnedBy ?? null;
  const parent = useStore((s) => (parentId ? s.agents[parentId] : undefined));
  const show = useStore((s) => s.showAgent);
  if (!parentId) return null;
  const name = parent?.config.name;
  return (
    <div className="sub-note">
      <span className="sn-lead">Subagent of</span>
      {name ? (
        <button type="button" className="sn-name" title={`Open ${name}'s chat`} onClick={() => show(parentId)}>
          {name}
        </button>
      ) : (
        <span className="sn-name gone">its parent</span>
      )}
      <span className="sn-rest">· its reply goes back to {name ?? 'its parent'}</span>
    </div>
  );
}

function ModelMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  return (
    <ModelMenuBody
      current={agent.config.model}
      // The conversation exists once the agent has context: changing model then re-reads it once at full price.
      hasConversation={agent.status.contextTokens > 0}
      onPick={(model) => {
        close();
        if (model !== agent.config.model) void update(agent.config.id, { model });
      }}
    />
  );
}

function EffortMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  return (
    <EffortMenuBody
      current={agent.config.effort}
      onPick={(effort) => {
        close();
        if (effort !== agent.config.effort) void update(agent.config.id, { effort });
      }}
    />
  );
}

function ModeMenu({ agent, close }: { agent: AgentSummary; close: () => void }) {
  const update = useStore((s) => s.updateAgent);
  return (
    <ModeMenuBody
      current={agent.config.mode}
      onPick={(mode) => {
        close();
        if (mode !== agent.config.mode) void update(agent.config.id, { mode });
      }}
    />
  );
}

/** Paperclip, drawn on the same 16px grid and stroke as the icon sheet. */
function Clip() {
  return (
    <svg className="ico" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13 7.5l-4.9 4.9a3 3 0 0 1-4.2-4.2l5.3-5.3a2 2 0 0 1 2.8 2.8L6.7 11a1 1 0 0 1-1.4-1.4l4.6-4.6" />
    </svg>
  );
}

interface ImageAtt {
  key: string;
  name: string;
  mediaType: ModelImageType;
  data: string;
  /** Object URL for the thumbnail. */
  url: string;
}

interface FileAtt {
  key: string;
  name: string;
  size: number;
  /** Where the server saved it; null while uploading. */
  path: string | null;
}

let keySeq = 0;
const nextKey = () => `att${++keySeq}`;

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read "${file.name}".`));
    reader.onload = () => {
      const result = String(reader.result);
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });
}


/** What the open popup shows: file matches for an `@word`, or the `/` commands. */
type Popup =
  | { kind: 'files'; mention: Mention; items: AgentFileEntry[]; loading: boolean }
  | { kind: 'slash'; items: SlashCommand[] };

export function Composer({ agent }: { agent: AgentSummary }) {
  const id = agent.config.id;
  const send = useStore((s) => s.sendMessage);
  const stop = useStore((s) => s.stopAgent);
  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [images, setImages] = useState<ImageAtt[]>([]);
  const [files, setFiles] = useState<FileAtt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [sel, setSel] = useState(0);
  /** The text at the moment Esc closed a popup: it stays closed until the text changes. */
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const [found, setFound] = useState<{ q: string; items: AgentFileEntry[] } | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const idRef = useRef(id);
  idRef.current = id;
  const imagesRef = useRef<ImageAtt[]>([]);
  imagesRef.current = images;
  const filesRef = useRef<FileAtt[]>([]);
  filesRef.current = files;
  const busy = isBusy(agent.status.state);

  const uploading = files.some((f) => f.path === null);
  const hasContent = text.trim() !== '' || images.length > 0 || files.length > 0;

  // ---- inline errors ----
  const errorTimer = useRef<number | undefined>(undefined);
  const showError = useCallback((message: string) => {
    setError(message);
    window.clearTimeout(errorTimer.current);
    errorTimer.current = window.setTimeout(() => setError(null), ERROR_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(errorTimer.current), []);

  // ---- agent switch / unmount: drop attachments of the other agent, free thumbnails ----
  useEffect(() => {
    ta.current?.focus({ preventScroll: true });
    return () => {
      for (const img of imagesRef.current) URL.revokeObjectURL(img.url);
      setImages([]);
      setFiles([]);
      setError(null);
      setFound(null);
    };
  }, [id]);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = `${MIN_H}px`;
    el.style.height = `${Math.min(MAX_H, Math.max(MIN_H, el.scrollHeight))}px`;
  }, [text]);

  // ---- attachments ----
  const addFiles = useCallback(
    (picked: File[]) => {
      if (picked.length === 0) return;
      const problems: string[] = [];
      let imageCount = imagesRef.current.length;
      let fileCount = filesRef.current.length;
      for (const file of picked) {
        const verdict = classifyAttachment(file);
        if ('error' in verdict) {
          problems.push(verdict.error);
          continue;
        }
        if (verdict.kind === 'image') {
          if (imageCount >= MAX_IMAGES_PER_MESSAGE) {
            problems.push(`At most ${MAX_IMAGES_PER_MESSAGE} images per message.`);
            continue;
          }
          imageCount++;
          const key = nextKey();
          const url = URL.createObjectURL(file);
          readBase64(file).then(
            (data) => {
              if (idRef.current !== id) return URL.revokeObjectURL(url);
              setImages((cur) => [...cur, { key, name: file.name || 'image', mediaType: file.type as ModelImageType, data, url }]);
            },
            (e) => {
              URL.revokeObjectURL(url);
              showError(errText(e));
            },
          );
        } else {
          if (fileCount >= MAX_FILES_PER_MESSAGE) {
            problems.push(`At most ${MAX_FILES_PER_MESSAGE} files per message.`);
            continue;
          }
          fileCount++;
          const key = nextKey();
          setFiles((cur) => [...cur, { key, name: file.name, size: file.size, path: null }]);
          api.uploadAttachment(id, file).then(
            (res) => setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, path: res.path } : f))),
            (e) => {
              setFiles((cur) => cur.filter((f) => f.key !== key));
              showError(`Could not attach "${file.name}": ${errText(e)}`);
            },
          );
        }
      }
      if (problems.length > 0) showError(problems.join(' '));
    },
    [id, showError],
  );

  const removeImage = (key: string) => {
    setImages((cur) => {
      const gone = cur.find((i) => i.key === key);
      if (gone) URL.revokeObjectURL(gone.url);
      return cur.filter((i) => i.key !== key);
    });
    ta.current?.focus({ preventScroll: true });
  };
  const removeFile = (key: string) => {
    setFiles((cur) => cur.filter((f) => f.key !== key));
    ta.current?.focus({ preventScroll: true });
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(e.clipboardData.files);
    // A copied spreadsheet range comes as text plus a picture of it: keep the text. Pictures and copied files come alone.
    if (pasted.length === 0 || e.clipboardData.getData('text/plain') !== '') return;
    e.preventDefault();
    addFiles(pasted);
  };

  // ---- drag and drop ----
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  const onDragEnter = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current++;
    setDragging(true);
  };
  const onDragOver = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const onDragLeave = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const dropped: File[] = [];
    let folders = 0;
    for (const item of Array.from(e.dataTransfer.items)) {
      if (item.kind !== 'file') continue;
      if (item.webkitGetAsEntry?.()?.isDirectory) {
        folders++;
        continue;
      }
      const f = item.getAsFile();
      if (f) dropped.push(f);
    }
    if (folders > 0) showError('Folders cannot be attached. Drop the files inside, or mention the folder with @.');
    addFiles(dropped);
  };

  // ---- popups: @ files and / commands ----
  const mention = useMemo(() => findMention(text, caret), [text, caret]);
  const slash = useMemo(() => slashMatches(text), [text]);
  const mentionQuery = mention?.query ?? null;

  useEffect(() => {
    if (mentionQuery === null) return;
    const ctl = new AbortController();
    const timer = window.setTimeout(() => {
      api.agentFiles(id, mentionQuery, ctl.signal).then(
        (res) => setFound({ q: mentionQuery, items: res.files }),
        () => {
          if (!ctl.signal.aborted) setFound({ q: mentionQuery, items: [] });
        },
      );
    }, 90);
    return () => {
      window.clearTimeout(timer);
      ctl.abort();
    };
  }, [id, mentionQuery]);

  let popup: Popup | null = null;
  if (closedAt !== text) {
    if (slash) popup = { kind: 'slash', items: slash };
    else if (mention) popup = { kind: 'files', mention, items: found?.q === mention.query ? found.items : (found?.items ?? []), loading: found?.q !== mention.query };
  }
  const popupItems = popup ? popup.items.length : 0;
  const listId = `composer-pop-${id}`;
  const active = Math.min(sel, Math.max(0, popupItems - 1));

  useEffect(() => setSel(0), [mentionQuery, slash?.length]);

  const place = (next: { text: string; caret: number }) => {
    setText(next.text);
    setCaret(next.caret);
    setClosedAt(null);
    requestAnimationFrame(() => {
      const el = ta.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      el.setSelectionRange(next.caret, next.caret);
    });
  };

  const choose = (index: number) => {
    if (!popup) return;
    if (popup.kind === 'slash') {
      const command = popup.items[index];
      if (command) place(applySlash(command));
    } else {
      const file = popup.items[index];
      if (file) place(applyMention(text, popup.mention, file.rel, file.isDir));
    }
  };

  // ---- sending ----
  const [reviving, setReviving] = useState(false);
  const submit = async () => {
    if (!hasContent || uploading || reviving) return;
    // A finished agent is revived first; when that fails the toast says why and the typed text stays.
    if (agent.finished) {
      setReviving(true);
      const ok = await reviveAgent(id);
      setReviving(false);
      if (!ok || idRef.current !== id) return;
    }
    const body = composeMessage(
      text,
      files.flatMap((f) => (f.path ? [f.path] : [])),
    );
    const sendImages: ImageInput[] = images.map((i) => ({ mediaType: i.mediaType, data: i.data }));
    for (const img of images) URL.revokeObjectURL(img.url);
    setText('');
    setCaret(0);
    setImages([]);
    setFiles([]);
    setError(null);
    void send(id, body, sendImages);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (popup) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (popupItems > 0) {
          e.preventDefault();
          setSel((active + (e.key === 'ArrowDown' ? 1 : popupItems - 1)) % popupItems);
        }
        return;
      }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
        if (popupItems > 0) {
          e.preventDefault();
          choose(active);
          return;
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setClosedAt(text);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submit();
    }
  };

  const c = agent.config;
  const showStopOnly = busy && !hasContent;
  const showBoth = busy && hasContent;
  const activeId = popup && popupItems > 0 ? `${listId}-${active}` : undefined;

  return (
    <div className="composer">
      <SubagentNote agent={agent} />
      <div className={`cbox${dragging ? ' drop' : ''}`} onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
        {popup && (
          <div className="cpop" role="listbox" id={listId} aria-label={popup.kind === 'slash' ? 'Commands' : 'Files in the working folder'}>
            {popup.kind === 'slash' &&
              popup.items.map((cmd, i) => (
                <button key={cmd.name} type="button" role="option" id={`${listId}-${i}`} aria-selected={i === active} className={`cpop-item${i === active ? ' on' : ''}`} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}>
                  <span className="cpop-name">/{cmd.name}</span>
                  <span className="cpop-desc">{cmd.description}</span>
                </button>
              ))}
            {popup.kind === 'files' &&
              popup.items.map((file, i) => (
                <button key={file.rel} type="button" role="option" id={`${listId}-${i}`} aria-selected={i === active} className={`cpop-item${i === active ? ' on' : ''}`} title={file.path} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(i)}>
                  <span className="cpop-name">{file.isDir ? `${file.rel.slice(file.rel.lastIndexOf('/') + 1)}/` : file.rel.slice(file.rel.lastIndexOf('/') + 1)}</span>
                  <span className="cpop-desc">{file.rel.includes('/') ? file.rel.slice(0, file.rel.lastIndexOf('/')) : file.isDir ? 'folder' : ''}</span>
                </button>
              ))}
            {popup.kind === 'files' && popup.items.length === 0 && <div className="cpop-empty">{popup.loading ? 'Searching…' : 'No matching files in the working folder'}</div>}
          </div>
        )}
        {dragging && <div className="cdrop-label">Drop to attach</div>}
        {error && (
          <div className="cerr" role="alert">
            <span>{error}</span>
            <button type="button" className="att-x" aria-label="Dismiss" onClick={() => setError(null)}>
              <Icon name="x" />
            </button>
          </div>
        )}
        {(images.length > 0 || files.length > 0) && (
          <ul className="catt" aria-label="Attachments">
            {images.map((img) => (
              <li key={img.key} className="att img">
                <img src={img.url} alt={img.name} title={img.name} />
                <button type="button" className="att-x over" aria-label={`Remove ${img.name}`} onClick={() => removeImage(img.key)}>
                  <Icon name="x" />
                </button>
              </li>
            ))}
            {files.map((f) => (
              <li key={f.key} className={`att file${f.path === null ? ' busy' : ''}`}>
                <span className="att-name" title={f.name}>
                  {f.name}
                </span>
                <span className="att-meta">{f.path === null ? 'uploading…' : formatSize(f.size)}</span>
                <button type="button" className="att-x" aria-label={`Remove ${f.name}`} onClick={() => removeFile(f.key)}>
                  <Icon name="x" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={ta}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={agent.finished ? `Message ${c.name} to continue` : `Message ${c.name}…`}
          aria-label={`Message ${c.name}`}
          role={popup ? 'combobox' : undefined}
          aria-autocomplete={popup ? 'list' : undefined}
          aria-expanded={popup ? true : undefined}
          aria-controls={popup ? listId : undefined}
          aria-activedescendant={activeId}
          rows={1}
        />
        <div className="cbar">
          <span className="chips">
            {configChips([
              { key: 'model', label: 'Model', value: shortModel(c.model) },
              { key: 'effort', label: 'Effort', value: effortLabel(c.effort) },
              { key: 'mode', label: 'Token mode', value: TOKEN_MODES.find((m) => m.id === c.mode)?.word ?? c.mode },
            ]).map((chip, i) => (
              <Fragment key={chip.key}>
                {i > 0 && <span className="chip-dot">·</span>}
                <ChipMenu label={chip.label} value={chip.value} title={`Change ${chip.label.toLowerCase()} (applies from your next message)`}>
                  {(close) => (chip.key === 'model' ? <ModelMenu agent={agent} close={close} /> : chip.key === 'effort' ? <EffortMenu agent={agent} close={close} /> : <ModeMenu agent={agent} close={close} />)}
                </ChipMenu>
              </Fragment>
            ))}
          </span>
          <span className="cbar-r">
            {agent.status.paused && (
              <button type="button" className="btn" onClick={() => resumeOne(id)} title="Deliver the held messages and let the agent work again">
                Resume
              </button>
            )}
            <button type="button" className="cbtn" aria-label="Attach files or images" title="Attach files or images (you can also paste or drop them)" onClick={() => picker.current?.click()}>
              <Clip />
            </button>
            <input
              ref={picker}
              type="file"
              multiple
              hidden
              tabIndex={-1}
              onChange={(e) => {
                addFiles(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
            {showBoth && (
              <button type="button" className="send stop ghost" aria-label="Stop" title="Stop this agent's current work" onClick={() => void stop(id)}>
                <Icon name="stop" />
              </button>
            )}
            {showStopOnly ? (
              <button type="button" className="send stop" aria-label="Stop" title="Stop this agent's current work" onClick={() => void stop(id)}>
                <Icon name="stop" />
              </button>
            ) : (
              <button
                type="button"
                className="send"
                aria-label="Send"
                title={uploading ? 'Waiting for the upload to finish' : busy ? 'Send (it waits until the agent has finished its step)' : 'Send'}
                disabled={!hasContent || uploading || reviving}
                onClick={() => void submit()}
              >
                <Icon name="up" />
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
