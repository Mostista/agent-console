/**
 * The ONE list of models the console offers. Every id was verified with a live probe on CLI 2.1.285
 * (2026-10-30): `claude -p "Reply with just OK" --model <id>` succeeded and `modelUsage` named that model.
 *
 * Context windows, list prices and fast-mode support come from the official docs (model-config, models
 * overview, pricing, fast mode), NOT from the CLI (it reports 200K for Haiku 5.5, whose real window is 1M).
 * This table is also the console's own price table: never trust `total_cost_usd` for cost.
 */

export type ModelFamily = 'fable' | 'opus' | 'sonnet' | 'haiku';

/** USD per million tokens. */
export interface ModelPrices {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
}

export interface ModelInfo {
  /** Explicit model id as passed to `--model`. */
  id: string;
  label: string;
  family: ModelFamily;
  /** 5.5, 4.6, ... */
  generation: number;
  /** The current family (shown under "Current"); everything else is "Older". */
  current: boolean;
  /** Tokens. */
  contextWindow: number;
  price: ModelPrices;
  /** Requests whose prompt is longer than `above` tokens pay these prices instead (Haiku 5.5 only). */
  longContext?: { above: number; price: ModelPrices };
  supportsFastMode: boolean;
  /** Fast mode list price per MTok (input / output), when supported. Cache multipliers stack on top. */
  fastPrice?: { input: number; output: number };
}

/** Builds prices from the base input/output rates and the family's cache multipliers (docs: 1.25x / 2x writes). */
function prices(input: number, output: number, cacheRead: number): ModelPrices {
  return { input, output, cacheWrite5m: round(input * 1.25), cacheWrite1h: round(input * 2), cacheRead };
}
const round = (n: number) => Math.round(n * 1e6) / 1e6;

const M1 = 1_000_000;
const K200 = 200_000;

export const MODELS: readonly ModelInfo[] = [
  // ---- current family ----
  { id: 'claude-fable-5-1', label: 'Fable 5.1', family: 'fable', generation: 5.1, current: true, contextWindow: M1, price: prices(10, 50, 0.25), supportsFastMode: false },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', family: 'opus', generation: 5.5, current: true, contextWindow: M1, price: prices(4, 20, 0.2), supportsFastMode: true, fastPrice: { input: 8, output: 40 } },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', family: 'sonnet', generation: 5.5, current: true, contextWindow: M1, price: prices(2, 10, 0.1), supportsFastMode: false },
  {
    id: 'claude-haiku-5-5', label: 'Haiku 5.5', family: 'haiku', generation: 5.5, current: true, contextWindow: M1,
    price: prices(0.1, 0.5, 0.01),
    longContext: { above: 100_000, price: prices(0.5, 2.5, 0.05) },
    supportsFastMode: false,
  },
  // ---- older generations that are still available ----
  { id: 'claude-fable-5', label: 'Fable 5', family: 'fable', generation: 5, current: false, contextWindow: M1, price: prices(10, 50, 1), supportsFastMode: false },
  { id: 'claude-opus-5', label: 'Opus 5', family: 'opus', generation: 5, current: false, contextWindow: M1, price: prices(5, 25, 0.5), supportsFastMode: true, fastPrice: { input: 10, output: 50 } },
  { id: 'claude-opus-4-8', label: 'Opus 4.8', family: 'opus', generation: 4.8, current: false, contextWindow: M1, price: prices(5, 25, 0.5), supportsFastMode: true, fastPrice: { input: 10, output: 50 } },
  { id: 'claude-opus-4-7', label: 'Opus 4.7', family: 'opus', generation: 4.7, current: false, contextWindow: M1, price: prices(5, 25, 0.5), supportsFastMode: false },
  { id: 'claude-opus-4-6', label: 'Opus 4.6', family: 'opus', generation: 4.6, current: false, contextWindow: K200, price: prices(5, 25, 0.5), supportsFastMode: false },
  { id: 'claude-opus-4-5-20251101', label: 'Opus 4.5', family: 'opus', generation: 4.5, current: false, contextWindow: K200, price: prices(5, 25, 0.5), supportsFastMode: false },
  { id: 'claude-sonnet-5', label: 'Sonnet 5', family: 'sonnet', generation: 5, current: false, contextWindow: M1, price: prices(2, 10, 0.2), supportsFastMode: false },
  { id: 'claude-sonnet-4-6', label: 'Sonnet 4.6', family: 'sonnet', generation: 4.6, current: false, contextWindow: K200, price: prices(3, 15, 0.3), supportsFastMode: false },
  // Deprecated: retires 2026-11-30 (docs: model-deprecations).
  { id: 'claude-sonnet-4-5-20250929', label: 'Sonnet 4.5', family: 'sonnet', generation: 4.5, current: false, contextWindow: K200, price: prices(3, 15, 0.3), supportsFastMode: false },
  { id: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5', family: 'haiku', generation: 4.5, current: false, contextWindow: K200, price: prices(1, 5, 0.1), supportsFastMode: false },
];

export function findModel(id: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === id);
}

export function modelLabel(id: string): string {
  return findModel(id)?.label ?? id;
}

export function supportsFastMode(id: string): boolean {
  return findModel(id)?.supportsFastMode ?? false;
}

export const CURRENT_MODELS: readonly ModelInfo[] = MODELS.filter((m) => m.current);
export const OLDER_MODELS: readonly ModelInfo[] = MODELS.filter((m) => !m.current);
