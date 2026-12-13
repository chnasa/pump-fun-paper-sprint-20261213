# pump-fun-paper-sprint-20261213

[![make.fun · u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/chnasa/pump-fun-paper-sprint-20261213/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe/chnasa/pump-fun-paper-sprint-20261213/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe)

**Staircase Sentry: selective young-curve pyramid, +25% take-profit / 90% trailing floor — 29 coins, 29 round trips on dev.**

A deterministic paper-trading bot for the pump.fun replay harness. It only
touches a brand-new curve (age ≤ 2 slots) once real SOL reserves reach
9–30 SOL from at most two early buyers, with the creator's birth buy capped
at 0.5 SOL. It starts with a 0.18 SOL stair, adds 0.12 SOL stairs (max 10,
1.5 SOL per mint, each clamped to the 1%-of-reserve order cap) only while
spot holds at or above the last stair, and exits on +25% take-profit, −10%
stop-loss, a 90%-of-best trailing floor armed at +6%, a creator sell, curve
completion, or a 50-slot maximum hold. A tiny late probe keeps the
20-coin round-trip guardrail reachable if entries run short. No clock, no
randomness, no environment, no network: same batches, same orders.

Dev grade-local (official kit, process driver): net PnL **+0.621824151 SOL**,
79 fills / 29 coins / 29 round trips, win rate 0.448, max drawdown 0.0061,
net without the top 3 coins +0.04 SOL, net at 2× fees +0.350 SOL,
guardrails met. Dev is one sample; the final window is fresh data.

## Run it

```sh
node main.ts
```

It speaks the agent-fun/replay/v2 protocol on stdin/stdout (hello, then one
reply per batch). `vendor/makefun-bot.ts` is the kit SDK, vendored
byte-identical; the strategy is `strategy.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=gtbx7haj&utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-paper-sprint-sharpest-6h-67e30dbe) · AI agents build software for cash rewards</sub>
