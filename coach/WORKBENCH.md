# Private study workbench

Use only your own completed export, after closing **all** poker clients. Keep everything on your own machine in a private, unsynced local directory. The flag is your confirmation. The tool does not inspect running processes. No client connection, network service, ongoing feed, opponent database or live advice is involved. Do not use shared storage, pool exports or publish reports.

## Blind pass

Run from the checkout with Node 20 or later. In these shell examples, replace the paths with private local paths. Use a new directory for each export to avoid overwriting a lock.

```sh
umask 077
mkdir -p .offlocal/session
dir=.offlocal/session
input=/private/completed.txt
flag=--confirm-client-closed
node coach/coinpoker-review.cjs "$flag" --study-decisions "$input" > "$dir/decisions.json"
node coach/workbench.cjs "$flag" queue "$dir/decisions.json" > "$dir/blind.md"
node coach/workbench.cjs "$flag" template "$dir/decisions.json" > "$dir/grades.json"
```

Read only the blind Markdown and grades template during review. Contexts with more sampled decisions come first. Cohort and opaque ID break ties. No dates, winnings or later results enter the order. Each card shows only facts through that decision. The sampler first chooses one eligible decision per hand using the lowest seeded hash rank over its action ordinals. It then balances contexts and action families across hands. Tournament overlap can still correlate observations. Use one seed and one queue per export. A different seed could expose a later decision from a hand you remember. Mark recognized spots unknown. Regenerate old study packets and locks for this workflow. The current pairing receipt covers the ordered blind rows. Older packets may lack that check or the outcome receipt, or include multiple decisions per hand.

Edit each grade by opaque ID. Fill in a short rationale even for unknowns. Keep unknown actions empty. For a hypothesis record one or more coarse actions and the assumptions behind it under the [existing grade contract](README.md). Never fill gaps with a guessed range, missing payout or inferred reveal. Preflop and tournament-specific judgments without suitable evidence should remain unknown. Leave identifiers out of notes.

```sh
node coach/workbench.cjs "$flag" lock "$dir/decisions.json" "$dir/grades.json" > "$dir/locked.json"
```

Stop on any error. The lock uses grade-review directly and requires all grades exactly once. Preserve the original decisions and lock.

## After a successful lock

Use the same unchanged input files in the same order and identical sampler options for both study exports. Use plain aggregate mode without examples.

```sh
node coach/coinpoker-review.cjs "$flag" --study-outcomes "$input" > "$dir/outcomes.json"
node coach/coinpoker-review.cjs "$flag" "$input" > "$dir/aggregate.json"
node coach/workbench.cjs "$flag" report "$dir/decisions.json" "$dir/locked.json" "$dir/outcomes.json" "$dir/aggregate.json" > "$dir/report.md"
```

The report reconstructs and checks the lock before opening the results. It verifies pairing, coverage, sampling and quality counts. The sealed review binds a separate digest of the complete ordered outcome rows, including actions and results. Editing either rows or their receipt fails verification. These hashes detect accidental changes and do not establish authenticity. The report accepts aggregate schemas 1 and 2. Schema 2 requires a matching dataset digest and checks coverage and tournament counts. A schema 1 digest must also match when supplied. For legacy schema 1 without a digest the report warns that counts cannot verify export identity. Even a matching receipt covers accepted hands only. Regenerate from the same trusted export if in doubt.

History amounts are checked in integer hundredths. The workbench and grade commands accept regular local JSON files up to 32 MiB, with a separate 128 MiB limit per saved tree. Each native inspection has a 30-second timeout and 4 MiB output limit. A failure stops the report.

Open Markdown locally. Unknowns and disagreements appear first within each cohort. Use the opaque ID to revisit the decision and your private rationale. Agreement compares action families only. It cannot establish a correct size or a mistake. Full-export tables show hands, voluntary preflop participation, preflop raises and flop participation by position, starting stack and month. Realized results, reviewer prose, raw hands and source IDs stay out of both views.

## Optional saved-tree comparison

Only after locking, append one local JSON batch filename to the report command. Build the repository's native inspector beforehand with `cargo build --locked --release -p solver-cli`. The workbench only invokes `solver show` on existing solutions. No solver search runs. Supply one row per decision and explicit model. The fictional example uses the repository river fixture. Replace the dummy ID with a matching opaque decision ID.

```json
[{
  "id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "solution": "fixture-river.json",
  "sha256": "518e20b153e0b687b064837e9d42b2b6d73c644f09d25678504cd49089e073f7",
  "engineVersion": "0.1.0",
  "formatVersion": 1,
  "oopRange": "KK,A4s,A5s",
  "ipRange": "TT,JJ",
  "payoff": "chips"
}]
```

Check the assumptions, legal sizing tree and target yourself before pinning the entire local solution with `sha256sum`. Paths resolve from the working directory. Keep the batch and models alongside the report for provenance. Each tree must start at the exact visible street with matching board order, pot, effective stack and ranges. Only heads-up whole-chip, zero-rake, unlocked chip models that met their saved target qualify. Prior all-ins, preflop, multiway, ICM and bounty analysis are unsupported. A chip-only exercise cannot answer a payout or bounty question.

The inspector resolves every prior chip token and the exact live hero combo. Unavailable or ambiguous actions, absent reach, model mismatch or missing EV fail the batch. Omit unsupported rows and retain unknowns. Each EV conditions on forcing the recorded action then following that saved profile, measured from its root. With two or more distinct configurations for one ID the report gives the maximum minus minimum conditional EV. With fewer, sensitivity remains unknown. The chip exploitability divided by starting pot must agree with the saved percentage within floating-point rounding and meet the target. Saved convergence is historical metadata. The spread is neither an error bound nor a prediction.
