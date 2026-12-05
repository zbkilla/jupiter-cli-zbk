# Perpetual Futures Trading

Requires: an active key for write commands. Read commands (`markets`, `leaderboard`, `jlp info`, `loans info`, `jtx markets`/`orderbook`, `delta-neutral info`/`history`, and any wallet read (`positions`, `history`, `stats`, `ladder`) with `--address`) need none. See [setup](setup.md).

Every write command accepts the global `--dry-run`: it builds and previews the transaction without signing or submitting. In JSON the response gains `"dryRun": true`, `signature` is `null`, and the unsigned base64 `transaction` is included (`transactions` for `close --position all` and `close --order expired`).

## Markets

The JLP pool markets are **SOL**, **BTC**, and **ETH**. Collateral can be deposited in SOL, BTC, ETH, or USDC. Minimum collateral is $10 for new positions. Orderbook markets (JUP, HYPE, ZEC, and others) use `jup perps jtx`, see [below](#orderbook-jtx-markets-jup-hype-zec-spcx-sndk-skhynix).

## Transaction outcomes

Pool-market writes (`open`, `set`, `close`, except `close --order expired`) are co-signed and sent by a keeper; the CLI then waits for the transaction to confirm on-chain and exits non-zero if it failed. If a submission times out or the server errors, the transaction may still have been sent: the error starts with `Outcome unknown` and names the signature. Check `jup perps positions` (or `jup perps jtx positions`) or the signature on an explorer before retrying.

## Commands

### View positions

```bash
jup perps positions
jup perps positions --key mykey
jup perps positions --address <wallet-address>
```

- Shows open positions with TP/SL details, and pending limit orders
- With no options, uses the active key's wallet; `--key` and `--address` are mutually exclusive

```js
// Example JSON response:
{
  "positions": [
    {
      "positionPubkey": "3qMZ...83tz", // use this to close or set TP/SL
      "asset": "BTC",
      "side": "long",
      "leverage": 1.09,
      "sizeUsd": 10.98, // position size in USD
      "entryPriceUsd": 70522.85,
      "markPriceUsd": 70424.52,
      "pnlPct": -0.29, // percentage; -0.29 means -0.29%
      "liquidationPriceUsd": 6601.55,
      "tpsl": [
        {
          "pubkey": "7xKp...2mNq", // use this to cancel TP/SL
          "type": "tp",
          "triggerPriceUsd": 75000
        }
      ]
    }
  ],
  "limitOrders": [
    {
      "orderPubkey": "9fGh...4kLm", // use this to update or cancel
      "asset": "SOL",
      "side": "long",
      "sizeUsd": 50,
      "triggerPriceUsd": 80
    }
  ]
}
```

### View trade history

```bash
jup perps history
jup perps history --key mykey
jup perps history --address <wallet-address>

# Filter by asset, side, or action
jup perps history --asset SOL --side long
jup perps history --action Decrease

# Filter by date range
jup perps history --after 2026-03-01 --before 2026-03-15

# Limit results (default: 20)
jup perps history --limit 5

# Export the full trade history as CSV (same file as the web's export; ignores the filters and --limit)
jup perps history --address <wallet-address> --export trades.csv
```

- Shows past trades (opens, closes) with PnL and fees
- `--side` accepts `long` or `short` only; `--action` accepts `Increase` or `Decrease` (case-sensitive)
- `--after` and `--before` accept date strings (e.g. `2026-03-01`) or UNIX timestamps
- `pnlUsd` and `pnlPct` are `null` for Increase (open) actions

```js
// Example JSON response:
{
  "count": 42, // total matching trades
  "trades": [
    {
      "time": "2026-03-10T14:30:00.000Z",
      "asset": "SOL",
      "side": "long",
      "action": "Decrease",
      "sizeUsd": 11.66,
      "priceUsd": 93.22,
      "pnlUsd": 0.63, // null for Increase actions
      "pnlPct": 5.97, // percentage; 5.97 means +5.97%
      "feeUsd": 0.01,
      "signature": "2Goj...diEc"
    }
  ]
}

// Example JSON response (--export):
{
  "path": "trades.csv",
  "trades": 41 // rows written
}
```

### List markets

```bash
jup perps markets
```

```js
// Example JSON response:
[
  {
    "asset": "SOL",
    "priceUsd": 86.74,
    "changePct24h": 2.35, // percentage; 2.35 means +2.35%
    "highUsd24h": 88.10,
    "lowUsd24h": 84.50,
    "volumeUsd24h": 1250000,
    "openFeePct": 0.06, // percentage of size charged on open/close
    "maxPriceImpactFeePct": 0.44,
    "longBorrowRatePctPerHour": 0.0016, // hourly borrow rate paid by longs
    "shortBorrowRatePctPerHour": 0.0007,
    "longAvailableLiquidityUsd": 10000000, // max new long size right now
    "shortAvailableLiquidityUsd": 10000000,
    "longUtilizationPct": 13.8,
    "shortUtilizationPct": 61.68
  }
]
```

### Open a position

Two sizing modes — provide either `--leverage` or `--size`, not both:

- `--leverage`: position size = amount × leverage
- `--size`: explicit position size in USD, leverage is derived

Opening on an existing position first settles its accrued borrow fees out of the deposit. If the deposit is too small to add any size, the CLI refuses instead of signing.

```bash
# Market order with leverage
jup perps open --asset SOL --side long --amount 10 --input USDC --leverage 2

# Market order with explicit size
jup perps open --asset BTC --side short --amount 10 --input USDC --size 50

# Use SOL as collateral (default --input)
jup perps open --asset SOL --side long --amount 0.1 --leverage 5

# With take-profit and stop-loss
jup perps open --asset ETH --side long --amount 10 --input USDC --leverage 3 --tp 4000 --sl 3000

# Limit order (triggers when price reaches --limit)
jup perps open --asset BTC --side long --amount 10 --input USDC --leverage 2 --limit 65000

# Dry-run to preview without executing
jup perps open --asset SOL --side long --amount 0.2 --leverage 2 --dry-run
```

- `--side` accepts `long`, `short`, `buy` (= long), or `sell` (= short)
- `--amount` is the collateral deposit in `--input` token units (not USD)
- `--input` defaults to SOL; accepts SOL, BTC, ETH, or USDC
- `--slippage` defaults to 200 (2%); set in basis points
- `--asset` must be SOL, BTC, or ETH; other markets error with a pointer to `jup perps jtx open`
- `--tp` and `--sl` cannot be combined with `--limit` (use `jup perps set` once the order fills); they pay out in the `--input` token
- `--dry-run` previews the order without signing. The API simulates the transaction, returning entry price, size, leverage, liquidation price, and fees.
- A limit order's `liquidationPriceUsd` is the liquidation price of the position as it would stand once the order fills at the trigger price. For a new position, measure its distance from `triggerPriceUsd`, not from the current price. If the wallet already holds a position in the same market and side, the order adds to it, and `leverage` and `liquidationPriceUsd` describe the merged position, whose entry is the blended average.

```js
// Example JSON response (market order):
{
  "type": "market-order",
  "positionPubkey": "A7SQ...q96c",
  "asset": "SOL",
  "side": "long",
  "entryPriceUsd": 86.74,
  "sizeUsd": 10.97,
  "leverage": 1.09,
  "liquidationPriceUsd": 8.12,
  "openFeeUsd": 0.0066,
  "signature": "2Goj...diEc"
}

// Example JSON response (limit order):
{
  "type": "limit-order",
  "positionPubkey": "B8TR...p23d",
  "asset": "BTC",
  "side": "long",
  "triggerPriceUsd": 65000,
  "sizeUsd": 20,
  "leverage": 2,
  "liquidationPriceUsd": 32675.44,
  "signature": "4xK2...9zH1"
}
```

### Preview a ladder of limit orders

```bash
# Five SOL long legs, 10x, each leg deposits 1.3x the USDC of the one before
jup perps ladder --asset SOL --side long --legs 55,53,51,49,47 --amount 11 --input USDC --leverage 10 --multiplier 1.3

# Build on another wallet's current position
jup perps ladder --asset ETH --side long --legs 1300,1250 --amount 100 --input USDC --leverage 5 --address <wallet-address>
```

- Read-only: quotes each leg with the perps API and never signs or submits. Uses the active key's wallet unless `--key` or `--address` is given (mutually exclusive)
- Every limit order on a market and side fills into the same position. Each leg's own quote (`quotedLiquidationPriceUsd`, what `perps open --limit` shows) covers the current position plus that leg only, never the other legs. `liquidationPriceUsd` is the position after this leg and every earlier one has filled
- Legs are taken in fill order (falling triggers for a long, rising for a short), whatever order `--legs` lists them in. Up to 20 legs, at most 6 decimals each
- Each row adds the leg's size and its collateral after open and price-impact fees to the position; entry is the token-weighted average (`size / sum(legSize / trigger)`). The liquidation price uses the margin (close fee plus maintenance margin) the API implies for the combined size: from leg 2 on, the command asks for a second quote: one order with legs 1..n's combined size, deposited as USDC worth their combined collateral (the margin does not depend on the input token, and an own-token deposit priced at a single trigger could fall outside the 1.1x-250x leverage limits). The margin is 0.27% of size up to about $250k and grows with size (0.28% near $500k, 0.29% near $1M)
- On a wallet without a position, leg 1 is the API's own quote. On an existing position, the API's quote subtracts the outstanding borrow fee a second time, scaled by combined size over current size; the fee is settled once at the first fill, so leg 1's `liquidationPriceUsd` is slightly further away than `quotedLiquidationPriceUsd`
- Borrow fees that accrue between fills are not included; they come out of collateral and move the liquidation price closer
- `existingLiquidationPriceUsd` is the current position's liquidation price (`null` without one). `nextLegPastLiquidation` is `true` when the next leg's trigger is at, past, or within 0.1% of this row's liquidation price. `reachable` is `false` when, on a price path straight through the triggers, the position is liquidated before that leg triggers: the existing position for leg 1, the position after the earlier legs from then on. That row and every later one assume the position survived, and a warning is printed. Jupiter does not guarantee the order of a limit fill and a liquidation at nearly the same price, hence the 0.1%: a trigger inside that band is too close to call and is counted as unreached. The table's Reached column says `no: liquidated first` or `no: too close to call` on the first unreached row and `no: after leg N` on later ones
- What happens to legs still pending after a liquidation is not modelled: limit orders can exist without a position, so they may fill into a new one
- Limit orders already pending on the wallet for the same market and side are not counted (the API's quotes ignore them too); the command lists them in a warning
- If leg 1's quote builds on a position that the wallet's positions do not include, the command fails rather than skip the leg 1 check
- `--amount` is leg 1's deposit in `--input` token units; leg `n` deposits `amount * multiplier^(n-1)`. Each leg still needs $10 of collateral at its trigger price, and BTC and ETH limit orders take only their own token or USDC as `--input`. An API rejection names the leg

```js
// Example JSON response:
{
  "asset": "SOL",
  "side": "long",
  "input": "USDC",
  "walletAddress": "G9BF...dg2h",
  "existingPositionSizeUsd": 0,
  "existingLiquidationPriceUsd": null,
  "legs": [
    {
      "leg": 1,
      "triggerPriceUsd": 55,
      "amount": 11,
      "sizeUsd": 216.92,
      "quotedLiquidationPriceUsd": 52.397954,
      "positionSizeUsd": 216.92,
      "entryPriceUsd": 55,
      "leverage": 19.99,
      "liquidationPriceUsd": 52.397954,
      "liquidationDistancePct": -4.73,
      "nextLegPastLiquidation": true,
      "reachable": true
    },
    {
      "leg": 2,
      "triggerPriceUsd": 47,
      "amount": 11,
      "sizeUsd": 216.91998,
      "quotedLiquidationPriceUsd": 44.776433,
      "positionSizeUsd": 433.83998,
      "entryPriceUsd": 50.686275,
      "leverage": 19.99,
      "liquidationPriceUsd": 48.28831,
      "liquidationDistancePct": 2.74,
      "nextLegPastLiquidation": null,
      "reachable": false
    }
  ],
  "warnings": [
    "Leg 2 at $47.000 is at or past the $52.398 liquidation price after leg 1: on a price path straight through the triggers, the position is liquidated before leg 2 triggers. Rows from leg 2 on assume the position survived."
  ]
}
```

### Update TP/SL, collateral, or limit order

```bash
# Set or update take-profit on a position
jup perps set --position <pubkey> --tp 100

# Set or update stop-loss on a position
jup perps set --position <pubkey> --sl 70

# Set both TP and SL
jup perps set --position <pubkey> --tp 100 --sl 70

# Partial TP/SL: close only $50 of size at the trigger (stackable)
jup perps set --position <pubkey> --tp 110 --size 50

# Add collateral (lowers leverage); amount is in --input token units
jup perps set --position <pubkey> --add-collateral 0.5
jup perps set --position <pubkey> --add-collateral 20 --input USDC

# Remove $25 of collateral (raises leverage)
jup perps set --position <pubkey> --remove-collateral 25 --receive USDC

# Update a limit order's trigger price
jup perps set --order <pubkey> --limit 64000

# Dry-run
jup perps set --position <pubkey> --tp 100 --sl 70 --dry-run
```

- Get the `positionPubkey` or `orderPubkey` from `jup perps positions`
- Pass exactly one of `--position` or `--order`. `--order` requires `--limit`; `--position` requires `--tp`, `--sl`, `--add-collateral`, or `--remove-collateral`. `--size` requires `--tp` or `--sl`. `--add-collateral` and `--remove-collateral` are mutually exclusive and can't be combined with `--tp`, `--sl`, or `--order`.
- Without `--size`, `--tp`/`--sl` update the whole-position TP/SL if one exists, otherwise create it. With `--size`, a new partial TP/SL is always created; a position can hold several, up to a server limit (the error says how many). `--size` can't exceed the position size; 99% or more of it closes the whole position size, as on the web.
- `--add-collateral` and `--remove-collateral` keep the position size unchanged. `--add-collateral` is in `--input` token units, `--remove-collateral` in USD. `--input`/`--receive` default to the position's collateral token. `--slippage` (default 200 bps) applies to collateral changes. Amounts outside the server's per-position limits are rejected with the allowed range.
- A limit order's size cannot be edited (the web app doesn't allow it either): cancel and re-open instead.
- `--dry-run` previews the update without signing. For TP/SL, each entry of `updates` carries its own unsigned `transaction`.

```js
// Example JSON response (update limit order):
{
  "action": "update-limit-order",
  "triggerPriceUsd": 64000,
  "signature": "5tPb...qdCD"
}

// Example JSON response (set TP/SL):
{
  "action": "set-tpsl",
  "updates": [
    {
      "type": "tp",
      "action": "created", // or "updated"
      "triggerPriceUsd": 100,
      "sizeUsd": null, // USD size closed by a partial TP/SL; null = whole position
      "signature": "3dV9...8zG1"
    },
    {
      "type": "sl",
      "action": "created",
      "triggerPriceUsd": 70,
      "sizeUsd": null,
      "signature": "7kM2...4pQ3"
    }
  ]
}

// Example JSON response (add/remove collateral):
{
  "action": "remove-collateral", // or "add-collateral"
  "positionPubkey": "3qMZ...83tz",
  "collateralUsd": 8487.41, // collateral after the change
  "collateralDeltaUsd": -300, // net change; negative when removing
  "leverage": 34.55, // leverage after the change
  "liquidationPriceUsd": 114.27,
  "received": "74.07 USDC", // null when adding; accrued borrow fees are settled first
  "feeUsd": 225.93, // includes accrued borrow fees settled by the change (add-collateral: borrow fees plus the open fee)
  "signature": "5YhT...9AKU"
}
// add-collateral also returns "depositUsd": the gross amount deposited. Accrued
// borrow fees come out of it, so collateralDeltaUsd = depositUsd - borrow fees.
```

### Close a position or cancel an order

```bash
# Close entire position (receive collateral token by default)
jup perps close --position <pubkey>

# Close entire position, receive USDC
jup perps close --position <pubkey> --receive USDC

# Partial close (reduce by $5)
jup perps close --position <pubkey> --size 5

# Close all positions
jup perps close --position all

# Cancel a limit order
jup perps close --order <pubkey>

# Cancel a TP/SL order
jup perps close --tpsl <pubkey>

# Close all expired limit orders and reclaim their deposits
jup perps close --order expired

# Dry-run
jup perps close --position <pubkey> --dry-run
```

- Pass exactly one of `--position`, `--order`, or `--tpsl`
- `--receive` defaults to the position's collateral token; must be USDC or the market token (e.g. BTC for a BTC position)
- `--size` for partial close; omit to close entirely. `--size`, `--receive`, and `--slippage` (default 200 bps) apply only to closing a single position
- `--position all` errors when there are no open positions
- `--dry-run` previews the close without signing, showing PnL, fees, and received amount.

```js
// Example JSON response (close/decrease position):
{
  "action": "close-position", // or "decrease-position" for partial
  "positionPubkey": "3qMZ...83tz",
  "sizeReducedUsd": 10.98,
  "pnlUsd": 0.15,
  "pnlPct": 1.37, // percentage; 1.37 means +1.37%
  "received": "0.00015 BTC",
  "receivedUsd": 10.50,
  "feesUsd": 0.007,
  "signature": "5YhT...9AKU"
}

// Example JSON response (close all):
{
  "action": "close-all",
  "signatures": ["5YhT...9AKU", "3Cn8...diEc"]
}

// Example JSON response (close expired orders):
{
  "action": "close-expired-orders",
  "orders": ["9fGh...4kLm"], // expired order pubkeys, empty if none
  "signatures": ["4wYb...drLf"] // sent straight to Solana via your RPC (config set --rpc-url)
}

// Example JSON response (cancel order):
{
  "action": "cancel-limit-order", // or "cancel-tpsl"
  "signature": "4wYb...drLf"
}
```

### JLP: pool info, mint, burn

JLP is the liquidity token of the perps pool; holders earn trading fees. `info` lists only the custodies with a non-zero target weight. Mint and burn transactions are sent straight to Solana through your RPC (`jup config set --rpc-url <url>`), as the web app does.

```bash
jup perps jlp info

# Mint JLP with a pool token (SOL, ETH, BTC, USDC, JUPUSD; default USDC)
jup perps jlp mint --amount 100 --input USDC
jup perps jlp buy --amount 0.5 --input SOL   # alias

# Burn JLP for a pool token (default USDC)
jup perps jlp burn --amount 20 --receive SOL
jup perps jlp sell --amount 20               # alias
```

```js
// Example JSON response (info):
{
  "priceUsd": 4.8358,
  "aprPct": 9.69,
  "apyPct": 10.17,
  "aumUsd": 936106690.12,
  "aumLimitUsd": 3000000000,
  "totalSupply": 193577501.856,
  "aprUpdatedAt": "2026-09-26T12:15:01.000Z",
  "custodies": [
    {
      "asset": "SOL",
      "mint": "So11111111111111111111111111111111111111112",
      "amount": 3927573.99, // tokens held by the pool
      "valueUsd": 451388226.31,
      "weightPct": 48.21,
      "targetWeightPct": 47,
      "utilizationPct": 13.74 // share lent to traders
    }
  ]
}

// Example JSON response (mint):
{
  "action": "mint-jlp",
  "input": "SOL",
  "inputAmount": "0.5",
  "jlpAmount": 12.189827, // JLP received
  "feePct": 0.22,
  "signature": "4xK2...9zH1"
}

// Example JSON response (burn):
{
  "action": "burn-jlp",
  "jlpAmount": "100",
  "receive": "BTC",
  "receivedAmount": 0.00578388,
  "feePct": 0.21,
  "signature": "4xK2...9zH1"
}
```

### JLP loans: borrow USDC against JLP

One loan per wallet: JLP is the collateral, USDC is borrowed. Transactions are sent straight to Solana through your RPC.

```bash
jup perps loans info
jup perps loans positions [--key <name> | --address <wallet>]
jup perps loans history [--key <name> | --address <wallet>] [--limit 20]

# Deposit JLP and borrow USDC (either option alone also works)
jup perps loans borrow --deposit 100 --amount 200

# Repay USDC and/or withdraw JLP ('max' repays everything / withdraws the most allowed once the repay applies)
jup perps loans repay --amount 50
jup perps loans repay --amount max --withdraw max
```

- Amounts are in token units: `--deposit`/`--withdraw` in JLP, `--amount` in USDC. `borrow` needs `--deposit`, `--amount`, or both; `repay` needs `--amount`, `--withdraw`, or both.
- `history --limit` must be a positive integer.
- The loan is liquidated when LTV reaches `liquidationLtvPct`; `liquidationPriceUsd` is the JLP price at which that happens.

```js
// Example JSON response (info):
{
  "jlpPriceUsd": 4.8358,
  "borrowAprPct": 5.83,
  "availableLiquidityUsd": 68082711.03, // USDC available to borrow
  "totalSupplyUsd": 275401550.25,
  "utilizationPct": 61.75,
  "maxLtvPct": 90, // max loan-to-value when borrowing
  "liquidationLtvPct": 95,
  "liquidationPenaltyPct": 2
}

// Example JSON response (positions):
{
  "positions": [
    {
      "positionPubkey": "QeVn...7Bm",
      "collateralAmount": 150000, // JLP
      "collateralUsd": 725396.03,
      "debtAmount": 445409.45, // USDC owed
      "ltvPct": 61.4,
      "liquidationPriceUsd": 3.1257, // JLP price that triggers liquidation
      "maxBorrowAmount": 206141.25, // more USDC you can borrow
      "maxRepayAmount": 449873.47, // USDC that fully repays the loan
      "maxWithdrawAmount": 47567.59 // JLP you can withdraw now
    }
  ]
}

// Example JSON response (history):
{
  "count": 12,
  "history": [
    {
      "time": "2026-10-01T08:22:21.000Z",
      "type": "Repay", // DepositCollateral, WithdrawCollateral, Borrow, Repay, Liquidation
      "amount": 100008.44,
      "token": "USDC",
      "signature": "4AYu...gAYd8"
    }
  ]
}

// Example JSON response (borrow; repay has repaidAmount/withdrawnAmount instead):
{
  "action": "loan-borrow", // or "loan-repay"
  "depositedAmount": "10", // null if not depositing
  "borrowedAmount": "5", // null if not borrowing
  "positionPubkey": "EWUW...C6Ud",
  "collateralAmount": 10, // JLP after this change
  "debtAmount": 5, // USDC owed after this change
  "ltvPct": 10.33,
  "liquidationPriceUsd": 0.5263,
  "signature": "5YhT...9AKU"
}
```

### JLP Delta Neutral vault

A USDC vault run by Neutral Trade that holds JLP with its price exposure hedged. Deposits and withdrawals are requests: the manager processes them daily at 07:00 UTC, deposits are locked for 24h, and withdrawals are paid out after a 72h redeem lock. The CLI builds these transactions itself (the program's Anchor instructions, as the web app does) and sends them straight to Solana through your RPC.

```bash
jup perps delta-neutral info
jup perps delta-neutral history --days 30   # or --days all
jup perps delta-neutral positions [--key <name> | --address <wallet>]

jup perps delta-neutral deposit --amount 100   # USDC, minimum 10
jup perps delta-neutral withdraw --amount 50   # USD value, minimum 10
jup perps delta-neutral withdraw --amount max
```

- `history --days` is a positive integer or `all` (default 30)
- A deposit above the vault's remaining TVL cap is rejected
- `withdraw` below the minimum is rejected unless it covers your whole balance; an `--amount` at or above your balance withdraws everything, like `max`

```js
// Example JSON response (info):
{
  "vaultId": 69,
  "name": "JLP Delta Neutral(Jupiter)",
  "vaultAddress": "GiNbTRuRqvVGEEQGZKMjmwX84LrsbqfzVVNtWYbcZPCY",
  "depositToken": "USDC",
  "apyPct": 0.19, // after fees
  "aprPct": 0.19,
  "tvlUsd": 13707.37,
  "tvlCapUsd": 2000000,
  "sharePriceUsd": 1.000873,
  "roiPct": 0.62,
  "roiSince": "2025-12-15T00:00:00.000Z",
  "maxDrawdownPct": 1.13,
  "sharpeRatio": -1.74,
  "minDepositUsd": 10,
  "minWithdrawUsd": 10,
  "depositLockHours": 24,
  "redeemLockHours": 72,
  "processTimeUtc": "07:00",
  "allocations": [{ "name": "Jupiter", "ratioPct": 92.73, "tvlUsd": 12707.9 }]
}

// Example JSON response (history):
{
  "snapshots": [{ "date": "2026-09-30", "tvlUsd": 13703.94, "sharePriceUsd": 1.005948 }]
}

// Example JSON response (positions); "position" is null without a vault account:
{
  "position": {
    "shares": 50.008364,
    "balanceUsd": 50.052,
    "pendingDepositUsd": 0, // waiting for the next daily processing
    "pendingWithdrawalUsd": 0,
    "netDepositsUsd": 50,
    "earningsUsd": 0.052,
    "feesPaidUsd": 0.064668,
    "withdrawalAvailableAt": null // ISO time a pending withdrawal unlocks
  }
}

// Example JSON response (deposit; withdraw returns "withdraw-request" plus "shares"):
{
  "action": "deposit-request",
  "amountUsd": 100,
  "note": "Pending until the next daily processing at 07:00 UTC; locked for 24h after.",
  "vaultAddress": "GiNbTRuRqvVGEEQGZKMjmwX84LrsbqfzVVNtWYbcZPCY",
  "signature": "5YhT...9AKU"
}
```

### Leaderboard and trader stats

Weekly rankings for the SOL, ETH, and BTC markets (weeks run Monday to Sunday UTC).

- `--asset` defaults to SOL, `--year` to the current year (UTC), `--week` to `current` (or 1-53)
- `leaderboard --sort` is `volume` (default) or `pnl`; `--limit` defaults to 20 and the API returns at most 50 traders
- `stats` takes `--key` or `--address` (default: the active key's wallet)

```bash
# Top traders this week, ranked by volume (the web's default)
jup perps leaderboard --asset BTC

# A past week, ranked by PnL
jup perps leaderboard --asset SOL --year 2026 --week 30 --sort pnl --limit 10

# A wallet's PnL and volume for a market and week
jup perps stats --address <wallet-address> --asset ETH --week current
```

```js
// Example JSON response (leaderboard):
{
  "asset": "SOL",
  "year": 2026,
  "week": "current", // or the week number passed
  "startTime": "2026-09-28T00:00:00.000Z",
  "endTime": "2026-10-04T23:59:59.000Z",
  "marketVolumeUsd": 439813116.76, // whole market's volume for the week
  "sort": "volume",
  "traders": [
    {
      "rank": 1,
      "address": "97u8...uEy3",
      "pnlUsd": -24328.53,
      "volumeUsd": 24941102.11
    }
  ]
}

// Example JSON response (stats):
{
  "address": "AMLz...getj",
  "asset": "SOL",
  "year": 2026,
  "week": "current",
  "startTime": "2026-09-28T00:00:00.000Z",
  "endTime": "2026-10-04T23:59:59.000Z",
  "pnlUsd": 48326.33,
  "volumeUsd": 518839.94
}
```

### Orderbook (JTX) markets: JUP, HYPE, ZEC, SPCX, SNDK, SKHYNIX

Jupiter's orderbook perps run on a separate venue. They live under `jup perps jtx` because they work differently from the SOL/BTC/ETH pool markets: collateral is always USDC and held in an isolated account per market, positions are identified by market (not a pubkey), orders have IDs, and there is no TP/SL. `jup perps open --asset JUP` errors with a pointer here, and `jup perps jtx` rejects SOL, BTC, and ETH the other way.

Orders, cancels, and collateral moves are cross-chain intents: the API builds a Solana transaction, you sign it, and it is submitted to the JTX execute endpoint. After submission the CLI waits for the outcome, as the web does, and exits non-zero if it can't confirm it:

- Market orders succeed only once order history shows a fill. An order cancelled without a fill fails, and so does one (or a cancel) not confirmed within 20 seconds (the error names the signature).
- Limit orders succeed once they rest in the book or show in history.
- Cancels (`close --order`) succeed once the order leaves the open orders, and fail if it filled first.
- Collateral moves (`set`) wait up to 2 minutes for JTX to execute the intent the Solana transaction opened. If the transaction landed but the intent hasn't executed yet, `status` is `"pending"`.

Opening positions is a private beta: the wallet needs at least 69 JUP staked with max lock (checked on-chain before building, as the web does). Closing, cancelling, and collateral changes are not gated.

```bash
jup perps jtx markets
jup perps jtx orderbook --asset JUP --depth 10   # depth 1-25
jup perps jtx positions [--key <name> | --address <wallet>]
jup perps jtx history [--type orders|trades|funding] [--asset JUP] [--limit 20]   # limit 1-100

# Market order: 10 USDC collateral at 3x (size ~ $30)
jup perps jtx open --asset JUP --side long --amount 10 --leverage 3

# Limit order with an explicit USD size
jup perps jtx open --asset HYPE --side short --amount 20 --size 60 --limit 95

# Close fully (market), partly ($25 of size), or with a limit order
jup perps jtx close --asset JUP
jup perps jtx close --asset JUP --size 25
jup perps jtx close --asset JUP --limit 0.36

# Cancel an open order (order ID or client order ID from `positions`)
jup perps jtx close --order <orderId>

# Move USDC in or out of a market's isolated account
jup perps jtx set --asset JUP --add-collateral 20
jup perps jtx set --asset JUP --remove-collateral 10
```

- `open` takes exactly one of `--leverage` or `--size`, and adds to an existing position on the same market. `--amount` is USDC collateral (minimum 10). Leverage is 1.1x up to the market's `maxLeverage`.
- `close` takes exactly one of `--asset` (with optional `--size` and `--limit`) or `--order`. It errors when there is no open position on that market. Without `--limit` it is a market order.
- `set` takes exactly one of `--add-collateral` or `--remove-collateral`.
- Sizing follows the web: a market order is sized against the live order book, so collateral also covers its price impact, and limit prices round to the tick away from you (down for buys, up for sells). Orders outside the market's per-order minimum or maximum quantity/notional are rejected (a full close skips the minimum check).
- Market orders carry a worst price (`priceUsd`) 1% past the mark (best bid/ask when closing); they are rejected when the book is thin (`marketOrders: false` in `markets`), use `--limit` then.
- Deposits are at least 5 USDC; withdrawals are capped at 95% of the account's free balance (and always leave 0.01 USDC).

```js
// Example JSON response (markets):
[
  {
    "asset": "JUP",
    "priceUsd": 0.33001,
    "changePct24h": -0.52,
    "highUsd24h": 0.34195,
    "lowUsd24h": 0.3251,
    "volumeUsd24h": 103374.21,
    "openInterestUsd": 83546.12,
    "maxLeverage": 10,
    "takerFeePct": 0.035,
    "makerFeePct": 0.005,
    "fundingRatePctPerHour": 0.008285, // positive: longs pay shorts
    "nextFundingTime": "2026-10-01T12:00:00.000Z",
    "marketOrders": true // false when only limit orders are accepted
  }
]

// Example JSON response (orderbook):
{
  "asset": "JUP",
  "markPriceUsd": 0.33001,
  "bids": [{ "priceUsd": 0.33055, "size": 45.3 }], // size in JUP
  "asks": [{ "priceUsd": 0.33061, "size": 45.3 }]
}

// Example JSON response (positions):
{
  "positions": [
    {
      "asset": "JUP",
      "side": "long",
      "size": 2665, // in JUP
      "sizeUsd": 879.45,
      "entryPriceUsd": 0.33025,
      "markPriceUsd": 0.33,
      "collateralUsd": 448.53,
      "liquidationPriceUsd": 0.17192,
      "pnlUsd": -0.67,
      "pnlPct": -0.08,
      "fundingAccruedUsd": -0.06
    }
  ],
  "orders": [
    {
      "orderId": "597858975428926611488856", // use with close --order
      "clientOrderId": "5637932369964233",
      "asset": "JUP",
      "side": "long",
      "priceUsd": 0.3241,
      "size": 185.1,
      "remainingSize": 185.1,
      "reduceOnly": false,
      "collateralUsd": 20
    }
  ],
  "accounts": [
    {
      "asset": "JUP", // each market has its own USDC account
      "freeBalanceUsd": 359.85, // withdrawable headroom
      "accountValueUsd": 447.8,
      "leverage": 1.96
    }
  ]
}

// Example JSON response (history --type orders; trades and funding return "trades" / "funding" arrays
// with time, asset, side, priceUsd, size, feeUsd, pnlUsd, signature and
// time, asset, side, size, fundingUsd, fundingRatePct, signature):
{
  "orders": [
    {
      "time": "2026-10-01T07:55:47.000Z",
      "orderId": "5978...8856",
      "asset": "JUP",
      "side": "long",
      "type": "limit", // limit, market, postOnly, liquidation, adl
      "reduceOnly": false,
      "priceUsd": 0.3241,
      "size": 185.1,
      "filledSize": 0,
      "pnlUsd": null,
      "status": "open",
      "signature": "yxTV...TFK" // Solana tx that opened the intent
    }
  ]
}

// Example JSON response (open / close):
{
  "action": "market-order", // limit-order, close-position, decrease-position
  "asset": "JUP",
  "side": "long",
  "size": 90.8, // in JUP
  "sizeUsd": 29.97,
  "collateralUsd": 10, // open only
  "leverage": 3, // open only
  "priceUsd": 0.33341, // limit price, or worst fill price for market orders
  "clientOrderId": "4211830984521",
  "orderId": "6011...2231", // null in --dry-run
  "status": "filled", // open, filled, partially_filled; null in --dry-run
  "filledSize": 90.8,
  "signature": "3dV9...8zG1"
}

// Example JSON response (cancel):
{
  "action": "cancel-order",
  "orderId": "5978...8856",
  "asset": "JUP",
  "status": "cancelled", // null in --dry-run
  "filledSize": 0, // filled before the cancel took effect
  "signature": "4wYb...drLf"
}

// Example JSON response (set):
{
  "action": "add-collateral", // or remove-collateral
  "asset": "JUP",
  "amountUsd": 20,
  "status": "executed", // "pending" if JTX has not applied it yet; null in --dry-run
  "signature": "5YhT...9AKU"
}
```

## Workflows

### Open a position with TP/SL

```bash
jup perps open --asset SOL --side long --amount 10 --input USDC --leverage 3 --tp 100 --sl 70
```

### Check positions then close

```bash
jup perps positions
# Copy the positionPubkey
jup perps close --position <pubkey>
```

### Add TP/SL to an existing position

```bash
jup perps positions
# Copy the positionPubkey
jup perps set --position <pubkey> --tp 100 --sl 70
```

### Place a limit order then update it

```bash
jup perps open --asset BTC --side long --amount 10 --input USDC --leverage 2 --limit 65000
jup perps positions
# Copy the orderPubkey
jup perps set --order <pubkey> --limit 64000
```

### Review recent trades

```bash
jup perps history --asset SOL --limit 10
```

### Add collateral to reduce leverage

```bash
jup perps positions
# Copy the positionPubkey
jup perps set --position <pubkey> --add-collateral 10 --input USDC
```
