import chalk from "chalk";
import { isAddress } from "@solana/kit";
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
    const leverage = Number(opts.leverage);
    if (!Number.isFinite(leverage) || leverage <= 0) {
      throw new Error("--leverage must be a positive number.");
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
    if (opts.address && !isAddress(opts.address)) {
      throw new Error(`Invalid --address: ${opts.address}`);
    }
    const walletAddress = await PerpsTx.resolveAddress(opts);

    // Quoted one at a time: each quote is the wallet's current position plus
    // that leg alone. From leg 2 on, a second quote for one order with the
    // combined size and deposits of legs 1..n gives the margin at that size.
    const quoteLeg = async (
      leg: number,
      request: Parameters<typeof PerpsClient.postLimitOrder>[0]
    ) => {
      try {
        return await PerpsClient.postLimitOrder(request);
      } catch (err) {
        throw new Error(
          `Leg ${leg}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    };
    const legs: LadderLeg[] = [];
    let positionPubkey: string | null = null;
    let totalInput = 0n;
    let totalSize = 0n;
    for (const [i, triggerPriceUsd] of triggers.entries()) {
      const inputTokenAmount = NumberConverter.toChainAmount(
        amounts[i]!,
        decimals
      );
      const triggerPrice = NumberConverter.toMicroUsd(String(triggerPriceUsd));
      const res = await quoteLeg(i + 1, {
        asset,
        inputToken,
        inputTokenAmount,
        side,
        triggerPrice,
        leverage: opts.leverage,
        walletAddress,
      });
      const quote = res.quote;
      PerpsLadder.validate(quote);
      positionPubkey ??= res.positionPubkey;
      totalInput += BigInt(inputTokenAmount);
      totalSize += BigInt(quote.sizeUsdDelta);
      const marginQuote =
        i === 0
          ? undefined
          : (
              await quoteLeg(i + 1, {
                asset,
                inputToken,
                inputTokenAmount: totalInput.toString(),
                side,
                triggerPrice,
                sizeUsdDelta: totalSize.toString(),
                walletAddress,
              })
            ).quote;
      legs.push({ triggerPriceUsd, amount: amounts[i]!, quote, marginQuote });
    }

    const [positions, orders] = await Promise.all([
      PerpsClient.getPositions(walletAddress),
      PerpsClient.getLimitOrders(walletAddress),
    ]);
    const position = positions.dataList.find(
      (p) => p.positionPubkey === positionPubkey
    );
    const existingLiquidationPriceUsd = position
      ? NumberConverter.fromMicroUsd(position.liquidationPriceUsd)
      : null;
    const marketMint = resolveAsset(asset).id;
    const pendingTriggers = orders.dataList
      .filter(
        (o) =>
          !o.executed &&
          o.marketMint === marketMint &&
          o.side === side &&
          o.triggerPrice !== null
      )
      .map((o) => NumberConverter.fromMicroUsd(o.triggerPrice!));

    const rows = PerpsLadder.build(
      side,
      legs,
      existingLiquidationPriceUsd === null
        ? null
        : { liquidationPriceUsd: existingLiquidationPriceUsd }
    );
    const existingPositionSizeUsd = NumberConverter.fromMicroUsd(
      (
        BigInt(legs[0]!.quote.positionSizeUsd) -
        BigInt(legs[0]!.quote.sizeUsdDelta)
      ).toString()
    );
    const warnings: string[] = [];
    if (pendingTriggers.length > 0) {
      warnings.push(
        `The wallet has ${pendingTriggers.length} pending ${asset} ${side} limit order${pendingTriggers.length === 1 ? "" : "s"} (${pendingTriggers.map((t) => Output.formatDollar(t)).join(", ")}). They fill into the same position and are not counted here.`
      );
    }
    if (rows[0] && !rows[0].reachable) {
      warnings.push(
        `Leg 1 at ${Output.formatDollar(triggers[0]!)} is at, past or within 0.1% of the existing position's ${Output.formatDollar(existingLiquidationPriceUsd!)} liquidation price: on a price path straight through the triggers, the position is liquidated before leg 1 triggers. Every row assumes it survived.`
      );
    }
    for (const r of rows) {
      if (r.reachable && r.nextLegPastLiquidation) {
        const filled = r.leg === 1 ? "leg 1" : `legs 1-${r.leg}`;
        warnings.push(
          `Leg ${r.leg + 1} at ${Output.formatDollar(triggers[r.leg]!)} is at, past or within 0.1% of the ${Output.formatDollar(r.liquidationPriceUsd)} liquidation price after ${filled}: on a price path straight through the triggers, the position is liquidated before leg ${r.leg + 1} triggers. Rows from leg ${r.leg + 1} on assume it survived.`
        );
      }
    }

    if (Output.isJson()) {
      Output.json({
        asset,
        side,
        input: inputToken,
        walletAddress,
        existingPositionSizeUsd,
        existingLiquidationPriceUsd,
        legs: rows,
        warnings,
      });
      return;
    }

    if (existingPositionSizeUsd > 0) {
      console.log(
        `Builds on the existing ${asset} ${side} position of ${Output.formatDollar(existingPositionSizeUsd)}, liquidation price ${Output.formatDollar(existingLiquidationPriceUsd ?? undefined)}.`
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
        reachable: "Reached",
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
        reachable: r.reachable ? "yes" : chalk.red("no: liquidated first"),
      })),
    });
    for (const w of warnings) {
      console.log(chalk.yellow(w));
    }
  }
}
