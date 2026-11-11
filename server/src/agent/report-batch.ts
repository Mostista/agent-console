/**
 * Setting reportBatch: a worker's report is held while its siblings are still working, and the held reports reach the parent
 * together in one message (one parent turn instead of one per report). Pure: the manager owns the timers and the delivery.
 */

/** The longest a report waits for its siblings before it is delivered anyway. */
export const REPORT_HOLD_MS = 120_000;

export interface HeldReport {
  childId: string;
  childName: string;
  /** What the parent reads (the `[result from <name>]` message, without the roster line). */
  message: string;
  /** What the worker wrote (the message log and the console hook). */
  logText: string;
  failed: boolean;
  heldAt: number;
}

/** The reports held per parent, in arrival order. */
export class ReportBatcher {
  private readonly byParent = new Map<string, HeldReport[]>();

  hold(parentId: string, r: HeldReport): void {
    const list = this.byParent.get(parentId);
    if (list) list.push(r);
    else this.byParent.set(parentId, [r]);
  }

  held(parentId: string): readonly HeldReport[] {
    return this.byParent.get(parentId) ?? [];
  }

  /** The held reports in arrival order; the parent has none held afterwards. */
  take(parentId: string): HeldReport[] {
    const list = this.byParent.get(parentId) ?? [];
    this.byParent.delete(parentId);
    return list;
  }

  /** Same as take: the caller does not deliver them. */
  drop(parentId: string): HeldReport[] {
    return this.take(parentId);
  }

  /** When the first held report arrived, or null when nothing is held. */
  oldest(parentId: string): number | null {
    return this.byParent.get(parentId)?.[0]?.heldAt ?? null;
  }

  parents(): string[] {
    return [...this.byParent.keys()];
  }
}

/**
 * Hold this report? Only with the setting on, for a result (never a failure notice), while another worker of the same parent
 * still owes a result, and while the oldest held report has waited less than REPORT_HOLD_MS.
 */
export function shouldHold(input: { enabled: boolean; failed: boolean; othersWorking: number; oldestHeldAt: number | null; now: number }): boolean {
  if (!input.enabled || input.failed || input.othersWorking < 1) return false;
  return input.oldestHeldAt === null || input.now - input.oldestHeldAt < REPORT_HOLD_MS;
}

/** The reports' messages joined by a blank line, then the roster on its own line when there is one. */
export function joinReports(reports: readonly HeldReport[], roster: string): string {
  const body = reports.map((r) => r.message).join('\n\n');
  return roster === '' ? body : `${body}\n${roster}`;
}
