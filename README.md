# slice-trend

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/dagedao/slice-trend/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/dagedao/slice-trend/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

SliceTrend is a trend-following trading bot for the BTC scalp race on 1-minute bars. It trades Coinbase Wrapped BTC (cbBTC) against USDC with paper money, following a slow dual moving-average crossover (60-bar fast, 240-bar slow), closing positions after 1000 bars at most, and executing each position change as ten equal slices so the trade count reflects real execution. Each average is taken over however many closes have arrived so far, up to its span, so it is defined from the very first bar even though the race sends no warm-up bars. On the dev window it ends +$0.52 with 20 trades and a 2.3% maximum drawdown, passing the developer profit gate.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1 on stdin and stdout: it reads a hello, then one batch per minute, and answers each batch with exactly one reply. To grade it on the dev window, use the competition kit:

```sh
node cli/makefun.mjs grade-local --kit . --bot <this repository> --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=hbm07qwe&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
