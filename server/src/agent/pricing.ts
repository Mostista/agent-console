/**
 * Prices the CLI gets wrong. The CLI's `costUSD` for claude-haiku-5-5 is priced like a bigger model (self-test, docs/evals/fable-self-test.md),
 * so for that model the cost is computed here from the token counts. Source: the `claude-api` skill reference (model table and Haiku 5.5
 * migration notes): $0.10 input / $0.50 output per million tokens for prompts up to 100K tokens ($0.50 / $2.50 above that); cache reads are
 * 0.1x the input rate, 5-minute cache writes 1.25x.
 *
 * `modelUsage` is cumulative over many requests, so the prompt-length card of each request is not known: the up-to-100K card is used for
 * everything (the console hands agents off at 100K by default, so prompts stay under it). Cache writes are priced at the 5-minute rate.
 */

export interface TokenCounts {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

interface PriceCard {
  /** USD per million tokens. */
  input: number;
  output: number;
}

const HAIKU_5_5: PriceCard = { input: 0.1, output: 0.5 };
const CACHE_READ = 0.1;
const CACHE_WRITE_5M = 1.25;

/** Models whose CLI figure is replaced by a computed one. Keyed by the model id prefix (the CLI may add a context suffix such as "[1m]"). */
const OVERRIDES: ReadonlyArray<{ prefix: string; card: PriceCard }> = [{ prefix: 'claude-haiku-5-5', card: HAIKU_5_5 }];

function cardFor(model: string): PriceCard | null {
  return OVERRIDES.find((o) => model.startsWith(o.prefix))?.card ?? null;
}

/** True when `model` is priced here instead of by the CLI. */
export function hasPriceOverride(model: string): boolean {
  return cardFor(model) !== null;
}

/** USD for the counts at the model's own prices, or null when the model is not overridden. */
export function computedCostUsd(model: string, counts: TokenCounts): number | null {
  const card = cardFor(model);
  if (!card) return null;
  const million = 1_000_000;
  return (
    (counts.inputTokens * card.input +
      counts.outputTokens * card.output +
      counts.cacheReadInputTokens * card.input * CACHE_READ +
      counts.cacheCreationInputTokens * card.input * CACHE_WRITE_5M) /
    million
  );
}
