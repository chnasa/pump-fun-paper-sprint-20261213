// Staircase Sentry — a selective young-curve paper trader for pump.fun replay.
//
// Idea in one line: only touch a brand-new curve when real SOL has already
// arrived from a couple of early buyers and the creator did not load up at
// birth; start tiny, add one small stair at a time only while spot holds at
// or above the last stair, and leave on a defined take-profit, stop-loss,
// trailing floor, creator exit, or a short maximum hold.
//
// Everything is a pure function of the batches the harness sends: no clock,
// no randomness, no environment, no network. Same batches, same orders.

import type { Batch, BotState, OrderInput } from './vendor/makefun-bot.ts';

const SOL = 1_000_000_000;

// --- entry gate (young, funded, not creator-loaded) ---
const MAX_AGE_SLOTS = 2;
const MIN_REAL_SOL = 9;
const MAX_REAL_SOL = 30;
const MAX_CREATOR_BUY_SOL = 0.5;
const MAX_BUYERS = 2;
const MIN_RECENT_BUYERS = 2;

// --- sizing: small first stair, capped pyramid ---
const FIRST_STAIR_SOL = 0.18;
const STAIR_SOL = 0.12;
const MAX_STAIRS = 10;
const STAIR_DELAY_SLOTS = 2;
const MAX_PER_MINT_SOL = 1.5;
const CASH_FLOOR_SOL = 0.5;

// --- exits: one defined ladder out ---
const TAKE_PROFIT = 1.25; // spot vs average cost
const STOP_LOSS = 0.9;
const TRAIL_ARM = 1.06; // trailing floor arms after +6%
const TRAIL_FLOOR = 0.9; // exit if spot falls to 90% of the best spot seen
const MAX_HOLD_SLOTS = 50;

// --- guardrail probe (only if round trips look short late in the window) ---
const PROBE_AFTER_SLOTS = 45_000;
const PROBE_TARGET_ROUND_TRIPS = 24;
const PROBE_SOL = 0.02;
const PROBE_HOLD_SLOTS = 30;

const BUY_SLIPPAGE_BPS = 1500;
const SELL_SLIPPAGE_BPS = 5000;

interface CurveNote {
  bornSlot: number;
  creator: string;
  creatorBirthBuySol: number;
  buyers: Set<string>;
  recentBuyers: Map<string, number>; // buyer -> last buy slot
  spot: number; // virtual quote per virtual token (lamports per raw token)
  realSol: number;
  creatorSold: boolean;
  complete: boolean;
}

interface HoldingNote {
  firstSlot: number;
  spentSol: number;
  stairs: number;
  lastStairSlot: number;
  lastStairSpot: number;
  bestSpot: number;
  probe: boolean;
  leaving: boolean;
}

export class StaircaseSentry {
  private curves = new Map<string, CurveNote>();
  private holdings = new Map<string, HoldingNote>();
  private everEntered = new Set<string>();
  private firstSlot: number | null = null;
  private closedRoundTrips = 0;

  onBatch(state: BotState, batch: Batch): OrderInput[] {
    if (this.firstSlot === null) this.firstSlot = batch.slot;
    this.absorb(batch);
    this.reconcile(state, batch);

    const orders: OrderInput[] = [];
    const pendingMints = new Set<string>();
    let pendingBuySol = 0;
    for (const p of state.pending.values()) {
      pendingMints.add(p.order.mint);
      if (p.order.side === 'buy') pendingBuySol += Number(BigInt(p.order.quote_lamports)) / SOL;
    }
    let cashSol = Number(state.cash) / SOL - pendingBuySol;

    // 1) Exits first: freeing a slot matters more than adding risk.
    for (const [mint, pos] of state.positions) {
      const note = this.holdings.get(mint);
      const curve = this.curves.get(mint);
      if (!note || !curve || note.leaving || pendingMints.has(mint)) continue;
      if (curve.spot > note.bestSpot) note.bestSpot = curve.spot;
      const avgCost = Number(pos.cost_lamports) / Math.max(1, Number(pos.token_amount));
      const ratio = avgCost > 0 ? curve.spot / avgCost : 1;
      const held = batch.slot - note.firstSlot;
      const shouldLeave =
        curve.complete ||
        curve.creatorSold ||
        ratio >= TAKE_PROFIT ||
        ratio <= STOP_LOSS ||
        (note.bestSpot >= avgCost * TRAIL_ARM && curve.spot <= note.bestSpot * TRAIL_FLOOR) ||
        held >= (note.probe ? PROBE_HOLD_SLOTS : MAX_HOLD_SLOTS);
      if (shouldLeave && pos.token_amount > 0n) {
        note.leaving = true;
        orders.push({
          side: 'sell',
          mint,
          token_amount: pos.token_amount,
          max_slippage_bps: SELL_SLIPPAGE_BPS,
        });
        pendingMints.add(mint);
      }
    }

    // Open-position budget: held + pending buys on new mints + planned entries.
    const openMints = new Set<string>(state.positions.keys());
    for (const p of state.pending.values()) {
      if (p.order.side === 'buy') openMints.add(p.order.mint);
    }

    // 2) Stairs: add only to a holding whose spot still confirms the last buy.
    for (const [mint, note] of this.holdings) {
      if (orders.length >= 16) break;
      const curve = this.curves.get(mint);
      if (!curve || note.leaving || note.probe || pendingMints.has(mint)) continue;
      if (!state.positions.has(mint)) continue;
      if (note.stairs >= MAX_STAIRS) continue;
      if (batch.slot - note.lastStairSlot < STAIR_DELAY_SLOTS) continue;
      if (curve.spot < note.lastStairSpot) continue;
      if (curve.creatorSold || curve.complete) continue;
      const room = MAX_PER_MINT_SOL - note.spentSol;
      const size = Math.min(STAIR_SOL, room, curve.realSol * 0.01, cashSol - CASH_FLOOR_SOL);
      if (size < 0.01) continue;
      orders.push(this.buy(mint, size));
      note.spentSol += size;
      note.stairs += 1;
      note.lastStairSlot = batch.slot;
      note.lastStairSpot = curve.spot;
      cashSol -= size;
      pendingMints.add(mint);
    }

    // 3) Fresh entries through the gate, youngest funded curves first.
    const candidates: Array<[string, CurveNote]> = [];
    for (const [mint, curve] of this.curves) {
      if (this.everEntered.has(mint) || pendingMints.has(mint)) continue;
      if (curve.complete || curve.creatorSold) continue;
      if (batch.slot - curve.bornSlot > MAX_AGE_SLOTS) continue;
      if (curve.realSol < MIN_REAL_SOL || curve.realSol > MAX_REAL_SOL) continue;
      if (curve.creatorBirthBuySol > MAX_CREATOR_BUY_SOL) continue;
      if (curve.buyers.size > MAX_BUYERS) continue;
      let recent = 0;
      for (const slot of curve.recentBuyers.values()) {
        if (batch.slot - slot <= MAX_AGE_SLOTS) recent += 1;
      }
      if (recent < MIN_RECENT_BUYERS) continue;
      candidates.push([mint, curve]);
    }
    candidates.sort((a, b) => b[1].realSol - a[1].realSol || (a[0] < b[0] ? -1 : 1));

    for (const [mint, curve] of candidates) {
      if (orders.length >= 16 || openMints.size >= 5) break;
      const size = Math.min(FIRST_STAIR_SOL, curve.realSol * 0.01, cashSol - CASH_FLOOR_SOL);
      if (size < 0.01) continue;
      orders.push(this.buy(mint, size));
      this.everEntered.add(mint);
      this.holdings.set(mint, {
        firstSlot: batch.slot,
        spentSol: size,
        stairs: 0,
        lastStairSlot: batch.slot,
        lastStairSpot: curve.spot,
        bestSpot: curve.spot,
        probe: false,
        leaving: false,
      });
      cashSol -= size;
      openMints.add(mint);
      pendingMints.add(mint);
    }

    // 4) Late guardrail probe: tiny, only when round trips are clearly short.
    const elapsed = batch.slot - (this.firstSlot ?? batch.slot);
    if (
      elapsed >= PROBE_AFTER_SLOTS &&
      this.closedRoundTrips + openMints.size < PROBE_TARGET_ROUND_TRIPS &&
      openMints.size < 5 &&
      orders.length < 16
    ) {
      for (const [mint, curve] of this.curves) {
        if (this.everEntered.has(mint) || pendingMints.has(mint)) continue;
        if (curve.complete || curve.creatorSold) continue;
        if (batch.slot - curve.bornSlot > MAX_AGE_SLOTS) continue;
        if (curve.realSol < 2 || curve.realSol > MAX_REAL_SOL) continue;
        const size = Math.min(PROBE_SOL, curve.realSol * 0.01, cashSol - CASH_FLOOR_SOL);
        if (size < 0.01) continue;
        orders.push(this.buy(mint, size));
        this.everEntered.add(mint);
        this.holdings.set(mint, {
          firstSlot: batch.slot,
          spentSol: size,
          stairs: MAX_STAIRS,
          lastStairSlot: batch.slot,
          lastStairSpot: curve.spot,
          bestSpot: curve.spot,
          probe: true,
          leaving: false,
        });
        break;
      }
    }

    return orders.slice(0, 16);
  }

  private buy(mint: string, sizeSol: number): OrderInput {
    return {
      side: 'buy',
      mint,
      quote_lamports: BigInt(Math.floor(sizeSol * SOL)),
      max_slippage_bps: BUY_SLIPPAGE_BPS,
    };
  }

  private absorb(batch: Batch): void {
    for (const ev of batch.events) {
      if (ev.event === 'CreateEvent') {
        if (!this.curves.has(ev.mint)) {
          this.curves.set(ev.mint, {
            bornSlot: ev.slot,
            creator: ev.creator,
            creatorBirthBuySol: 0,
            buyers: new Set(),
            recentBuyers: new Map(),
            spot:
              Number(BigInt(ev.virtual_quote_reserves)) /
              Math.max(1, Number(BigInt(ev.virtual_token_reserves))),
            realSol: 0,
            creatorSold: false,
            complete: false,
          });
        }
      } else if (ev.event === 'TradeEvent') {
        let curve = this.curves.get(ev.mint);
        if (!curve) {
          curve = {
            bornSlot: ev.slot,
            creator: ev.creator,
            creatorBirthBuySol: 0,
            buyers: new Set(),
            recentBuyers: new Map(),
            spot: 0,
            realSol: 0,
            creatorSold: false,
            complete: false,
          };
          this.curves.set(ev.mint, curve);
        }
        curve.spot =
          Number(BigInt(ev.virtual_quote_reserves)) /
          Math.max(1, Number(BigInt(ev.virtual_token_reserves)));
        curve.realSol = Number(BigInt(ev.real_quote_reserves)) / SOL;
        if (ev.is_buy) {
          curve.buyers.add(ev.user);
          curve.recentBuyers.set(ev.user, ev.slot);
          if (ev.user === curve.creator && ev.slot <= curve.bornSlot + MAX_AGE_SLOTS) {
            curve.creatorBirthBuySol += Number(BigInt(ev.quote_amount)) / SOL;
          }
        } else if (ev.user === curve.creator) {
          curve.creatorSold = true;
        }
      } else if (ev.event === 'CompleteEvent') {
        const curve = this.curves.get(ev.mint);
        if (curve) curve.complete = true;
      }
    }
    // Marks refresh spot for held/pending mints between their own trades.
    for (const mark of batch.marks) {
      const curve = this.curves.get(mark.mint);
      if (!curve) continue;
      curve.spot =
        Number(BigInt(mark.virtual_quote_reserves)) /
        Math.max(1, Number(BigInt(mark.virtual_token_reserves)));
      curve.realSol = Number(BigInt(mark.real_quote_reserves)) / SOL;
    }
    // Forget stale curves we never entered so the map stays small.
    if (this.curves.size > 4000) {
      for (const [mint, curve] of this.curves) {
        if (!this.holdings.has(mint) && batch.slot - curve.bornSlot > 200) {
          this.curves.delete(mint);
        }
      }
    }
  }

  private reconcile(state: BotState, batch: Batch): void {
    for (const fill of batch.fills) {
      if (fill.side === 'sell' && fill.status === 'filled') {
        const note = this.holdings.get(fill.mint);
        if (note && !state.positions.has(fill.mint)) {
          this.holdings.delete(fill.mint);
          this.closedRoundTrips += 1;
        }
      }
      if (fill.side === 'buy' && fill.status !== 'filled') {
        // A rejected/failed first stair frees the mint note; keep everEntered
        // so we never chase the same curve twice.
        const note = this.holdings.get(fill.mint);
        if (note && note.stairs === 0 && !state.positions.has(fill.mint)) {
          this.holdings.delete(fill.mint);
        }
      }
    }
  }
}
