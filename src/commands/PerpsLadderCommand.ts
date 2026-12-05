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
    let totalCollateral = 0n;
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
      totalCollateral += BigInt(quote.collateralUsdDelta);
      totalSize += BigInt(quote.sizeUsdDelta);
      const marginQuote =
        i === 0
          ? undefined
          : (
              await quoteLeg(i + 1, {
                asset,
                // Deposited as the legs' combined USD value. An own-token
                // deposit of legs 1..n priced at this trigger alone could
                // fall outside Jupiter's leverage limits. The margin does not
                // depend on the input token.
                inputToken: "USDC",
                inputTokenAmount: totalCollateral.toString(),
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

    const existingPositionSizeUsd = NumberConverter.fromMicroUsd(
      (
        BigInt(legs[0]!.quote.positionSizeUsd) -
        BigInt(legs[0]!.quote.sizeUsdDelta)
      ).toString()
    );
    if (existingPositionSizeUsd > 0 && existingLiquidationPriceUsd === null) {
      throw new Error(
        `The quote builds on position ${positionPubkey}, but it is not among the wallet's positions, so leg 1 can't be checked against its liquidation price.`
      );
    }

    const rows = PerpsLadder.build(
      side,
      legs,
      existingLiquidationPriceUsd === null
        ? null
        : { liquidationPriceUsd: existingLiquidationPriceUsd }
    );
    const warnings: string[] = [];
    if (pendingTriggers.length > 0) {
      warnings.push(
        `The wallet has ${pendingTriggers.length} pending ${asset} ${side} limit order${pendingTriggers.length === 1 ? "" : "s"} (${pendingTriggers.map((t) => Output.formatDollar(t)).join(", ")}). ${pendingTriggers.length === 1 ? "It fills" : "They fill"} into the same position and ${pendingTriggers.length === 1 ? "is" : "are"} not counted here.`
      );
    }
    // Why the first unreached leg is unreached: liquidation comes first on a
    // price path straight through the triggers, or the trigger is within 0.1%
    // of the liquidation price, too close to call.
    let unreachedStatus = "";
    let firstUnreached = 0;
    const unreached = (
      leg: number,
      trigger: number,
      liq: number,
      after: string
    ) => {
      const past = PerpsLadder.strictlyPastLiquidation(trigger, liq, side);
      unreachedStatus = past ? "no: liquidated first" : "no: too close to call";
      firstUnreached = leg;
      const where = past
        ? `is at or past the ${Output.formatDollar(liq)} liquidation price ${after}: on a price path straight through the triggers, the position is liquidated before leg ${leg} triggers`
        : `is within 0.1% of the ${Output.formatDollar(liq)} liquidation price ${after}: too close to call which comes first, so it is treated as liquidated first`;
      warnings.push(
        `Leg ${leg} at ${Output.formatDollar(trigger)} ${where}. Rows from leg ${leg} on assume the position survived.`
      );
    };
    if (rows[0] && !rows[0].reachable) {
      unreached(
        1,
        triggers[0]!,
        existingLiquidationPriceUsd!,
        "of the existing position"
      );
    }
    for (const r of rows) {
      if (r.reachable && r.nextLegPastLiquidation) {
        unreached(
          r.leg + 1,
          triggers[r.leg]!,
          r.liquidationPriceUsd,
          `after ${r.leg === 1 ? "leg 1" : `legs 1-${r.leg}`}`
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
        reachable: r.reachable
          ? "yes"
          : chalk.red(
              r.leg === firstUnreached
                ? unreachedStatus
                : `no: after leg ${firstUnreached}`
            ),
      })),
    });
    for (const w of warnings) {
      console.log(chalk.yellow(w));
    }
  }
}
