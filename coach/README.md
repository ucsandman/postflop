# Completed-hand review (offline)

A dependency-free Node.js CLI for importing completed CoinPoker tournament
hand-history text exports and producing an aggregate, machine-readable study
report. It does not connect to the client, watch active play, place bets,
estimate monetary ROI, call a model, or upload data. The input files are opened
read-only. Use for post-session study only.

    node coach/coinpoker-review.cjs part1.txt part2.txt > review.json
    node coach/coinpoker-review.cjs --v2 part1.txt part2.txt > coverage.json
    node coach/coinpoker-review.cjs --examples --confirm-client-closed part1.txt part2.txt > private-review.json
    node --test coach/coinpoker-review.test.cjs

`--examples` adds private hand IDs, hero hole cards and validation-error
samples for manual review. Do not publish or share these without the player's
permission. Neither the input nor output belongs in a public Git repository.
The default report is aggregate-only and never includes opponent identities.
Use synthetic fixtures for development.

## Aggregate schema v2

Run only after closing the client. Keep receipts private, including file hashes.
The default and `--v1` retain the original aggregate fields. Use `--v2` for
the expanded coverage and analytics below. Both versions add `datasetDigest`
using the same order-independent accepted-hand receipt as schema 1 study
packets. Compare these digests locally before combining reports. Matching
quality counts alone cannot establish that the inputs match. The digest
covers accepted normalized lines only, excludes subsequent duplicate IDs,
and does not authenticate the source. A change to which duplicate occurs
first may change it. Keep even this single digest private. Decision, outcome
and grade packets retain schema 1.

### Validation scope for all modes

* Chip amounts use complete unsigned tokens with up to two decimals and
  optional thousands grouping. Header blinds must match posts capped by
  remaining chips. A declared positive ante requires a recorded ante and
  checks each ante amount up to the remaining stack. Ante payer rules and
  tournament structure are not inferred.
* `raises X to Y` requires X to equal the increase over the prior wager.
  `ALLIN` is an incremental amount consuming the remaining stack before
  returns. Continuing players with chips must match outstanding wagers
  and act when multiple stacks can act. Folded seats cannot collect.
* Street boards extend the previous visible cards. Check for collisions
  with Hero and explicit two-card reveals. Multiple runouts, inconsistent
  boards, ambiguous amount suffixes and unknown action syntax are quarantined.
* Recorded returns must equal the unmatched street commitment, including
  folded contributions when computing the match. Contested pots cannot
  carry unmatched chips to another street or award. Stack limits are exact
  even where pot reconciliation allows rounding. Main and side pot awards
  reconcile in total. The importer cannot certify
  side-pot eligibility, showdown winners, complete turn order, minimum raise
  or reopening rules. A reconciled hand has passed these checks only.

### Additional v2 fields

* `coverage.files` follows argument order (one-based index, no paths). Bytes
  and SHA-256 cover the original file. Missing or failed reads have null hashes.
  Empty, unrecognized, partial (nonblank preamble), missing and unreadable
  files set exit 1. Inspect the aggregate receipt for usable prefixes. Packet
  modes withhold output on these errors. Unrecognized text within a block
  belongs to that hand. A successful read does not imply complete coverage.
* Each CoinPoker hand marker counts once. Headers = unique + duplicates +
  unidentified. First parseable ID wins across files, even if rejected.
  Headers = accepted + duplicates + unsupported + quarantined (including
  unidentified). Reasons overlap. Each rejected block has one combination.
  Unsupported game labels are allowlisted to prevent input text leaking.
  Dates and months cover accepted hands in export-local calendar time only.
* Streaming keeps one hand (up to 1,024 lines and 256 Ki UTF-16 code units).
  Oversize blocks are quarantined. Exact deduplication stores up to one million
  IDs and tournament summaries up to 500,000 group/ID pairs. Exceeding either
  limit stops the run without a report.
* `position_start` covers all accepted hands. `first_context` covers first
  preflop decisions. The latter and `unopened`, `open_faced`,
  `clean_open_faced` and `opener_faced_three_bet` use the pipe-separated
  fields in `measures.context`. Effective is the smaller of two active
  starting stacks after antes (blind and street commitments included).
  Three or more active players give unknown. Active includes all-ins.
  Open size uses the study sampler bands with 0.01 BB tolerance.
* `open_faced` includes exactly one raise before Hero's first decision.
  Clean excludes both limps and callers. `three_bet_response` counts
  responses to one raise with chips beyond the call for Hero and at least
  one rival able to cover more. Raises are observed three-bets. This is
  a chip-based filter and does not reconstruct reopening rights.
  `opener_faced_three_bet` includes Hero opening over limps.
* `saw_flop` records heads-up or multiway at flop entry. `street_response`
  splits the first bet or raise faced each street by street, flop entry,
  current field and bet fraction of pot immediately before that bet.
  Raises have their own label. `hero_bet_size` splits bets by street,
  current field and fraction. Action sums describe selected hands only.
* `clusters.rollups` groups by tournament ID within each split, including
  months. The range recomputes hand-weighted BB/100 dropping one ID at a
  time. It measures sensitivity only. Positive cluster sums describe
  observed hands, never tournament finishes. Hypotheses rank up to five
  position/starting-stack groups by lowest total observed BB, even when
  positive. No payout, stage, ICM or bounty assumptions are made.

## Shared aggregate fields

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
## Blind review packets for a retrospective coaching session

Close the poker client completely before opening study tools. CoinPoker's
[third-party tools policy](https://coinpoker.com/third-party-tools/) restricts
gameplay-related training while the client is open and mass player analysis.
Review only the player's own completed exports for personal study, not a pooled
opponent database or a live assistant. Obtain any necessary permission before
sharing a player's history or providing third-party coaching.

For an independent review, use two **separate** outputs with identical inputs,
seed and sample settings. The acknowledgement flag is not a technical guarantee
that the client is closed; the operator must actually close it.

    node coach/coinpoker-review.cjs --study-decisions --confirm-client-closed --study-seed=personal-study --study-limit=3 --study-max=180 completed.txt > decisions.json
    node coach/coinpoker-review.cjs --study-outcomes --confirm-client-closed --study-seed=personal-study --study-limit=3 --study-max=180 completed.txt > outcomes.json

Supply only the decision file to a local reviewer. It has no source hand IDs,
actual decision choice, realized result, showdown information, future runouts,
tournament name or opponent identities. It includes hero's known cards, visible
board, action history up to (not including) the sampled decision, forced blinds,
pot, call amount, active seats' positions and action-time stacks. Exact
remaining effective stack is emitted for two active players; multiway
opponents are represented by a min/max range rather than a fabricated scalar.

Sample families currently cover:

- first unopened preflop decision, by position and hero starting stack;
- BB facing one clean opener only: no prior limps, no calls after raise, exactly
  two active players; grouped by opener position, effective street-start stack
  and opening size;
- eligible heads-up flop, turn and river first unbet / first facing-bet spots,
  grouped by role and street-root effective stack.

The sampler uses a deterministic seed-based hash rank and balances context and
actual actions internally, without exposing the actual action stratum in the
blind file. At most the specified number per stratum, one per tournament within
that stratum, are retained; the overall sample is capped. Sampling is bounded
and does not rank by outcome. It is a diagnostic study set, not a population
frequency or unbiased EV estimate. Subsets remain dependent within tournaments.

For each ID, record the reviewer's rationale, uncertainty, model assumptions
and method before reading outcomes. Do not ask the reviewer to invent missing
payout data, range information, future cards or solver results. The outcomes
file then joins by opaque ID and supplies the source hand ID, recorded choice
and whole-hand result. Both files carry an identical **pairingDigest** over the
accepted-hand receipt, outcome digest, sampling settings and ordered blind
rows including seed-derived IDs. Regenerate both packets and the grade
template for this version before beginning a review. Keep the original
decision order for locking. Reject a mismatched pair. The receipt helps detect mismatches; it is not a signature or proof of
export authenticity.

For supported heads-up postflop packets, the solver block provides board,
street-root pot, effective stack, hero OOP/IP role and exact observed action/card
path in chip units. Its status is `requires_explicit_model`: the reviewer must
supply credible ranges and available counterfactual sizings, then solve and use
`solver show --json --line-chips ... --combo ... --with-ev`. Do not infer the
opponent's range from a later reveal. If the exact action is not available in a
model, reject rather than rounding it to a neighboring size. Preflop, multiway,
missing ICM information and PKO bounty EV are not automatically solved.

Keep decisions and outcomes private, never as public Git fixtures, and refrain
from forwarding either to external AI providers without the player's
authorization. All repository tests use fictional data.
### Record the review before unblinding

A reviewer should inspect only the decision file. Ask it to produce a JSON object
with exactly `schemaVersion: 1`, the input `pairingDigest`, and `grades` covering
every opaque decision ID exactly once. Each grade has only:

- `id`: the opaque decision ID from the blind file;
- `status`: `hypothesis` or `unknown`;
- `preferredActions`: an array of coarse action families (fold, check, call,
  bet, raise, allin); an unknown grade must have an empty array;
- `rationale`: concise reasoning from facts visible at the decision;
- `assumptions`: an array of explicit assumptions.

Reviewer instructions: do not open outcomes, the original raw history, or
future cards. A preflop, multiway, PKO or missing-ICM decision without an
appropriate model can be unknown. Prefer unknown over unsupported certainty.
If a model is available, independently inspect its ranges and convergence.
Keep actual solver evidence separately; this grade schema is a hypothesis
contract, not a claim that a given action was uniquely optimal or +EV.

Lock the grades in a distinct file before examining outcomes:

    node coach/grade-review.cjs --confirm-client-closed lock decisions.json grades.json > locked-review.json

Then join the sealed review to the separate outcome file:

    node coach/grade-review.cjs --confirm-client-closed unblind locked-review.json outcomes.json > joined-review.json

The lock checks exact ID coverage and grade shape, records a digest of the
blind decisions, and seals the grades. A mismatched dataset/pairing receipt,
missing ID, duplicate or changed lock refuses to unblind. These are integrity
checks against accidental file edits, not authentication or proof that the
reviewer was honestly blind.

The joined report counts hypothesis agreement/disagreement/unknown by
cohort, and shows both chosen action and observed chips. Those counts refer to
the deliberately balanced sample, not population frequencies. Action-family
agreement ignores size unless the reviewer explicitly chose all-in; a
different action is a study lead, not an error established by equilibrium.
Realized results remain separate from decision quality. Consult aggregate
frequencies and a suitable solver/model before deriving drills. No wagering
or future profit is predicted.
