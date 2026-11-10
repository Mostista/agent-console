/** The message of a thrown value, for toasts and inline errors. */
export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
