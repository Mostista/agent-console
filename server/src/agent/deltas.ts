import type { TranscriptDelta } from '@console/shared';

/** Streamed deltas are sent to the browser in batches of about this many milliseconds (one frame per batch, not per delta). */
export const DELTA_COALESCE_MS = 40;

/** Joins runs of deltas that continue the same block (same message, block index and kind) into one delta. Order is kept. */
export function mergeDeltas(deltas: readonly TranscriptDelta[]): TranscriptDelta[] {
  const out: TranscriptDelta[] = [];
  for (const d of deltas) {
    const last = out[out.length - 1];
    if (last && last.messageId === d.messageId && last.blockIndex === d.blockIndex && last.kind === d.kind) {
      last.text += d.text;
    } else {
      out.push({ ...d });
    }
  }
  return out;
}

/**
 * Collects deltas per agent and hands them on as one array per agent, after `ms` (the timer starts with the first delta of a
 * batch) or at once on `flush`. Callers flush an agent before they broadcast anything that must not overtake its deltas
 * (the final transcript item, the end of a turn).
 */
export class DeltaBatcher {
  private readonly buffers = new Map<string, TranscriptDelta[]>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly emit: (agentId: string, deltas: TranscriptDelta[]) => void,
    private readonly ms: number = DELTA_COALESCE_MS,
  ) {}

  add(agentId: string, deltas: readonly TranscriptDelta[]): void {
    if (deltas.length === 0) return;
    const buf = this.buffers.get(agentId);
    if (buf) buf.push(...deltas);
    else this.buffers.set(agentId, [...deltas]);
    if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.flush();
      }, this.ms);
      this.timer.unref?.();
    }
  }

  /** Emits the buffered deltas of one agent, or of every agent when `agentId` is omitted. */
  flush(agentId?: string): void {
    const ids = agentId === undefined ? [...this.buffers.keys()] : this.buffers.has(agentId) ? [agentId] : [];
    for (const id of ids) {
      const buf = this.buffers.get(id)!;
      this.buffers.delete(id);
      this.emit(id, mergeDeltas(buf));
    }
    if (this.buffers.size === 0 && this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Drops what is buffered (the agent is gone) and stops the timer when nothing is left. */
  discard(agentId: string): void {
    this.buffers.delete(agentId);
    if (this.buffers.size === 0 && this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
