import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Command } from "commander";

import { PerpsClient } from "../clients/PerpsClient.ts";
import type { LimitOrderResponse } from "../clients/PerpsClient.ts";
import { Output } from "../lib/Output.ts";
import type { LadderQuote } from "../lib/PerpsLadder.ts";
import { PerpsLadderCommand } from "./PerpsLadderCommand.ts";

const WALLET = "5vftMkHL72JaJG6ExQfGAsT2uGVHpRR7oTNUPMs68Y2N";
const POSITION = "5753MUYA6nzVn6TvU4L66FXKfzp38mKB59q97Ht27jaW";
const ETH_DECIMALS = 8;

type LimitOrderRequest = Parameters<typeof PerpsClient.postLimitOrder>[0];

// Live quotes for `--asset ETH --side short --input ETH --amount 0.05
// --leverage 1.3 --legs 1375,1650,2200` on a wallet without an ETH position:
// each leg's quote, and from leg 2 on the combined-size margin quote.
const ETH_SHORT: { request: Partial<LimitOrderRequest>; quote: LadderQuote }[] =
  [
    {
      request: { inputToken: "ETH", triggerPrice: "1375000000" },
      quote: {
        averagePriceUsd: "1375000000",
        collateralUsdDelta: "68750000",
        liquidationPriceUsd: "2428980700",
        openFeeUsd: "53576",
        outstandingBorrowFeeUsd: "0",
        positionCollateralUsd: "68687494",
        positionSizeUsd: "89293668",
        priceImpactFeeUsd: "8930",
        sizeUsdDelta: "89293668",
      },
    },
    {
      request: { inputToken: "ETH", triggerPrice: "1650000000" },
      quote: {
        averagePriceUsd: "1650000000",
        collateralUsdDelta: "82499999",
        liquidationPriceUsd: "2914776841",
        openFeeUsd: "64291",
        outstandingBorrowFeeUsd: "0",
        positionCollateralUsd: "82424992",
        positionSizeUsd: "107152401",
        priceImpactFeeUsd: "10716",
        sizeUsdDelta: "107152401",
      },
    },
    {
      request: {
        inputToken: "USDC",
        inputTokenAmount: "151249999",
        triggerPrice: "1650000000",
        sizeUsdDelta: "196446069",
      },
      quote: {
        averagePriceUsd: "1650000000",
        collateralUsdDelta: "151211579",
        liquidationPriceUsd: "2914454125",
        openFeeUsd: "117868",
        outstandingBorrowFeeUsd: "0",
        positionCollateralUsd: "151074066",
        positionSizeUsd: "196446069",
        priceImpactFeeUsd: "19645",
        sizeUsdDelta: "196446069",
      },
    },
    {
      request: { inputToken: "ETH", triggerPrice: "2200000000" },
      quote: {
        averagePriceUsd: "2200000000",
        collateralUsdDelta: "109999999",
        liquidationPriceUsd: "3886369127",
        openFeeUsd: "85722",
        outstandingBorrowFeeUsd: "0",
        positionCollateralUsd: "109899990",
        positionSizeUsd: "142869868",
        priceImpactFeeUsd: "14287",
        sizeUsdDelta: "142869868",
      },
    },
    {
      request: {
        inputToken: "USDC",
        inputTokenAmount: "261249998",
        triggerPrice: "2200000000",
        sizeUsdDelta: "339315937",
      },
      quote: {
        averagePriceUsd: "2200000000",
        collateralUsdDelta: "261183637",
        liquidationPriceUsd: "3885938844",
        openFeeUsd: "203590",
        outstandingBorrowFeeUsd: "0",
        positionCollateralUsd: "260946115",
        positionSizeUsd: "339315937",
        priceImpactFeeUsd: "33932",
        sizeUsdDelta: "339315937",
      },
    },
  ];

// Jupiter values an own-token deposit at the order's trigger price and
// rejects leverage outside 1.1x-250x, whatever the legs were worth.
function jupiterLeverageCheck(req: LimitOrderRequest): void {
  if (req.inputToken !== "ETH" || !req.sizeUsdDelta) {
    return;
  }
  const depositUsd =
    (Number(req.inputTokenAmount) / 10 ** ETH_DECIMALS) *
    (Number(req.triggerPrice) / 1e6);
  const leverage = Number(req.sizeUsdDelta) / 1e6 / depositUsd;
  if (leverage < 1.1) {
    throw new Error("Leverage must be larger than 1.1");
  }
  if (leverage > 250) {
    throw new Error("Leverage cannot exceed 250");
  }
}

async function run(args: string[]): Promise<Record<string, unknown>> {
  const program = new Command().exitOverride();
  PerpsLadderCommand.register(program.command("perps"));
  const logs: string[] = [];
  const log = spyOn(console, "log").mockImplementation((line: string) => {
    logs.push(line);
  });
  try {
    await program.parseAsync(["perps", "ladder", ...args], { from: "user" });
  } finally {
    log.mockRestore();
  }
  return JSON.parse(logs.join("\n"));
}

describe("perps ladder", () => {
  const spies: { mockRestore(): void }[] = [];
  const requests: LimitOrderRequest[] = [];

  beforeEach(() => {
    Output.outputOverride = "json";
    requests.length = 0;
    spies.push(
      spyOn(PerpsClient, "getLimitOrders").mockResolvedValue({
        count: 0,
        dataList: [],
      })
    );
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) {
      spy.mockRestore();
    }
    Output.outputOverride = undefined;
  });

  test("an own-token ladder's margin quote is not rejected for leverage", async () => {
    spies.push(
      spyOn(PerpsClient, "getPositions").mockResolvedValue({
        count: 0,
        dataList: [],
      }),
      spyOn(PerpsClient, "postLimitOrder").mockImplementation(async (req) => {
        requests.push(req);
        jupiterLeverageCheck(req);
        const match = ETH_SHORT.find((c) =>
          Object.entries(c.request).every(
            ([k, v]) => req[k as keyof LimitOrderRequest] === v
          )
        );
        if (!match) {
          throw new Error(`No captured quote for ${JSON.stringify(req)}`);
        }
        return {
          positionPubkey: POSITION,
          quote: match.quote,
        } as LimitOrderResponse;
      })
    );
    const out = await run([
      "--address",
      WALLET,
      "--asset",
      "ETH",
      "--side",
      "short",
      "--input",
      "ETH",
      "--amount",
      "0.05",
      "--leverage",
      "1.3",
      "--legs",
      "1375,1650,2200",
    ]);
    // 0.15 ETH at the $2,200 last trigger is $330 against $339.32 of size:
    // 1.03x. As USDC, the margin quotes carry the legs' summed collateral.
    expect(
      requests
        .filter((r) => r.sizeUsdDelta)
        .map((r) => [r.inputToken, r.inputTokenAmount])
    ).toEqual([
      ["USDC", "151249999"],
      ["USDC", "261249998"],
    ]);
    const legs = out.legs as { reachable: boolean; leverage: number }[];
    expect(legs.map((l) => l.reachable)).toEqual([true, true, true]);
    expect(legs.map((l) => l.leverage)).toEqual([1.29, 1.29, 1.29]);
    expect(out.warnings).toEqual([]);
  });

  test("fails when the quoted position is missing from the wallet's positions", async () => {
    spies.push(
      spyOn(PerpsClient, "getPositions").mockResolvedValue({
        count: 0,
        dataList: [],
      }),
      spyOn(PerpsClient, "postLimitOrder").mockResolvedValue({
        positionPubkey: POSITION,
        // The current position is $271,745.90; the leg adds $4,545.87.
        quote: {
          averagePriceUsd: "69289342",
          collateralUsdDelta: "1000000000",
          liquidationPriceUsd: "46862240",
          openFeeUsd: "2727520",
          outstandingBorrowFeeUsd: "87326633",
          positionCollateralUsd: "90263013241",
          positionSizeUsd: "276291767351",
          priceImpactFeeUsd: "454587",
          sizeUsdDelta: "4545866835",
        },
      } as LimitOrderResponse)
    );
    await expect(
      run([
        "--address",
        WALLET,
        "--asset",
        "SOL",
        "--side",
        "long",
        "--input",
        "USDC",
        "--amount",
        "1000",
        "--leverage",
        "5",
        "--legs",
        "54",
      ])
    ).rejects.toThrow(/not among the wallet's positions/);
  });
});
