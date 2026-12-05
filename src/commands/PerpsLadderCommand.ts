import chalk from "chalk";
import type { Command } from "commander";

import { PerpsClient } from "../clients/PerpsClient.ts";
import { resolveAsset } from "../lib/Asset.ts";
import { NumberConverter } from "../lib/NumberConverter.ts";
import { OptionParsers } from "../lib/OptionParsers.ts";
import { Output } from "../lib/Output.ts";
import { PerpsLadder, type LadderLeg } from "../lib/PerpsLadder.ts";
import { PerpsTx } from "../lib/PerpsTx.ts";

const MAX_LEGS = 20;

export class PerpsLadderCommand {
  public static register(perps: Command): void {
    perps
      .command("ladder")
      .description(
        "Preview a ladder of limit orders: the combined liquidation price after each fill (never signs)"
      )
      .requiredOption("--asset <asset>", "Market (SOL, BTC, ETH)")
      .requiredOption("--side <side>", "Direction (long, short, buy, sell)")
      .requiredOption(
        "--legs <prices>",
        "Comma-separated trigger prices, one per limit order",
        OptionParsers.list
      )
      .requiredOption(
        "--amount <number>",
        "Input token amount for the first leg (human-readable)"
      )
      .requiredOption("--leverage <number>", "Leverage for every leg")
      .option(
        "--multiplier <x>",
        "Each leg deposits this multiple of the previous one",
        "1"
      )
      .option("--input <token>", "Input token (SOL, BTC, ETH, USDC)", "SOL")
      .option("--key <name>", "Key whose position to build on")
      .option(
        "--address <address>",
        "Wallet address whose position to build on"
      )
      .action((opts) => this.ladder(opts));
  }

  private static async ladder(opts: {
    asset: string;
    side: string;
    legs: string[];
    amount: string;
    leverage: string;
    multiplier: string;
    input: string;
    key?: string;
    address?: string;
  }): Promise<void> {
    const asset = opts.asset.toUpperCase();
    if (!["SOL", "BTC", "ETH"].includes(asset)) {
      throw new Error(`${asset} is not a JLP-pool market (SOL, BTC, ETH).`);
    }
    const side = PerpsTx.normalizeSide(opts.side);
    const inputToken = opts.input.toUpperCase();
    const decimals = resolveAsset(inputToken).decimals;
    if (opts.legs.length > MAX_LEGS) {
      throw new Error(`--legs takes at most ${MAX_LEGS} trigger prices.`);
    }
    const triggers = PerpsLadder.fillOrder(
      opts.legs.map((p) => Number(p)),
      side
    );
    const amounts = PerpsLadder.legAmounts(
      opts.amount,
      Number(opts.multiplier),
      triggers.length,
      decimals
    );
    const walletAddress = await PerpsTx.resolveAddress(opts);

    // Quoted one at a time: each quote is the wallet's current position plus
    // that leg alone.
    const legs: LadderLeg[] = [];
    for (const [i, triggerPriceUsd] of triggers.entries()) {
      const res = await PerpsClient.postLimitOrder({
        asset,
        inputToken,
        inputTokenAmount: NumberConverter.toChainAmount(amounts[i]!, decimals),
        side,
        triggerPrice: NumberConverter.toMicroUsd(String(triggerPriceUsd)),
        leverage: opts.leverage,
        walletAddress,
      });
      legs.push({ triggerPriceUsd, amount: amounts[i]!, quote: res.quote });
    }

    const rows = PerpsLadder.build(side, legs);
    const existingPositionSizeUsd = NumberConverter.fromMicroUsd(
      (
        BigInt(legs[0]!.quote.positionSizeUsd) -
        BigInt(legs[0]!.quote.sizeUsdDelta)
      ).toString()
    );
    const warnings = rows
      .filter((r) => r.reachable && r.nextLegPastLiquidation)
      .map((r) => {
        const filled = r.leg === 1 ? "leg 1" : `legs 1-${r.leg}`;
        return `Leg ${r.leg + 1} at ${Output.formatDollar(triggers[r.leg]!)} is past the ${Output.formatDollar(r.liquidationPriceUsd)} liquidation price of ${filled}: the position would be liquidated before it fills, so later legs never fill.`;
      });

    if (Output.isJson()) {
      Output.json({
        asset,
        side,
        input: inputToken,
        walletAddress,
        existingPositionSizeUsd,
        legs: rows,
        warnings,
      });
      return;
    }

    if (existingPositionSizeUsd > 0) {
      console.log(
        `Builds on the existing ${asset} ${side} position of ${Output.formatDollar(existingPositionSizeUsd)}.`
      );
    }
    Output.table({
      type: "horizontal",
      headers: {
        leg: "Leg",
        trigger: "Trigger",
        amount: `Amount (${inputToken})`,
        size: "Leg Size",
        quoted: "Quoted Liq.",
        position: "Position Size",
        entry: "Avg. Entry",
        leverage: "Leverage",
        liq: "Liq. Price",
        distance: "Liq. vs Trigger",
        reachable: "Fills",
      },
      rows: rows.map((r) => ({
        leg: r.leg,
        trigger: Output.formatDollar(r.triggerPriceUsd),
        amount: r.amount,
        size: Output.formatDollar(r.sizeUsd),
        quoted: Output.formatDollar(r.quotedLiquidationPriceUsd),
        position: Output.formatDollar(r.positionSizeUsd),
        entry: Output.formatDollar(r.entryPriceUsd),
        leverage: `${r.leverage}x`,
        liq: Output.formatDollar(r.liquidationPriceUsd),
        distance: Output.formatPercentageChange(r.liquidationDistancePct),
        reachable: r.reachable ? "yes" : chalk.red("no (liquidated)"),
      })),
    });
    for (const w of warnings) {
      console.log(chalk.yellow(w));
    }
  }
}
