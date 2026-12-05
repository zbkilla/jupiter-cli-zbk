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
  quote: LadderQuote;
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
  nextLegPastLiquidation: boolean | null;
  // False once an earlier leg's liquidation price was crossed before this
  // leg's trigger: the position is gone and this row is hypothetical.
  reachable: boolean;
};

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

const round = (n: number, decimals: number) => Number(n.toFixed(decimals));

// A limit order quote from the perps API covers the wallet's current position
// plus that one order; it ignores the wallet's other pending orders. A ladder
// fills into one position, so after the first leg the combined state is
// rebuilt here: sizes and net collateral add up, entry is the token-weighted
// average, and the liquidation price uses the margin implied by the first
// leg's quote, so leg 1 matches the API exactly.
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
  }

  // Collateral left, as a fraction of size, when the position is liquidated
  // (close fee plus maintenance margin), implied by a quote.
  public static margin(quote: LadderQuote, side: Side): number {
    const size = NumberConverter.fromMicroUsd(quote.positionSizeUsd);
    const entry = NumberConverter.fromMicroUsd(quote.averagePriceUsd);
    const liq = NumberConverter.fromMicroUsd(quote.liquidationPriceUsd);
    const collateral =
      NumberConverter.fromMicroUsd(quote.positionCollateralUsd) -
      NumberConverter.fromMicroUsd(quote.outstandingBorrowFeeUsd);
    const move = side === "long" ? 1 - liq / entry : liq / entry - 1;
    return (collateral - size * move) / size;
  }

  public static liquidationPrice(p: {
    side: Side;
    entry: number;
    size: number;
    collateral: number;
    borrowFee: number;
    margin: number;
  }): number {
    const room = (p.collateral - p.borrowFee - p.margin * p.size) / p.size;
    return Math.max(0, p.entry * (p.side === "long" ? 1 - room : 1 + room));
  }

  public static build(side: Side, legs: LadderLeg[]): LadderRow[] {
    if (legs.length === 0) {
      return [];
    }
    legs.forEach((l) => this.validate(l.quote));
    const usd = NumberConverter.fromMicroUsd.bind(NumberConverter);

    const first = legs[0]!.quote;
    const margin = this.margin(first, side);
    const borrowFee = usd(first.outstandingBorrowFeeUsd);
    let size = usd(first.positionSizeUsd);
    let collateral = usd(first.positionCollateralUsd);
    let tokens = size / usd(first.averagePriceUsd);
    let reachable = true;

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
      const liq =
        i === 0
          ? usd(q.liquidationPriceUsd)
          : this.liquidationPrice({
              side,
              entry,
              size,
              collateral,
              borrowFee,
              margin,
            });
      const next = legs[i + 1]?.triggerPriceUsd;
      const nextLegPastLiquidation =
        next === undefined ? null : side === "long" ? next <= liq : next >= liq;
      const row = {
        leg: i + 1,
        triggerPriceUsd: leg.triggerPriceUsd,
        amount: Number(leg.amount),
        sizeUsd: usd(q.sizeUsdDelta),
        quotedLiquidationPriceUsd: usd(q.liquidationPriceUsd),
        positionSizeUsd: round(size, 6),
        entryPriceUsd: round(entry, 6),
        leverage: round(size / collateral, 2),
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
