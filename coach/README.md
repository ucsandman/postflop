# Completed-hand review (offline)

A dependency-free Node.js CLI for importing completed CoinPoker tournament
hand-history text exports and producing an aggregate, machine-readable study
report. It does not connect to the client, watch active play, place bets,
estimate monetary ROI, call a model, or upload data. The input files are opened
read-only. Use for post-session study only.

    node coach/coinpoker-review.cjs part1.txt part2.txt > review.json
    node coach/coinpoker-review.cjs --examples part1.txt part2.txt > private-review.json
    node --test coach/coinpoker-review.test.cjs

`--examples` adds private hand IDs, hero hole cards and validation-error
samples for manual review. Do not publish or share these without the player's
permission. Neither the input nor output belongs in a public Git repository.
The default report is aggregate-only and never includes opponent identities.
Use synthetic fixtures for development.

## Schema v1

* `quality`: number of seen headers, duplicates (global hand-ID deduplication),
  unsupported variants, rejected hands, and `valid_NLH`. A row is included
  only after its observed header, hero cards, position, action/contribution
  checks, pot total and collected payout reconcile (two hundredths tolerance).
  This is not a full rules engine or a guarantee all exported data is complete.
* `distinctTournamentIds` counts unique identifiers found in accepted hands,
  not entries, re-entries, cashes or final tournament results.
* `months` counts accepted hands by recorded calendar month; missing months
  are coverage unknown, not proof that no play occurred.
* `groups` are descriptive counts, observed action totals and realized net
  tournament-chip BB. `netBB` is realized result including ante/blind
  contributions, not solver EV or dollars. `squares` permits descriptive
  dispersion calculation; hand independence should not be assumed.
* `overall` and `position|...` give hands, VPIP, PFR, saw flop/turn/river,
  observed hero show/muck and payout counts. Positions are from actual occupied
  seats and button; blind identities are checked. Stack bins use hero's starting
  stack, not effective stack.
* `RFI|...` is hero's first preflop decision in a pot without previous voluntary
  calls or raises; excludes the big blind. Opening limps are separate calls.
* `vs_open|...` is the first preflop decision facing one prior raise.
  `BB_vs_single_open` additionally excludes calls made after the raise
  (prior limps are not excluded). Opener-position and stack splits are available.
* `RFI_faced_3bet|...` is the initial opener's first later decision when facing a
  second raise. C-bet and turn-follow-up counts are observed opportunities, split
  heads-up and multiway; postflop first-facing-bet includes check-then-face-bet.
* `river_closed_call|...` includes full HU river calls ending recorded action;
  its outcome is realized payout minus the call, not whole-hand result, not EV.
  It is selected on the choice to call and cannot validate folding or forecast
  future results. Side pots, rake and incomplete payout records can change
  interpretation; these are tournament histories.

## Use with Postflop and agents

First use this importer to identify repeated study patterns, then request a
small, stratified review of completed hands rather than passing a huge raw
history to an LLM. Postflop solves a supplied heads-up postflop model, not
preflop opening ranges, multiway pots, PKO bounty EV or missing tournament
payout/field state. A spot should preserve the exact known board, starting pot,
effective stacks, observed bet sizes, range assumptions, payoff unit, and
measured convergence. Reject unsupported spots. Never claim historical
frequencies establish equilibrium targets or realized net chip loss is a
counterfactual EV loss. Study both wins and losses, with no future card leakage
or showdown holdings in the agent's decision-time context.

Report a hypothesis with a denominator and representative hand IDs; measure
improvement offline with independent, later completed histories, not a promise
of profitability.
