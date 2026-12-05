import { describe, expect, test } from "bun:test";

import { PerpsLadder, type LadderQuote } from "./PerpsLadder.ts";

// Live quotes from POST perps-api.jup.ag/v2/orders/limit, 2026-12-05, for a
// wallet with no SOL position: SOL long, 10x, USDC collateral.
const FRESH_55: LadderQuote = {
  averagePriceUsd: "55000000",
  collateralUsdDelta: "11000000",
  liquidationPriceUsd: "49648229",
  openFeeUsd: "65538",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "10923539",
  positionSizeUsd: "109230000",
  priceImpactFeeUsd: "10923",
  sizeUsdDelta: "109230000",
};
const FRESH_53: LadderQuote = {
  averagePriceUsd: "53000000",
  collateralUsdDelta: "14300000",
  liquidationPriceUsd: "47842839",
  openFeeUsd: "85200",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "14200600",
  positionSizeUsd: "141999000",
  priceImpactFeeUsd: "14200",
  sizeUsdDelta: "141999000",
};
// Same wallet, SOL short at $60, 5x.
const FRESH_SHORT_60: LadderQuote = {
  averagePriceUsd: "60000000",
  collateralUsdDelta: "10997251",
  liquidationPriceUsd: "71838149",
  openFeeUsd: "32876",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "10958895",
  positionSizeUsd: "54793800",
  priceImpactFeeUsd: "5480",
  sizeUsdDelta: "54793800",
};

const FRESH_SHORT_62: LadderQuote = {
  averagePriceUsd: "62000000",
  collateralUsdDelta: "10997522",
  liquidationPriceUsd: "74232753",
  openFeeUsd: "32877",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "10959165",
  positionSizeUsd: "54795150",
  priceImpactFeeUsd: "5480",
  sizeUsdDelta: "54795150",
};

// A leaderboard wallet's 9.79x ETH long, read together with the API's quote
// for adding an ETH long limit order at $1,300 (100 USDC, 5x) to it. The API
// merges that one order with the position, so its answer checks the merge.
const ETH_POSITION = {
  sizeUsd: 24298.629506,
  collateralUsd: 2480.113747,
  entryPriceUsd: 1356.580961,
  borrowFeesUsd: 1.047223,
};
const ETH_ADD_1300: LadderQuote = {
  averagePriceUsd: "1355407818",
  collateralUsdDelta: "100000004",
  liquidationPriceUsd: "1218142072",
  openFeeUsd: "295808",
  outstandingBorrowFeeUsd: "1047223",
  positionCollateralUsd: "2578721418",
  positionSizeUsd: "24791643406",
  priceImpactFeeUsd: "49302",
  sizeUsdDelta: "493013900",
};

describe("PerpsLadder.margin", () => {
  test("is 0.27% of size on fresh long and short quotes", () => {
    expect(PerpsLadder.margin(FRESH_55, "long")).toBeCloseTo(0.0027, 6);
    expect(PerpsLadder.margin(FRESH_53, "long")).toBeCloseTo(0.0027, 6);
    expect(PerpsLadder.margin(FRESH_SHORT_60, "short")).toBeCloseTo(0.0027, 6);
  });
});

describe("PerpsLadder.build", () => {
  test("a second leg added to an existing position matches the API's merged quote", () => {
    // Treat the position as leg 1, built from a fresh-quote margin, and add
    // the $1,300 order as leg 2 from its own fields.
    const margin = PerpsLadder.margin(FRESH_55, "long");
    const size = ETH_POSITION.sizeUsd + 493.0139;
    const tokens =
      ETH_POSITION.sizeUsd / ETH_POSITION.entryPriceUsd + 493.0139 / 1300;
    const collateral =
      ETH_POSITION.collateralUsd -
      ETH_POSITION.borrowFeesUsd +
      (100.000004 - 0.295808 - 0.049302);
    expect(collateral).toBeCloseTo(2578.721418, 6);
    expect(size / tokens).toBeCloseTo(1355.407818, 4);
    const liq = PerpsLadder.liquidationPrice({
      side: "long",
      entry: size / tokens,
      size,
      collateral,
      borrowFee: ETH_POSITION.borrowFeesUsd,
      margin,
    });
    // API: 1218.142072. Within a cent on a $1,218 price.
    expect(Math.abs(liq - 1218.142072)).toBeLessThan(0.01);
  });

  test("leg 1 is the API quote; leg 2 is the merged position", () => {
    const rows = PerpsLadder.build("long", [
      { triggerPriceUsd: 55, amount: "11.000000", quote: FRESH_55 },
      { triggerPriceUsd: 53, amount: "14.300000", quote: FRESH_53 },
    ]);
    expect(rows[0]).toEqual({
      leg: 1,
      triggerPriceUsd: 55,
      amount: 11,
      sizeUsd: 109.23,
      quotedLiquidationPriceUsd: 49.648229,
      positionSizeUsd: 109.23,
      entryPriceUsd: 55,
      leverage: 10,
      liquidationPriceUsd: 49.648229,
      liquidationDistancePct: -9.73,
      nextLegPastLiquidation: false,
      reachable: true,
    });
    const leg2 = rows[1]!;
    expect(leg2.positionSizeUsd).toBe(251.229);
    // Token-weighted entry: 251.229 / (109.23/55 + 141.999/53).
    expect(leg2.entryPriceUsd).toBeCloseTo(53.851, 3);
    expect(leg2.leverage).toBe(10);
    // The merged position liquidates higher than leg 2's own quote says.
    expect(leg2.quotedLiquidationPriceUsd).toBe(47.842839);
    expect(leg2.liquidationPriceUsd).toBeCloseTo(48.611, 3);
    expect(leg2.nextLegPastLiquidation).toBeNull();
    expect(leg2.reachable).toBe(true);
  });

  test("a short ladder's merged liquidation rises with the blended entry", () => {
    const rows = PerpsLadder.build("short", [
      { triggerPriceUsd: 60, amount: "11", quote: FRESH_SHORT_60 },
      { triggerPriceUsd: 62, amount: "11", quote: FRESH_SHORT_62 },
    ]);
    const leg2 = rows[1]!;
    // 109.58895 / (54.7938/60 + 54.79515/62)
    expect(leg2.entryPriceUsd).toBeCloseTo(60.98362, 4);
    // entry * (1 + (collateral - 0.27% of size) / size)
    expect(leg2.liquidationPriceUsd).toBeCloseTo(73.01584, 4);
    expect(leg2.quotedLiquidationPriceUsd).toBe(74.232753);
    expect(leg2.liquidationDistancePct).toBe(17.77);
  });

  test("flags a leg that sits past the liquidation price of the legs before it", () => {
    const rows = PerpsLadder.build("long", [
      { triggerPriceUsd: 55, amount: "11", quote: FRESH_55 },
      { triggerPriceUsd: 49, amount: "11", quote: FRESH_53 },
    ]);
    expect(rows[0]!.nextLegPastLiquidation).toBe(true);
    expect(rows[0]!.reachable).toBe(true);
    expect(rows[1]!.reachable).toBe(false);
    const shortRows = PerpsLadder.build("short", [
      { triggerPriceUsd: 60, amount: "11", quote: FRESH_SHORT_60 },
      { triggerPriceUsd: 72, amount: "11", quote: FRESH_SHORT_60 },
    ]);
    expect(shortRows[0]!.liquidationPriceUsd).toBe(71.838149);
    expect(shortRows[0]!.nextLegPastLiquidation).toBe(true);
    expect(shortRows[1]!.reachable).toBe(false);
  });

  test("rejects a malformed quote field", () => {
    expect(() =>
      PerpsLadder.build("long", [
        {
          triggerPriceUsd: 55,
          amount: "11",
          quote: {
            ...FRESH_55,
            liquidationPriceUsd: null as unknown as string,
          },
        },
      ])
    ).toThrow("invalid liquidationPriceUsd");
  });
});

describe("PerpsLadder.fillOrder", () => {
  test("sorts falling for a long and rising for a short", () => {
    expect(PerpsLadder.fillOrder([51, 55, 53], "long")).toEqual([55, 53, 51]);
    expect(PerpsLadder.fillOrder([62, 60, 64], "short")).toEqual([60, 62, 64]);
  });

  test("rejects duplicates and non-positive prices", () => {
    expect(() => PerpsLadder.fillOrder([55, 55], "long")).toThrow("duplicate");
    expect(() => PerpsLadder.fillOrder([55, Number.NaN], "long")).toThrow(
      "Invalid trigger"
    );
    expect(() => PerpsLadder.fillOrder([0], "long")).toThrow("Invalid trigger");
  });
});

describe("PerpsLadder.legAmounts", () => {
  test("grows each leg by the multiplier, at the token's decimals", () => {
    expect(PerpsLadder.legAmounts("11", 1.3, 3, 6)).toEqual([
      "11.000000",
      "14.300000",
      "18.590000",
    ]);
    expect(PerpsLadder.legAmounts("0.2", 1, 2, 9)).toEqual([
      "0.200000000",
      "0.200000000",
    ]);
  });

  test("rejects a non-positive amount or multiplier", () => {
    expect(() => PerpsLadder.legAmounts("0", 1, 1, 6)).toThrow("--amount");
    expect(() => PerpsLadder.legAmounts("11", 0, 1, 6)).toThrow("--multiplier");
  });
});
