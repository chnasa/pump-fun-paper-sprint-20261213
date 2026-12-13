// Entrypoint: hello -> batch -> orders, one reply per batch.
// The strategy itself lives in strategy.ts (Staircase Sentry).
import { runBot } from './vendor/makefun-bot.ts';
import { StaircaseSentry } from './strategy.ts';

const sentry = new StaircaseSentry();

await runBot({
  onBatch(state, batch) {
    return sentry.onBatch(state, batch);
  },
});
