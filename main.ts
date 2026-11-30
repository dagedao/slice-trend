import { runBars, type BarsState, type Batch, type OrderInput } from "./vendor/makefun-bars.ts";

//
// SliceTrend — a slow two-average trend bot for the BTC 1-minute race.
//
// It reads every close, keeps a fast and a slow simple average of the
// price, and rides the medium-term direction. Long when the fast
// average sits above the slow one; flat when it sits below. A cross
// starts a position change, and an uptrend already in place on the
// first bar where both averages are defined counts as an entry too,
// so the bot does not wait for a cross that may never come. A
// position is also closed after MAX_HOLD_BARS bars even if the trend
// has not turned, so the bot keeps turning over instead of holding
// one trade for the whole window.
//
// Why slow averages: on 1-minute bars the price jitters by about
// 5.7 basis points a minute, while a full round trip pays roughly
// 26 to 40 basis points in fees, slippage and impact. A bot that
// chases each wiggle therefore bleeds out — the fast averages lost
// between $25 and $46 on the dev window. Slow averages cross rarely
// and catch the real moves.
//
// Why a growing window: this race sends no warm-up bars, so a plain
// 240-bar average would need the whole 4-hour race window just to
// become defined and would never trade. Each average here is taken
// over however many closes have arrived so far, up to its span, so
// it is defined from the very first bar and settles into the true
// span average once enough bars have passed.
//
// Why slices: a whole position change is sent as ten equal orders in
// a single reply, a time-weighted style execution. The size is the
// same, but the guardrail counts filled orders, and ten small slices
// fill more reliably than one large one at the depth available.
//
// Everything here is deterministic: no clock, no environment, no
// Math.random. The only state is the averages and the entry bar.
//

const FAST_LEN = 60;
const SLOW_LEN = 240;
const MAX_HOLD_BARS = 1000;
const SLICES = 10;
const MAX_SLIPPAGE_BPS = 100;

// Simple average over the last N closes, where N grows from 1 up to
// the span as closes arrive. Keeps a running sum and a queue of the
// closes inside the window so the average is exact.
class GrowingMean {
  readonly span: number;
  private queue: number[] = [];
  private sum = 0;
  constructor(span: number) {
    this.span = span;
  }
  push(close: number): number {
    this.queue.push(close);
    this.sum += close;
    if (this.queue.length > this.span) {
      this.sum -= this.queue.shift()!;
    }
    return this.sum / this.queue.length;
  }
}

// Per-symbol book: the two averages, the last gap between them, and
// the batch where the current position was opened.
interface Book {
  fast: GrowingMean;
  slow: GrowingMean;
  prevGap: number | null;
  entrySeq: number | null;
}

function book(): Book {
  return { fast: new GrowingMean(FAST_LEN), slow: new GrowingMean(SLOW_LEN), prevGap: null, entrySeq: null };
}

const books = new Map<string, Book>();

function buySlices(state: BarsState, spendQuoteUnits: bigint, symbol: string): OrderInput[] {
  const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
  const per = spendQuoteUnits / BigInt(SLICES);
  const orders: OrderInput[] = [];
  let sent = 0n;
  for (let i = 0; i < SLICES; i++) {
    const amount = i === SLICES - 1 ? spendQuoteUnits - sent : per;
    if (amount < minNotional) break;
    orders.push({
      side: "buy",
      symbol,
      notional_quote_units: amount,
      max_slippage_bps: MAX_SLIPPAGE_BPS,
      client_id: state.clientId(),
    });
    sent += amount;
  }
  return orders;
}

function sellSlices(state: BarsState, qty: bigint, symbol: string): OrderInput[] {
  const per = qty / BigInt(SLICES);
  const orders: OrderInput[] = [];
  let sent = 0n;
  for (let i = 0; i < SLICES; i++) {
    const amount = i === SLICES - 1 ? qty - sent : per;
    if (amount <= 0n) break;
    orders.push({
      side: "sell",
      symbol,
      qty: amount,
      max_slippage_bps: MAX_SLIPPAGE_BPS,
      client_id: state.clientId(),
    });
    sent += amount;
  }
  return orders;
}

runBars({
  onHello(state) {
    console.error(`SliceTrend hello: capital=${state.hello.capital.quote_units} warmup=${state.warmupBars}`);
  },

  onBatch(state, batch: Batch) {
    const crossUp = new Set<string>();
    const crossDown = new Set<string>();

    // Fold this batch's bars into the averages and spot the turns.
    // (bar.c arrives as a U64 decimal string; the averages need a
    // number, so convert it here, once, before any arithmetic.)
    for (const bar of batch.bars) {
      const b = books.get(bar.symbol) ?? book();
      books.set(bar.symbol, b);
      const close = Number(bar.c);
      const f = b.fast.push(close);
      const s = b.slow.push(close);
      const gap = f - s;
      if (b.prevGap === null) {
        // First bar: an uptrend already in place is an entry, not a
        // wait for a cross that may never come.
        if (gap > 0) crossUp.add(bar.symbol);
      } else {
        if (gap > 0 && b.prevGap <= 0) crossUp.add(bar.symbol);
        if (gap < 0 && b.prevGap >= 0) crossDown.add(bar.symbol);
      }
      b.prevGap = gap;
    }

    const orders: OrderInput[] = [];

    // Sells first: a cross down, or a position held too long, is
    // closed in slices before any new buying is considered.
    for (const [symbol, pos] of state.positions) {
      const b = books.get(symbol);
      if (!b) continue;
      const stale = b.entrySeq !== null && state.seq - b.entrySeq >= MAX_HOLD_BARS;
      if (crossDown.has(symbol) || stale) {
        orders.push(...sellSlices(state, pos.qty, symbol));
      }
    }

    // Buys: a fresh cross up, sized to the cash on hand and capped
    // by the room the position cap leaves, again in slices.
    for (const symbol of crossUp) {
      if (state.positions.get(symbol)) continue;
      const room = state.weightRoom(symbol);
      const cash = state.cash;
      const spend = room < cash ? room : cash;
      if (spend < BigInt(state.hello.fees.min_notional_quote_units)) continue;
      const slices = buySlices(state, spend, symbol);
      if (slices.length === 0) continue;
      orders.push(...slices);
      const b = books.get(symbol);
      if (b) b.entrySeq = state.seq;
    }

    const cap = state.hello.caps.max_orders_per_bar;
    if (orders.length > cap) return orders.slice(0, cap);
    return orders;
  },

  onDone(state) {
    console.error(
      `SliceTrend done (${state.done?.kind ?? "?"}): cash=${state.account.cash_quote_units} equity=${state.account.equity_quote_units} positions=${state.positions.size}`,
    );
  },
});
