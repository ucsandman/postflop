<h1 align="center">postflop</h1>

<p align="center"><strong>A heads-up no-limit hold'em postflop GTO solver whose convergence is measured, never asserted. ChipEV or tournament ICM.</strong></p>

<p align="center">
  <a href="https://postflop-workbench.vercel.app">Workbench</a> ·
  <a href="https://postflop.vercel.app">Site</a> ·
  <a href="https://postflop.vercel.app/#film">Launch film (1:17)</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#correctness">Correctness</a> ·
  <a href="#measured-performance">Benchmarks</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-101010?labelColor=FFE000&style=flat-square" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/engine-Rust-101010?labelColor=FFE000&style=flat-square" alt="Rust engine">
  <img src="https://img.shields.io/badge/runs_in-browser_(WASM)-101010?labelColor=FFE000&style=flat-square" alt="Runs in the browser via WebAssembly">
  <img src="https://img.shields.io/badge/estimated_figures-0-101010?labelColor=FFE000&style=flat-square" alt="Zero estimated figures">
</p>

A Rust engine implementing vector-form Discounted CFR with a full best-response
exploitability calculator, a native CLI, WebAssembly bindings, and a browser
workbench for inspecting solutions. Solve a spot in the browser with nothing to
install, or run the same engine on every core from the command line and open
the result anywhere.

Most solvers tell you they converged. This one runs a separate best-response
calculator against the current average strategy at every report interval and
prints what a perfect opponent could still win, in chips and as a percentage of
the pot. The `[measured]` tag in its output is literal.

## Contents

- [What it does](#what-it-does)
- [Workspace](#workspace)
- [Quick start](#quick-start)
  - [Solve a spot](#solve-a-spot)
  - [Node locking](#node-locking)
  - [Tournament ICM](#tournament-icm)
  - [Inspect a solution](#inspect-a-solution)
  - [Browser workbench](#browser-workbench)
- [Correctness](#correctness)
- [Measured performance](#measured-performance)
- [Tests](#tests)
- [Media kit](#media-kit)
- [Not yet implemented](#not-yet-implemented)
- [License](#license)

## What it does

![Inspector: 13x13 strategy grid with per-combo breakdown](web/docs/screens/01-inspector-grid.png)

Give it a flop, turn, or river spot — board, both ranges, stacks, pot, bet
sizings — and it computes an approximate Nash equilibrium with a **measured
exploitability bound**, then lets you walk the game tree: per-hand strategies,
per-hand EVs, action frequencies, and every runout.

- **Discounted CFR** (Brown & Sandholm 2019): alternating updates, α=1.5 β=0
  γ=2 (configurable), γ-weighted average strategy, optional CFR+-style regret
  floor. Full vector traversal over all hand combos — no sampling in the solve
  path.
- **Exact card removal everywhere.** Fold and showdown evaluation run O(N+M)
  sweeps with per-card weight sums and inclusion–exclusion; ties are handled as
  distinct rank groups. Blocked combos are filtered out of the working vectors
  (1176 live on a flop, 1128 turn, 1081 river), never zero-weighted.
- **Convergence is measured, never asserted.** A best-response calculator,
  separate from the CFR traversal, reports exploitability (both players'
  best-response gains) in chips and as % of pot at every report interval.
  Regret magnitude is never used as a convergence signal.
- **Deterministic parallelism.** The traversal fans out across chance-node
  runouts with rayon using a parallel-map / sequential-reduce design, so solved
  strategies are **bit-identical for every thread count**.
- **Memory-conscious.** Flat arena game tree (no pointer chasing), chance
  tables shared across betting lines by board, and an optional `i16` storage
  mode with per-node scale factors that roughly halves peak memory.
- **Tournament ICM.** Exact Malmuth-Harville equity at every terminal, driven
  by a payout ladder and per-seat stacks. The postflop game stays heads-up; the
  rest of the table enters through the stack vector. ChipEV solves are
  bit-identical to before, gated by `engine/tests/fingerprint.rs`.

## Workspace

```
engine/   the solving library
  cards, range     1326-combo weighted ranges, standard + PioSOLVER notation
  evaluator        7-card hand evaluation (77M evals/sec measured, oracle-verified)
  tree, config     TOML solve spec -> arena betting/chance tree
  terminal         O(N+M) fold/showdown sweeps with exact blocker handling
  game, cfr, br    Game trait, DCFR solver, best-response exploitability
  nlhe             the concrete NLHE game
  iso              suit isomorphism: 22,100 flops -> 1,755 canonical classes
  solution         versioned solution file format with a structure guard
  games/           Kuhn poker + AKQ toy games used to validate the CFR core
cli/      `solver` binary: solve + show
wasm/     the engine compiled to WebAssembly
web/      Next.js browser workbench
```

## Quick start

Requires Rust (stable). For the web UI: Node 20+, `wasm-pack`.

The fastest way in — builds whatever is missing, starts the workbench, and
opens your browser:

```sh
python launch.py
```

Or by hand:

```sh
cargo build --release
```

### Solve a spot

A spot is a TOML file plus optional CLI overrides:

```toml
board = "Qs Jh 2h"
oop_range = "22+,ATs+,KTs+,QTs+,JTs,T9s,98s,ATo+,KJo+"
ip_range = "66+,A9s+,KTs+,QTs+,JTs,ATo+,KQo"
effective_stack = 40.0
starting_pot = 6.0
max_iterations = 600
target_exploitability = 0.5   # stop at 0.5% of pot

[sizings.oop.flop]
bet = { percents = [50.0], allin = false }
[sizings.ip.flop]
bet = { percents = [50.0], allin = false }
raise = { percents = [60.0], allin = false }
# ... per street, per player, separately for bet / raise / donk
```

```sh
solver solve --config spot.toml --report-every 100 --out solution.json
```

```
iter      100  exploitability 0.024258 chips  0.4043% of pot  [measured]
iter      200  exploitability 0.007256 chips  0.1209% of pot  [measured]
=== final report ===
OOP EV: zero-sum -0.3006  pot-share 2.6994  [measured]
IP  EV: zero-sum 0.3006  pot-share 3.3006  [measured]
```

Flags: `--board`, `--oop-range`, `--ip-range`, `--stack`, `--pot`,
`--max-iterations`, `--target-exploitability`, `--report-every`, `--threads`,
`--storage f32|i16`, `--tournament`, `--out`. Every printed exploitability and EV figure comes
straight out of the best-response calculator against the current average
strategy — the `[measured]` tag is literal.

Config also supports: all-in threshold (sizings near a shove collapse into the
shove), raise cap, rake (percent + cap, default zero), DCFR α/β/γ, and
`regret_floor`.

### Node locking

Freeze a strategy at any decision node — per-action frequencies or a full
per-combo distribution — and the solver computes the equilibrium of the rest of
the tree conditional on that play ("villain never bluffs this river"):

```toml
[[locks]]
line = "check,bet:50"      # the node, as an action line from the root
player = 1                 # whose strategy is frozen (0 = OOP, 1 = IP)
freqs = [0.0, 1.0]         # one probability per action, or `strategy = [...]`
                           # for a full per-combo distribution
```

Locks travel inside the solution file (format v2; lock-free solves still write
v1), the structure guard holds stored strategies to them, and reported
exploitability is measured against the locked profile — the locked player
cannot deviate at locked nodes, the other player best-responds normally.

### Tournament ICM

Give it a payout ladder and every remaining seat's stack and each terminal pays
**exact Malmuth-Harville tournament equity** instead of chips, rescaled by the
table's chip count over the prize pool so the numbers stay in chip-sized units
(CSTE). The structure is its own file, so one ladder is reused across boards:

```toml
# bubble.toml — six seats left in a 3-paid SNG
[tournament]
payouts = [500.0, 300.0, 200.0]   # prize per place, 1st first, never increasing
stacks  = [20.0, 32.0, 45.0, 12.0, 8.0, 15.0]   # chips behind at THIS node, seat order
seats   = [0, 1]                  # which seats are OOP and IP in the hand
```

```sh
solver solve --config river.toml --tournament bubble.toml --report-every 200
```

```
iter      200  NashConv 0.014386 cste chips  0.1439% of pot  [measured]
=== final report ===
payoff unit: cste (chip-scaled tournament equity)
NashConv: 0.014386 cste chips  0.1439% of pot  [measured]
  (both players' unilateral best-response gains, summed; the game is general-sum, so zero does not certify a minimum EV)
OOP EV: zero-sum -1.1330  pot-share 25.4120  [measured]
IP  EV: zero-sum 0.2960  pot-share 35.3722  [measured]
OOP seat 0 (20 chips, 25 with this pot)  gain 0.003019 cste chips  bubble factor vs seat 1 1.6165 (required equity 61.78%)  [measured]
IP  seat 1 (32 chips, 37 with this pot)  gain 0.011367 cste chips  bubble factor vs seat 0 1.3996 (required equity 58.33%)  [measured]
icm: 6 seats, 3 paid, 7 terminals mapped  [measured]
```

`--storage i16` works with `--tournament`, but its quantization floor was
measured on chip payoffs only; no i16 parity claim is made for ICM solves yet,
and the report says so.

Only the shape of the ladder matters — the engine divides by the prize pool, so
`[50, 30, 20]` and `[$5000, $3000, $2000]` solve to the same strategy. The
shorter of the two in-hand seats must hold exactly `effective_stack`; the
covering seat may hold more, and its excess rides through every terminal as a
constant. Rake plus ICM is rejected: tournament pots are not raked. Two more
rejections worth knowing before you write a structure file: the ladder is bounded
by the seats that still **have chips**, not by the length of `stacks`, because a
prize nobody can finish for would leak out of the model; and seats times paid
places is bounded by what the ICM subset DP can actually finish, because it is
exponential in the places — 16 seats paying 6 takes 1.3 s to price one bubble-factor
matrix and 18 paying 18 takes 72 s, so both are refused with the cost named.

The bubble factors are quoted at the stacks **with this pot already in** (the
second figure on each seat line), which is the table the payoff map is centred on.
Quoting them off the raw `stacks` reads 1.5062 / 1.3241 here — a different table.

**The headline number changes, and that is the honest part.** Under ICM the two
players' equities do not sum to a constant — equity leaks to the frozen field,
or drains from it — so the game is general-sum and `br[0] + br[1]` bounds
nothing. What is reported instead is **NashConv**: each player's unilateral gain
from deviating while the other stays put, and their sum. Zero NashConv does not
certify a minimum EV, adding a bet size can lower both players' EV, and playing
the equilibrium against a mistake can lose equity. Those are properties of the
game. The model is exact Malmuth-Harville to 32 seats and nothing else: no blind
levels, no future-game simulation, no bounties, equal skill assumed.

Solutions written under a tournament block are format v3 and carry
`payoff_unit: "cste"`, the per-player `gain`, and the structure with its pairwise
bubble-factor matrix. The browser workbench reads all of it, and solves the
chipEV twin of every ICM spot so the two strategies sit side by side.

### Inspect a solution

```sh
solver show --solution solution.json --line "check,bet:50,call"
solver show --solution solution.json --line "check,bet:50" --combo AhKh
```

`show` never re-solves: it rebuilds the deterministic tree from the embedded
config, validates the file against it, and renders a 13×13 rank grid (or one
combo's full action distribution).

#### Offline agent inspection (JSON)

Use the same CLI after a completed hand, against a saved solution of an explicit
heads-up postflop model; no service or model API is required.

```sh
solver show --solution fixture-river.json --json
solver show --solution fixture-river.json --json --line-chips "check,bet:10" --combo KcKd --with-ev
```

The first command emits one versioned JSON object describing the root and its
actions. The second selects the exact OOP decision after an IP bet **to 10 chips**,
then reports the saved action probabilities and computes conditional EVs for
the specified combo. `--line-chips` uses exact street totals (`bet:CHIPS`,
`raise:CHIPS`), not percent or incremental chips; dealt cards form separate
steps (e.g. `check,check,Ah` in a turn-start tree). Every action exposes
`token_chips`, `amount_to_chips`, `chips_added`, and `percent_of_pot`
(the raise sizing is measured against the post-call pot). All-in is a separate
token. The legacy `--line` still means rounded percent; in JSON mode ambiguous
matches and empty steps error instead of guessing. Unoffered sizes and blocked
combos fail rather than substitute another action or hand.

The response includes the full saved assumptions (ranges, board, stacks, sizing,
locks and optional tournament structure); measured-at-save convergence and
whether its target was met; `payoff_unit` (`chips` or `cste`, chip-scaled
tournament equity); and `node.actions`. Frequencies are fractions, not
percentages. `range_frequency` weights the live combos by conditional reach
with card removal. `combo_frequency` is the saved average-strategy probability
for that exact combo, or null if no combo was selected. `--with-ev` is optional
because evaluating subtrees can be expensive; it computes each forced action's
EV assuming both sides follow the saved strategy afterwards, not a new solve.
EVs are null when not requested or no compatible opponent reach exists.
Zero own-strategy reach is explicitly flagged; any available EV then is
counterfactual. Root EVs and convergence are saved metadata, not remeasured by
inspection; a stale or hand-edited file is not proof of an actual equilibrium.

This is a local **post-session study** interface. It does not reconstruct
preflop or multiway strategy, determine ranges from actual opponent hole cards,
or infer a missing tournament payout/stack structure or bounty value. Supply
ranges and modeled sizings deliberately, compare sensitivity across credible
assumptions, and refuse unsupported spots. Do not use it for live play or claim
that a frequency deviation alone caused observed losses. Apply a convergence
quality threshold appropriate to the decision before citing model results.

Runtime errors write a versioned JSON diagnostic on stderr and exit nonzero
with empty stdout; argument-parse errors retain Clap's normal stderr usage.
The text output and solution-file format are unchanged.

### Browser workbench

Hosted at [postflop-workbench.vercel.app](https://postflop-workbench.vercel.app),
or run it locally:

```sh
wasm-pack build wasm --target web --out-dir pkg
cd web && npm install && npm run dev    # http://localhost:3000
```

The workbench opens with a solved turn spot already loaded, and a **guided
tour** (the Tour button in the rail, or [`?tour=1`](https://postflop-workbench.vercel.app/?tour=1))
walks every panel in about two minutes — first visits get offered it
automatically. Load a solution produced by the CLI (or one of the bundled
sample spots), or solve small spots directly in the browser — the engine runs
in a Web Worker with a live exploitability curve and a memory preflight. The inspector gives
you the 13×13 grid with stacked action-frequency bars weighted by live combo
reach, per-combo drill-down with per-hand EVs, a tree navigator, a 52-card
runout selector, and JSON export that round-trips through both the browser and
the CLI. The browser build is single-threaded; the CLI uses every core.

On top of that:

- **EV and regret grid overlays** — color the grid by highest-EV action per
  hand (fading to white where actions are indifferent) or by the chips lost
  taking the worse action.
- **Blocker scores** — how holding your two cards shifts the opponent's action
  frequencies at this node, plus a ranking of your range by blocker effect.
- **Runout hotness** — the turn/river card selector colored green/red by how
  each runout shifts hero EV (range-wide or for one selected combo), with
  arrow-key stepping between sibling runouts.
- **Trainer** — self-contained: pick a sample spot or set up any board, ranges
  and stacks right in the tab, and it starts dealing the moment the solve
  converges. Answer and get graded by EV loss (Best → Blunder tiers) with a
  running session score and a worst-hands-first review list. Every spot shows
  its table context — positions, starting stacks, the preflop action, live
  range widths, and the VPIP/PFR profile each range models. Filters for seat,
  "close decisions only", and an exact hand of your choice (type `AhKd` and
  every deal holds it).
- **Node locking** — lock the inspected node to its displayed strategy, then
  re-solve to see the exploit; pending locks are validated against the spot
  they were captured on.
- **Deep links** — the tab, node, and selected combo live in the URL, so any
  view is shareable and survives reload.

![Runout selector](web/docs/screens/03-runout-selector.png)

## Correctness

The engine was validated through four gated milestones, in order, each with
its committed test evidence:

1. **Kuhn poker** — converges to the known analytic equilibrium family
   (exploitability 0.002% of pot; K-bet = 3× J-bet; game value −1/18).
2. **AKQ half-street game** — matches the closed-form equilibrium derived from
   the indifference conditions, including the boundary case B ≥ P where the
   Nash set is a segment rather than a point.
3. **River spot** — indifference conditions verified against hand algebra for
   named combos (bluff EV = check EV, call EV = fold EV within 1e-3), bluff
   ratio 1/3 and MDF 1/2 recovered on a blocker-free construction.
4. **Full flop spot** — 830k-node tree, exploitability falls monotonically
   (decade envelope) from 16.5% to 0.22% of pot, zero-sum to 7e-7,
   bit-identical across 1/8/24-thread pools.

Beyond the milestones: the 7-card evaluator is verified against a slow
reference on 1,000,000 random hands *and* exhaustively on all 2,598,960
five-card hands (zero mismatches); the terminal sweeps are property-tested
against naive O(N·M) oracles at full 1081-combo width; suit isomorphism is
exhaustively checked over all 22,100 flops; and a fixed-point regression pins
chance-edge weighting to per-pair conditional probabilities (a spot holding an
unbeatable royal flush solves to exactly +half-pot at flop, turn, and river
starts).

Approximations are labeled as approximations: `i16` storage documents its
quantization floor, and the config's `turn_chance_sampling` flag is
**refused** by the CLI until an exact-labeled sampling mode exists — the
solver never silently approximates.

## Measured performance

All numbers measured on a 24-logical-core Windows machine (see the benchmark
harnesses in `engine/examples/`; nothing here is estimated):

| Workload | Result |
| --- | --- |
| 7-card evaluation | 77M evals/sec (10M-hand pool, best of 3 passes) |
| Full flop solve (830k nodes, 305v196 combos) | 2524 ms/iter @ 1 thread → 370 ms/iter @ 24 (6.8×) |
| Peak memory, same spot | 1513 MB (f32 storage; ~0.52× with `--storage i16`) |
| Turn spot (1,881 nodes) to 0.12% of pot | 0.2 s |
| Toy river spot, 20k iterations + 200 BR reports | 32 ms |

```sh
cargo run -p engine --release --example solve_flop -- engine/examples/configs/milestone4.toml 400
```

## Tests

```sh
cargo test --release --workspace
cd web && npm test               # web unit tests (grid/range/trainer/config math)
# heavyweight, run explicitly:
cargo test -p engine --release verify_1m -- --ignored --nocapture   # evaluator vs oracle, 1M hands
cargo test -p engine --release milestone4 -- --ignored --nocapture  # full flop solve (~3 min, ~1.5 GB)
```

## Play a hand

[PokerClaw](https://github.com/ucsandman/PokerClaw) is a separate local game against an AI opponent.
Play a hand there, then set up a comparable spot here to study the strategy.
There is no automatic hand import.

## Not yet implemented

Aggregate reports across the 1,755 canonical flops, and preflop solving (which
needs bunching effects, heavier abstraction, and disk-backed storage — a
separate project by design).

Multiway is not implemented and is not planned here. With three or more players
CFR minimizes external regret and converges to the set of coarse correlated
equilibria, not Nash, and no exploitability bound exists to report — so the
tournament support above puts the whole table into the ICM stack vector and
keeps the postflop tree heads-up. Per-seat stacks inside the tree (side pots)
are a separate project for the same reason.

## License

MIT

## Offline tournament hand-history review

For a dependency-free, aggregate JSON review of completed CoinPoker NLH
hand histories, see [the coach importer](coach/README.md). It validates pot and
payout arithmetic and keeps raw inputs local. Study findings are descriptive;
use the solver for supported heads-up postflop models, not preflop or live play.
For personal study with the client fully closed, the importer also emits
[separate blind decision and outcome packets](coach/README.md#blind-review-packets-for-a-retrospective-coaching-session).
