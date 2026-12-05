import type { IncreasePositionQuote } from "../clients/PerpsClient.ts";
import { NumberConverter } from "./NumberConverter.ts";

export type LadderQuote = Pick<
  IncreasePositionQuote,
  | "averagePriceUsd"
  | "collateralUsdDelta"
  | "liquidationPriceUsd"
  | "openFeeUsd"
  | "outstandingBorrowFeeUsd"
  | "positionCollateralUsd"
  | "positionSizeUsd"
  | "priceImpactFeeUsd"
  | "sizeUsdDelta"
>;

export type LadderLeg = {
  triggerPriceUsd: number;
  amount: string;
  // The API's quote for this leg alone (current position plus this leg).
  quote: LadderQuote;
  // From leg 2 on: the API's quote for one order with the combined size and
  // deposits of legs 1..n. Only its implied margin is used: the close
  // price-impact part of the margin grows with position size. Leg 1 uses its
  // own quote.
  marginQuote?: LadderQuote;
};

export type LadderPosition = {
  liquidationPriceUsd: number;
};

export type LadderRow = {
  leg: number;
  triggerPriceUsd: number;
  amount: number;
  sizeUsd: number;
  quotedLiquidationPriceUsd: number;
  positionSizeUsd: number;
  entryPriceUsd: number;
  leverage: number;
  liquidationPriceUsd: number;
  liquidationDistancePct: number;
  // The next trigger is at, past, or within NEAR_LIQUIDATION of this row's
  // liquidation price.
  nextLegPastLiquidation: boolean | null;
  // False when, on a price path that moves straight through the triggers,
  // the position is liquidated before this leg's trigger (the existing
  // position for leg 1, the position after the earlier legs from then on).
  // The row then assumes the position survived. Jupiter does not guarantee
  // the order of a limit fill and a liquidation at nearly the same price, so
  // a trigger within NEAR_LIQUIDATION counts too.
  reachable: boolean;
};

// 0.1% of price: covers rounding and the borrow fees that accrue between
// fills, which this preview leaves out.
export const NEAR_LIQUIDATION = 0.001;

type Side = "long" | "short";

const QUOTE_FIELDS = [
  "averagePriceUsd",
  "collateralUsdDelta",
  "liquidationPriceUsd",
  "openFeeUsd",
  "outstandingBorrowFeeUsd",
  "positionCollateralUsd",
  "positionSizeUsd",
  "priceImpactFeeUsd",
  "sizeUsdDelta",
] as const;

// Divided by, so zero is as invalid as a malformed value.
const POSITIVE_FIELDS = [
  "averagePriceUsd",
  "positionCollateralUsd",
  "positionSizeUsd",
  "sizeUsdDelta",
] as const;

const round = (n: number, decimals: number) => Number(n.toFixed(decimals));

// A limit order quote from the perps API covers the wallet's current position
// plus that one order; it ignores the wallet's other pending orders. A ladder
// fills into one position, so the combined state is rebuilt here: sizes and
// net collateral add up, entry is the token-weighted average, and the
// liquidation price uses the margin the API implies for the combined size.
//
// Borrow fees: a quote's positionCollateralUsd is already net of the
// position's outstanding borrow fee, and that fee is settled out of
// collateral at the first fill. The quote's liquidationPriceUsd subtracts it
// again, scaled by combined size over current size; margin() undoes that, and
// the rows do not subtract it again. On a wallet without a position there is
// no fee, and leg 1 is the API's quote exactly.
export class PerpsLadder {
  // Triggers in the order the market reaches them: falling for a long,
  // rising for a short.
  public static fillOrder(triggers: number[], side: Side): number[] {
    if (triggers.length === 0) {
      throw new Error("--legs needs at least one trigger price.");
    }
    for (const t of triggers) {
      if (!Number.isFinite(t) || t <= 0) {
        throw new Error(`Invalid trigger price in --legs: ${t}`);
      }
      if (Number(t.toFixed(6)) !== t) {
        throw new Error(
          `Trigger price in --legs has more than 6 decimals: ${t}`
        );
      }
    }
    if (new Set(triggers).size !== triggers.length) {
      throw new Error("--legs has duplicate trigger prices.");
    }
    return [...triggers].sort((a, b) => (side === "long" ? b - a : a - b));
  }

  // Leg i deposits amount * multiplier^i, in input token units.
  public static legAmounts(
    amount: string,
    multiplier: number,
    count: number,
    decimals: number
  ): string[] {
    const base = Number(amount);
    if (!Number.isFinite(base) || base <= 0) {
      throw new Error("--amount must be a positive number.");
    }
    if (!Number.isFinite(multiplier) || multiplier <= 0) {
      throw new Error("--multiplier must be a positive number.");
    }
    return Array.from({ length: count }, (_, i) =>
      (base * multiplier ** i).toFixed(decimals)
    );
  }

  public static validate(quote: LadderQuote): void {
    for (const field of QUOTE_FIELDS) {
      if (!/^\d+$/.test(String(quote[field]))) {
        throw new Error(
          `Perps API returned an invalid ${field} in the limit order quote: ${quote[field]}`
        );
      }
    }
    for (const field of POSITIVE_FIELDS) {
      if (BigInt(quote[field]) === 0n) {
        throw new Error(
          `Perps API returned a zero ${field} in the limit order quote.`
        );
      }
    }
  }

  // Collateral left, as a fraction of size, when the position is liquidated
  // (close fee plus maintenance margin), implied by a quote.
  public static margin(quote: LadderQuote, side: Side): number {
    const usd = NumberConverter.fromMicroUsd.bind(NumberConverter);
    const size = usd(quote.positionSizeUsd);
    const currentSize = size - usd(quote.sizeUsdDelta);
    const entry = usd(quote.averagePriceUsd);
    const liq = usd(quote.liquidationPriceUsd);
    if (liq === 0) {
      throw new Error(
        "The limit order quote has no liquidation price, so the ladder can't infer the margin."
      );
    }
    const quotedBorrowFee =
      currentSize > 0
        ? (usd(quote.outstandingBorrowFeeUsd) * size) / currentSize
        : 0;
    const collateral = usd(quote.positionCollateralUsd) - quotedBorrowFee;
    const move = side === "long" ? 1 - liq / entry : liq / entry - 1;
    return (collateral - size * move) / size;
  }

  public static liquidationPrice(p: {
    side: Side;
    entry: number;
    size: number;
    collateral: number;
    margin: number;
  }): number {
    const room = (p.collateral - p.margin * p.size) / p.size;
    return Math.max(0, p.entry * (p.side === "long" ? 1 - room : 1 + room));
  }

  // Whether the market reaches `trigger` only after crossing `liq`, counting a
  // trigger within NEAR_LIQUIDATION of it.
  public static pastLiquidation(
    trigger: number,
    liq: number,
    side: Side
  ): boolean {
    return side === "long"
      ? trigger <= liq * (1 + NEAR_LIQUIDATION)
      : trigger >= liq * (1 - NEAR_LIQUIDATION);
  }

  // Without the NEAR_LIQUIDATION buffer: the market crosses `liq` before it
  // reaches `trigger`, or both at once.
  public static strictlyPastLiquidation(
    trigger: number,
    liq: number,
    side: Side
  ): boolean {
    return side === "long" ? trigger <= liq : trigger >= liq;
  }

  public static build(
    side: Side,
    legs: LadderLeg[],
    existing: LadderPosition | null = null
  ): LadderRow[] {
    if (legs.length === 0) {
      return [];
    }
    legs.forEach((l, i) => {
      this.validate(l.quote);
      if (i > 0) {
        if (!l.marginQuote) {
          throw new Error(`Leg ${i + 1} has no combined-size margin quote.`);
        }
        this.validate(l.marginQuote);
      }
    });
    const usd = NumberConverter.fromMicroUsd.bind(NumberConverter);

    // Leg 1's quote is the current position plus leg 1.
    const first = legs[0]!.quote;
    let size = usd(first.positionSizeUsd);
    let collateral = usd(first.positionCollateralUsd);
    let tokens = size / usd(first.averagePriceUsd);
    let reachable =
      existing === null ||
      !this.pastLiquidation(
        legs[0]!.triggerPriceUsd,
        existing.liquidationPriceUsd,
        side
      );

    return legs.map((leg, i) => {
      const q = leg.quote;
      if (i > 0) {
        const legSize = usd(q.sizeUsdDelta);
        size += legSize;
        collateral +=
          usd(q.collateralUsdDelta) -
          usd(q.openFeeUsd) -
          usd(q.priceImpactFeeUsd);
        tokens += legSize / leg.triggerPriceUsd;
      }
      const entry = size / tokens;
      const liq = this.liquidationPrice({
        side,
        entry,
        size,
        collateral,
        margin: this.margin(i === 0 ? q : leg.marginQuote!, side),
      });
      const next = legs[i + 1]?.triggerPriceUsd;
      const nextLegPastLiquidation =
        next === undefined ? null : this.pastLiquidation(next, liq, side);
      const row = {
        leg: i + 1,
        triggerPriceUsd: leg.triggerPriceUsd,
        amount: Number(leg.amount),
        sizeUsd: usd(q.sizeUsdDelta),
        quotedLiquidationPriceUsd: usd(q.liquidationPriceUsd),
        positionSizeUsd: round(size, 6),
        entryPriceUsd: round(entry, 6),
        // Truncated, as the API reports leverage.
        leverage: Math.floor((size / collateral) * 100) / 100,
        liquidationPriceUsd: round(liq, 6),
        liquidationDistancePct: round((liq / leg.triggerPriceUsd - 1) * 100, 2),
        nextLegPastLiquidation,
        reachable,
      };
      reachable = reachable && !nextLegPastLiquidation;
      return row;
    });
  }
}
