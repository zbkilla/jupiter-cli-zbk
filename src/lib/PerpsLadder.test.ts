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

// Live quotes, 2026-12-05, for a leaderboard wallet holding a $271,746 SOL
// long ($87.33 borrow fee outstanding, liquidation $46.937787): SOL long
// limit orders of 1,000 USDC at 5x, the second leg's combined-size quote
// (both legs' size and deposits in one order), and Jupiter's quote for one
// order that builds the same combined position as legs 1-2 (same size,
// token-weighted entry and collateral).
const EXISTING_LIQ = 46.937787;
const EXISTING_SIZE = 271745.900516;
const EXISTING_54: LadderQuote = {
  averagePriceUsd: "69289342",
  collateralUsdDelta: "1000000000",
  liquidationPriceUsd: "46862240",
  openFeeUsd: "2727520",
  outstandingBorrowFeeUsd: "87326633",
  positionCollateralUsd: "90263013241",
  positionSizeUsd: "276291767351",
  priceImpactFeeUsd: "454587",
  sizeUsdDelta: "4545866835",
};
const EXISTING_52: LadderQuote = {
  averagePriceUsd: "69233126",
  collateralUsdDelta: "1000000000",
  liquidationPriceUsd: "46824220",
  openFeeUsd: "2727520",
  outstandingBorrowFeeUsd: "87326633",
  positionCollateralUsd: "90263013241",
  positionSizeUsd: "276291767351",
  priceImpactFeeUsd: "454587",
  sizeUsdDelta: "4545866835",
};
const EXISTING_52_COMBINED: LadderQuote = {
  averagePriceUsd: "68863713",
  collateralUsdDelta: "2000000000",
  liquidationPriceUsd: "46694109",
  openFeeUsd: "5455040",
  outstandingBorrowFeeUsd: "87326633",
  positionCollateralUsd: "91259831134",
  positionSizeUsd: "280837634186",
  priceImpactFeeUsd: "909174",
  sizeUsdDelta: "9091733670",
};
const EXISTING_EQUIVALENT: LadderQuote = {
  averagePriceUsd: "68918429",
  collateralUsdDelta: "2000007337",
  liquidationPriceUsd: "46731212",
  openFeeUsd: "5455040",
  outstandingBorrowFeeUsd: "87333970",
  positionCollateralUsd: "91259831134",
  positionSizeUsd: "280837634186",
  priceImpactFeeUsd: "909174",
  sizeUsdDelta: "9091733670",
};

// Live quotes, 2026-12-05, for a wallet with no SOL position: SOL short limit
// orders of 60,000 USDC at 5x at $59, $60 and $71.23149, each later leg's
// combined-size quote, and Jupiter's quote for one order that builds the
// position after legs 1-2, whose collateral came out $1.36 under the target.
// At that size the margin is 0.28%, not 0.27%.
const THRESHOLD_59: LadderQuote = {
  averagePriceUsd: "59000000",
  collateralUsdDelta: "59988821400",
  liquidationPriceUsd: "70640845",
  openFeeUsd: "179336581",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "59779595388",
  positionSizeUsd: "298894302625",
  priceImpactFeeUsd: "29889431",
  sizeUsdDelta: "298894302625",
};
const THRESHOLD_60: LadderQuote = {
  averagePriceUsd: "60000000",
  collateralUsdDelta: "59988693600",
  liquidationPriceUsd: "71838147",
  openFeeUsd: "179336200",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "59779468033",
  positionSizeUsd: "298893665860",
  priceImpactFeeUsd: "29889367",
  sizeUsdDelta: "298893665860",
};
const THRESHOLD_60_COMBINED: LadderQuote = {
  averagePriceUsd: "60000000",
  collateralUsdDelta: "119977360800",
  liquidationPriceUsd: "71826132",
  openFeeUsd: "358672781",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "119499130425",
  positionSizeUsd: "597787968485",
  priceImpactFeeUsd: "119557594",
  sizeUsdDelta: "597787968485",
};
const THRESHOLD_71: LadderQuote = {
  averagePriceUsd: "71231490",
  collateralUsdDelta: "59988680400",
  liquidationPriceUsd: "85285638",
  openFeeUsd: "179336160",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "59779454879",
  positionSizeUsd: "298893600090",
  priceImpactFeeUsd: "29889361",
  sizeUsdDelta: "298893600090",
};
const THRESHOLD_71_COMBINED: LadderQuote = {
  averagePriceUsd: "71231490",
  collateralUsdDelta: "179966041200",
  liquidationPriceUsd: "85257133",
  openFeeUsd: "538008941",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "179159027788",
  positionSizeUsd: "896681568575",
  priceImpactFeeUsd: "269004471",
  sizeUsdDelta: "896681568575",
};
const THRESHOLD_EQUIVALENT: LadderQuote = {
  averagePriceUsd: "59495798",
  collateralUsdDelta: "120035931085",
  liquidationPriceUsd: "71228380",
  openFeeUsd: "358672781",
  outstandingBorrowFeeUsd: "0",
  positionCollateralUsd: "119557700710",
  positionSizeUsd: "597787968485",
  priceImpactFeeUsd: "119557594",
  sizeUsdDelta: "597787968485",
};
const THRESHOLD_EQUIVALENT_COLLATERAL_TARGET = 119559.063421;

// Jupiter's liquidation price for an equivalent quote, moved to the position
// a ladder builds: without the quote's second, size-scaled subtraction of the
// outstanding borrow fee, and at the target collateral.
const equivalentLiq = (
  q: LadderQuote,
  side: "long" | "short",
  collateralTarget: number
) => {
  const usd = (x: string) => Number(x) / 1e6;
  const size = usd(q.positionSizeUsd);
  const current = size - usd(q.sizeUsdDelta);
  const borrow =
    current > 0 ? (usd(q.outstandingBorrowFeeUsd) * size) / current : 0;
  const shift =
    ((borrow + collateralTarget - usd(q.positionCollateralUsd)) / size) *
    usd(q.averagePriceUsd);
  return side === "long"
    ? usd(q.liquidationPriceUsd) - shift
    : usd(q.liquidationPriceUsd) + shift;
};

describe("PerpsLadder.margin", () => {
  test("is 0.27% of size on fresh long and short quotes", () => {
    expect(PerpsLadder.margin(FRESH_55, "long")).toBeCloseTo(0.0027, 6);
    expect(PerpsLadder.margin(FRESH_53, "long")).toBeCloseTo(0.0027, 6);
    expect(PerpsLadder.margin(FRESH_SHORT_60, "short")).toBeCloseTo(0.0027, 6);
  });

  test("undoes the quote's size-scaled borrow fee on an existing position", () => {
    // Subtracting the borrow fee once would leave part of it in the margin.
    expect(PerpsLadder.margin(ETH_ADD_1300, "long")).toBeCloseTo(0.0027, 8);
    expect(PerpsLadder.margin(EXISTING_54, "long")).toBeCloseTo(0.0027, 7);
    expect(PerpsLadder.margin(EXISTING_52_COMBINED, "long")).toBeCloseTo(
      0.0027,
      7
    );
  });

  test("grows with size", () => {
    expect(PerpsLadder.margin(THRESHOLD_59, "short")).toBeCloseTo(0.0027, 8);
    expect(PerpsLadder.margin(THRESHOLD_60_COMBINED, "short")).toBeCloseTo(
      0.0028,
      8
    );
    expect(PerpsLadder.margin(THRESHOLD_71_COMBINED, "short")).toBeCloseTo(
      0.0029,
      8
    );
  });

  test("refuses a quote without a liquidation price", () => {
    expect(() =>
      PerpsLadder.margin({ ...FRESH_55, liquidationPriceUsd: "0" }, "long")
    ).toThrow("no liquidation price");
  });
});

describe("PerpsLadder.build", () => {
  test("a second leg added to an existing position matches the API's merged quote", () => {
    // Merge the $1,300 order into the position: size adds up, collateral net
    // of the outstanding borrow fee plus the deposit after fees, and the
    // token-weighted entry.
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
      margin: 0.0027,
    });
    // API: 1218.142072, which also subtracts the borrow fee, scaled by
    // 24791.64 / 24298.63, a second time.
    const shift =
      ((1.047223 * 24791.643406) / 24298.629506 / 24791.643406) * 1355.407818;
    expect(Math.abs(liq - (1218.142072 - shift))).toBeLessThan(0.01);
  });

  test("leg 1 is the API quote; leg 2 is the merged position", () => {
    const rows = PerpsLadder.build("long", [
      { triggerPriceUsd: 55, amount: "11.000000", quote: FRESH_55 },
      {
        triggerPriceUsd: 53,
        amount: "14.300000",
        quote: FRESH_53,
        marginQuote: FRESH_53,
      },
    ]);
    expect(rows[0]).toEqual({
      leg: 1,
      triggerPriceUsd: 55,
      amount: 11,
      sizeUsd: 109.23,
      quotedLiquidationPriceUsd: 49.648229,
      positionSizeUsd: 109.23,
      entryPriceUsd: 55,
      leverage: 9.99,
      liquidationPriceUsd: 49.648229,
      liquidationDistancePct: -9.73,
      nextLegPastLiquidation: false,
      reachable: true,
    });
    const leg2 = rows[1]!;
    expect(leg2.positionSizeUsd).toBe(251.229);
    // Token-weighted entry: 251.229 / (109.23/55 + 141.999/53).
    expect(leg2.entryPriceUsd).toBeCloseTo(53.851, 3);
    expect(leg2.leverage).toBe(9.99);
    // The merged position liquidates higher than leg 2's own quote says.
    expect(leg2.quotedLiquidationPriceUsd).toBe(47.842839);
    expect(leg2.liquidationPriceUsd).toBeCloseTo(48.611, 3);
    expect(leg2.nextLegPastLiquidation).toBeNull();
    expect(leg2.reachable).toBe(true);
  });

  test("a short ladder's merged liquidation rises with the blended entry", () => {
    const rows = PerpsLadder.build("short", [
      { triggerPriceUsd: 60, amount: "11", quote: FRESH_SHORT_60 },
      {
        triggerPriceUsd: 62,
        amount: "11",
        quote: FRESH_SHORT_62,
        marginQuote: FRESH_SHORT_62,
      },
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
      {
        triggerPriceUsd: 49,
        amount: "11",
        quote: FRESH_53,
        marginQuote: FRESH_53,
      },
    ]);
    expect(rows[0]!.nextLegPastLiquidation).toBe(true);
    expect(rows[0]!.reachable).toBe(true);
    expect(rows[1]!.reachable).toBe(false);
    const shortRows = PerpsLadder.build("short", [
      { triggerPriceUsd: 60, amount: "11", quote: FRESH_SHORT_60 },
      {
        triggerPriceUsd: 72,
        amount: "11",
        quote: FRESH_SHORT_60,
        marginQuote: FRESH_SHORT_60,
      },
    ]);
    expect(shortRows[0]!.liquidationPriceUsd).toBe(71.838149);
    expect(shortRows[0]!.nextLegPastLiquidation).toBe(true);
    expect(shortRows[1]!.reachable).toBe(false);
  });

  test("builds on an existing position as Jupiter's equivalent quote does", () => {
    const rows = PerpsLadder.build(
      "long",
      [
        { triggerPriceUsd: 54, amount: "1000", quote: EXISTING_54 },
        {
          triggerPriceUsd: 52,
          amount: "1000",
          quote: EXISTING_52,
          marginQuote: EXISTING_52_COMBINED,
        },
      ],
      { liquidationPriceUsd: EXISTING_LIQ }
    );
    const [leg1, leg2] = rows;
    // Leg 1 starts from the whole position, not from the leg alone.
    expect(leg1!.positionSizeUsd - EXISTING_SIZE).toBeCloseTo(
      Number(EXISTING_54.sizeUsdDelta) / 1e6,
      6
    );
    // The quote subtracts the $87.33 borrow fee a second time, scaled by
    // size; it is settled once at the fill, so the position liquidates lower.
    expect(leg1!.quotedLiquidationPriceUsd).toBe(
      Number(EXISTING_54.liquidationPriceUsd) / 1e6
    );
    expect(leg1!.liquidationPriceUsd).toBeCloseTo(
      equivalentLiq(
        EXISTING_54,
        "long",
        Number(EXISTING_54.positionCollateralUsd) / 1e6
      ),
      5
    );
    expect(leg1!.liquidationPriceUsd).toBeLessThan(
      leg1!.quotedLiquidationPriceUsd - 0.02
    );
    expect(leg1!.reachable).toBe(true);
    // Leg 2: the same size, entry and liquidation price as Jupiter's quote
    // for one order that builds the same position.
    expect(leg2!.positionSizeUsd).toBeCloseTo(
      Number(EXISTING_EQUIVALENT.positionSizeUsd) / 1e6,
      6
    );
    expect(leg2!.entryPriceUsd).toBeCloseTo(
      Number(EXISTING_EQUIVALENT.averagePriceUsd) / 1e6,
      5
    );
    expect(leg2!.liquidationPriceUsd).toBeCloseTo(
      equivalentLiq(
        EXISTING_EQUIVALENT,
        "long",
        Number(EXISTING_EQUIVALENT.positionCollateralUsd) / 1e6
      ),
      5
    );
  });

  test("flags leg 1 at or near the existing position's liquidation price", () => {
    const legs = (trigger: number) => [
      { triggerPriceUsd: trigger, amount: "1000", quote: EXISTING_54 },
      {
        triggerPriceUsd: trigger - 1,
        amount: "1000",
        quote: EXISTING_52,
        marginQuote: EXISTING_52_COMBINED,
      },
    ];
    const existing = { liquidationPriceUsd: EXISTING_LIQ };
    // 0.1% above $46.937787 is $46.984725.
    for (const trigger of [46, 46.98]) {
      const rows = PerpsLadder.build("long", legs(trigger), existing);
      expect(rows.map((r) => r.reachable)).toEqual([false, false]);
    }
    expect(PerpsLadder.build("long", legs(46.99), existing)[0]!.reachable).toBe(
      true
    );
    expect(PerpsLadder.build("long", legs(46))[0]!.reachable).toBe(true);
  });

  test("uses the combined-size margin, which flags a leg the first leg's margin would not", () => {
    const rows = PerpsLadder.build("short", [
      { triggerPriceUsd: 59, amount: "60000", quote: THRESHOLD_59 },
      {
        triggerPriceUsd: 60,
        amount: "60000",
        quote: THRESHOLD_60,
        marginQuote: THRESHOLD_60_COMBINED,
      },
      {
        triggerPriceUsd: 71.23149,
        amount: "60000",
        quote: THRESHOLD_71,
        marginQuote: THRESHOLD_71_COMBINED,
      },
    ]);
    const jupiter = equivalentLiq(
      THRESHOLD_EQUIVALENT,
      "short",
      THRESHOLD_EQUIVALENT_COLLATERAL_TARGET
    );
    expect(rows[1]!.liquidationPriceUsd).toBeCloseTo(jupiter, 5);
    // Below the $71.23149 trigger: leg 3 is reached only after liquidation.
    // At leg 1's 0.27% margin it would be about $71.2345, above the trigger.
    expect(rows[1]!.liquidationPriceUsd).toBeLessThan(71.23149);
    expect(rows[1]!.nextLegPastLiquidation).toBe(true);
    expect(rows[2]!.reachable).toBe(false);
  });

  test("once a leg is past liquidation, every later leg stays unreached", () => {
    const rows = PerpsLadder.build("long", [
      { triggerPriceUsd: 55, amount: "11", quote: FRESH_55 },
      {
        triggerPriceUsd: 49,
        amount: "14.3",
        quote: FRESH_53,
        marginQuote: FRESH_53,
      },
      {
        triggerPriceUsd: 48,
        amount: "14.3",
        quote: FRESH_53,
        marginQuote: FRESH_53,
      },
    ]);
    expect(rows.map((r) => r.nextLegPastLiquidation)).toEqual([
      true,
      false,
      null,
    ]);
    expect(rows.map((r) => r.reachable)).toEqual([true, false, false]);
  });

  test("requires a combined-size margin quote from leg 2 on", () => {
    expect(() =>
      PerpsLadder.build("long", [
        { triggerPriceUsd: 55, amount: "11", quote: FRESH_55 },
        { triggerPriceUsd: 53, amount: "11", quote: FRESH_53 },
      ])
    ).toThrow("Leg 2 has no combined-size margin quote");
  });

  test("rejects a zero size, entry or collateral", () => {
    for (const field of [
      "positionSizeUsd",
      "averagePriceUsd",
      "positionCollateralUsd",
    ] as const) {
      expect(() =>
        PerpsLadder.build("long", [
          {
            triggerPriceUsd: 55,
            amount: "11",
            quote: { ...FRESH_55, [field]: "0" },
          },
        ])
      ).toThrow(`zero ${field}`);
    }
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

describe("PerpsLadder.pastLiquidation", () => {
  // A long reaches a falling trigger before liquidation only if the trigger
  // is more than 0.1% above it; a short, only if more than 0.1% below.
  test("counts a trigger at or within 0.1% of liquidation, on both sides", () => {
    expect(PerpsLadder.pastLiquidation(100.09, 100, "long")).toBe(true);
    expect(PerpsLadder.pastLiquidation(100.11, 100, "long")).toBe(false);
    expect(PerpsLadder.pastLiquidation(99.91, 100, "short")).toBe(true);
    expect(PerpsLadder.pastLiquidation(99.89, 100, "short")).toBe(false);
  });

  test("without the buffer, only a trigger at or past liquidation", () => {
    expect(PerpsLadder.strictlyPastLiquidation(100, 100, "long")).toBe(true);
    expect(PerpsLadder.strictlyPastLiquidation(100.01, 100, "long")).toBe(
      false
    );
    expect(PerpsLadder.strictlyPastLiquidation(100, 100, "short")).toBe(true);
    expect(PerpsLadder.strictlyPastLiquidation(99.99, 100, "short")).toBe(
      false
    );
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

  test("rejects more than 6 decimals, which micro-USD can't carry", () => {
    expect(() => PerpsLadder.fillOrder([0.0000001], "long")).toThrow(
      "more than 6 decimals"
    );
    expect(() =>
      PerpsLadder.fillOrder([55.0000001, 55.0000002], "long")
    ).toThrow("more than 6 decimals");
    expect(PerpsLadder.fillOrder([55.1, 0.000001], "long")).toEqual([
      55.1, 0.000001,
    ]);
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
