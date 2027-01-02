//! `solver show`: inspect a saved solution without re-solving.
//!
//! Reloading only ever rebuilds deterministic structure — [`NlheGame::new`] parses
//! the embedded config and builds the tree and board tables, exactly like a fresh
//! solve's setup phase, but the CFR solver itself is never constructed or run.

use std::collections::HashMap;
use std::path::PathBuf;

use clap::Args;
use engine::cards::{self, Card, RANK_CHARS};
use engine::nlhe::NlheGame;
use engine::solution::{NodeStrategy, Solution};
use engine::tree::{Action, ActionLabel, GameTree, NodeKind};

#[derive(Args)]
pub struct ShowArgs {
    /// Path to a saved solution file.
    #[arg(long)]
    solution: PathBuf,

    /// Action path from the root, comma-separated, e.g. "check,bet:75,call".
    /// "bet:PCT"/"raise:PCT" match the sizing whose percent-of-pot rounds to PCT;
    /// "fold"/"check"/"call"/"allin" match literally. Omit to show the root.
    #[arg(long)]
    line: Option<String>,

    /// Exact action/card path from the root. bet:CHIPS / raise:CHIPS name the
    /// exact street total, not percent of pot; chance steps name the dealt card.
    #[arg(long, conflicts_with = "line")]
    line_chips: Option<String>,

    /// Emit one versioned JSON result rather than the human-readable grid.
    #[arg(long)]
    pub json: bool,

    /// Compute conditional action EVs for a selected combo under the saved
    /// strategy; can be expensive, so off by default. Requires --json --combo.
    #[arg(long, requires_all = ["json", "combo"])]
    with_ev: bool,

    /// Print this exact combo's action distribution instead of the rank grid,
    /// e.g. "AhKh".
    #[arg(long)]
    combo: Option<String>,
}

pub fn run(args: ShowArgs) -> Result<(), String> {
    let sol = Solution::load(&args.solution)?;
    let game = NlheGame::new(&sol.config)?;
    let tree = game.tree();
    let node = match args.line_chips.as_deref() {
        Some(line) => tree.resolve_line(line)?,
        None => navigate(tree, args.line.as_deref(), args.json)?,
    };
    if args.json {
        return crate::inspect::write_json(&sol, &game, node, args.combo.as_deref(), args.with_ev);
    }
    let by_node: HashMap<u32, &NodeStrategy> = sol.nodes.iter().map(|n| (n.node, n)).collect();
    print_node_header(&game, node);

    let NodeKind::Decision { player, actions } = &tree.node(node).kind else {
        if args.combo.is_some() {
            return Err(format!(
                "node {node} is not a decision node; --combo has nothing to show"
            ));
        }
        println!(
            "node {node} is not a decision node ({:?}); nothing to show.",
            tree.node(node).kind
        );
        return Ok(());
    };
    let ns = by_node.get(&node).copied().ok_or_else(|| {
        format!("node {node} is a decision node but has no strategy recorded in this solution file")
    })?;

    // The solution file's own self-consistency (strategy.len() == actions * its
    // own combo_count) is checked at load time by `Solution::validate_structure`,
    // but that never compares against this rebuilt tree's actual live-combo count
    // for this node. A stale or hand-edited file can pass that check yet still
    // disagree with reality, which would otherwise index `ns.strategy`
    // out of bounds below. Guard it here, once, before either display path reads it.
    let live_combo_count = game.live_combos(node, *player).len();
    let expected_len = actions.len() * live_combo_count;
    if ns.strategy.len() != expected_len {
        return Err(format!(
            "node {node}: solution file strategy length {} does not match {} actions x {} live \
             combos (expected {expected_len}); the file's combo_count ({}) disagrees with this \
             config's rebuilt tree — it is stale or was hand-edited",
            ns.strategy.len(),
            actions.len(),
            live_combo_count,
            ns.combo_count,
        ));
    }

    match &args.combo {
        Some(combo) => print_combo(tree, node, *player, actions, ns, &game, combo),
        None => {
            print_rank_grid(tree, node, *player, actions, ns, &game);
            Ok(())
        }
    }
}

/// Walks `line` (comma-separated action tokens) from the root, matching each token
/// against the decision node it lands on. Empty or absent `line` means the root.
fn navigate(tree: &GameTree, line: Option<&str>, strict: bool) -> Result<u32, String> {
    let mut node = tree.root();
    let Some(line) = line else { return Ok(node) };
    if strict && !line.trim().is_empty() && line.split(',').any(|t| t.trim().is_empty()) {
        return Err("line contains an empty step".to_string());
    }
    for (step, token) in line
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .enumerate()
    {
        let NodeKind::Decision { player, actions } = &tree.node(node).kind else {
            return Err(format!(
                "line step {step} (\"{token}\"): node {node} is not a decision node ({:?})",
                tree.node(node).kind
            ));
        };
        // Preserve the legacy display behavior, but machine-readable selection
        // must not silently choose between rounded-percent collisions.
        if strict {
            let matches = actions.iter().filter(|a| action_matches(tree, node, *player, actions, a, token)).count();
            if matches > 1 {
                return Err(format!("line step {step} ({token:?}) is ambiguous at node {node}; use --line-chips"));
            }
        }
        let idx = actions.iter().position(|a| action_matches(tree, node, *player, actions, a, token)).ok_or_else(|| {
            let have: Vec<String> = actions
                .iter()
                .map(|a| describe_action(tree, node, *player, actions, a))
                .collect();
            format!(
                "line step {step}: no action matches \"{token}\" at node {node}; have [{}]",
                have.join(", ")
            )
        })?;
        node = actions[idx].child;
    }
    Ok(node)
}

/// Matches one `--line` token against the actions available at a node. Literal
/// tokens (`fold`/`check`/`call`/`allin`) match by label; `bet:PCT`/`raise:PCT`
/// match the sizing whose percent-of-pot (see [`action_percent`]) rounds to `PCT`.
fn action_matches(
    tree: &GameTree,
    node: u32,
    player: u8,
    actions: &[Action],
    action: &Action,
    token: &str,
) -> bool {
    let low = token.to_ascii_lowercase();
    if let Some(pct_str) = low.strip_prefix("bet:") {
        return matches!(action.label, ActionLabel::Bet(_))
            && pct_str.trim().parse::<i64>().ok().is_some_and(|want|
                action_percent(tree, node, player, actions, action).map(|p| p.round() as i64) == Some(want));
    }
    if let Some(pct_str) = low.strip_prefix("raise:") {
        return matches!(action.label, ActionLabel::Raise(_))
            && pct_str.trim().parse::<i64>().ok().is_some_and(|want|
                action_percent(tree, node, player, actions, action).map(|p| p.round() as i64) == Some(want));
    }
    let want_label = match low.as_str() {
        "fold" => ActionLabel::Fold,
        "check" => ActionLabel::Check,
        "call" => ActionLabel::Call,
        "allin" => ActionLabel::AllIn,
        _ => return false,
    };
    action.label == want_label
}

/// Percent-of-pot for a bet or raise action, computed the same way
/// [`engine::config::SolveConfig`]'s sizing tables define it (see that module's
/// docs): a bet's percent is against the pot at this node; a raise's percent is
/// against the pot as it would be after calling. `None` for fold/check/call/all-in,
/// which are matched literally rather than by percent.
pub(crate) fn action_percent(
    tree: &GameTree,
    node: u32,
    player: u8,
    actions: &[Action],
    action: &Action,
) -> Option<f64> {
    let n = tree.node(node);
    match action.label {
        ActionLabel::Bet(amount) => Some(100.0 * amount / n.pot),
        ActionLabel::Raise(_) => {
            let call = actions.iter().find(|a| matches!(a.label, ActionLabel::Call))?;
            let post_call_pot = tree.node(call.child).pot;
            let to_call = post_call_pot - n.pot;
            let added = n.stacks[player as usize] - tree.node(action.child).stacks[player as usize];
            let increment = added - to_call;
            Some(100.0 * increment / post_call_pot)
        }
        _ => None,
    }
}

/// Short grid/legend code: "F"/"X"/"C"/"A" or "B<pct>"/"R<pct>".
fn short_code(tree: &GameTree, node: u32, player: u8, actions: &[Action], action: &Action) -> String {
    match action.label {
        ActionLabel::Fold => "F".to_string(),
        ActionLabel::Check => "X".to_string(),
        ActionLabel::Call => "C".to_string(),
        ActionLabel::AllIn => "A".to_string(),
        ActionLabel::Bet(_) => {
            let pct = action_percent(tree, node, player, actions, action).unwrap_or(f64::NAN);
            format!("B{}", pct.round() as i64)
        }
        ActionLabel::Raise(_) => {
            let pct = action_percent(tree, node, player, actions, action).unwrap_or(f64::NAN);
            format!("R{}", pct.round() as i64)
        }
    }
}

fn describe_action(tree: &GameTree, node: u32, player: u8, actions: &[Action], action: &Action) -> String {
    match action.label {
        ActionLabel::Fold => "fold".to_string(),
        ActionLabel::Check => "check".to_string(),
        ActionLabel::Call => "call".to_string(),
        ActionLabel::AllIn => "allin".to_string(),
        ActionLabel::Bet(amount) => {
            let pct = action_percent(tree, node, player, actions, action).unwrap_or(f64::NAN);
            format!("bet:{} ({amount:.2} chips, {pct:.1}% pot)", pct.round() as i64)
        }
        ActionLabel::Raise(amount) => {
            let pct = action_percent(tree, node, player, actions, action).unwrap_or(f64::NAN);
            format!("raise:{} (to {amount:.2} chips, {pct:.1}% pot)", pct.round() as i64)
        }
    }
}

fn label_text(label: ActionLabel) -> String {
    match label {
        ActionLabel::Fold => "fold".to_string(),
        ActionLabel::Check => "check".to_string(),
        ActionLabel::Call => "call".to_string(),
        ActionLabel::AllIn => "all-in".to_string(),
        ActionLabel::Bet(x) => format!("bet to {x:.2}"),
        ActionLabel::Raise(x) => format!("raise to {x:.2}"),
    }
}

fn print_node_header(game: &NlheGame, node: u32) {
    let n = game.node_at(node);
    println!(
        "node {node}: street {:?}  board {}  pot {:.2}  stacks [OOP {:.2}, IP {:.2}]",
        n.street,
        cards::cards_to_string(game.board_at(node)),
        n.pot,
        n.stacks[0],
        n.stacks[1]
    );
}

/// `(high_rank, low_rank, suited)`. Pairs always come out `suited = false` since a
/// pair's two cards necessarily differ in suit.
fn bucket_key(a: Card, b: Card) -> (u8, u8, bool) {
    let (ra, rb) = (cards::rank(a), cards::rank(b));
    let suited = cards::suit(a) == cards::suit(b);
    if ra >= rb {
        (ra, rb, suited)
    } else {
        (rb, ra, suited)
    }
}

/// 13x13 rank grid: per cell, the dominant action and its frequency, averaged
/// uniformly (weight 1 per combo) over the live combos in that cell — the same
/// convention the engine's own tests use for per-bucket frequencies.
fn print_rank_grid(
    tree: &GameTree,
    node: u32,
    player: u8,
    actions: &[Action],
    ns: &NodeStrategy,
    game: &NlheGame,
) {
    let combo_count = ns.combo_count as usize;
    let codes: Vec<String> = actions
        .iter()
        .map(|a| short_code(tree, node, player, actions, a))
        .collect();

    let mut buckets: HashMap<(u8, u8, bool), Vec<usize>> = HashMap::new();
    for (i, &(a, b)) in game.live_combos(node, player).iter().enumerate() {
        buckets.entry(bucket_key(a, b)).or_default().push(i);
    }

    const COL_WIDTH: usize = 9;
    print!("     ");
    for g in 0..13 {
        print!("{:>COL_WIDTH$}", RANK_CHARS[12 - g]);
    }
    println!();
    for g_row in 0..13usize {
        print!("{:>4} ", RANK_CHARS[12 - g_row]);
        for g_col in 0..13usize {
            let rank_row = (12 - g_row) as u8;
            let rank_col = (12 - g_col) as u8;
            let key = if g_row == g_col {
                (rank_row, rank_row, false)
            } else if g_row < g_col {
                (rank_row, rank_col, true)
            } else {
                // Offsuit half: rank_row < rank_col here, but `bucket_key` always
                // orders its tuple (high_rank, low_rank) — match that order.
                (rank_col, rank_row, false)
            };
            let cell = match buckets.get(&key) {
                None => "--".to_string(),
                Some(slots) if slots.is_empty() => "--".to_string(),
                Some(slots) => {
                    let (mut best_a, mut best_freq) = (0usize, -1.0f32);
                    for a in 0..actions.len() {
                        let f = slots
                            .iter()
                            .map(|&i| ns.strategy[a * combo_count + i])
                            .sum::<f32>()
                            / slots.len() as f32;
                        if f > best_freq {
                            best_freq = f;
                            best_a = a;
                        }
                    }
                    // Explicit separator: a 4-char code (e.g. "B100") plus a 3-digit
                    // frequency (100%) would otherwise touch with no gap.
                    format!("{:<4} {:>3.0}%", codes[best_a], best_freq * 100.0)
                }
            };
            print!("{cell:>COL_WIDTH$}");
        }
        println!();
    }
    println!();
    let legend: Vec<String> = codes
        .iter()
        .zip(actions)
        .map(|(c, a)| format!("{c}={}", label_text(a.label)))
        .collect();
    println!("legend: {}", legend.join("  "));
}

/// One combo's exact action distribution at `node`.
fn print_combo(
    tree: &GameTree,
    node: u32,
    player: u8,
    actions: &[Action],
    ns: &NodeStrategy,
    game: &NlheGame,
    combo: &str,
) -> Result<(), String> {
    let parsed = cards::parse_cards(combo).map_err(|e| format!("--combo {combo:?}: {e}"))?;
    if parsed.len() != 2 {
        return Err(format!("--combo {combo:?} must name exactly 2 cards"));
    }
    let want = (parsed[0], parsed[1]);
    let combo_count = ns.combo_count as usize;
    let who = if player == 0 { "OOP" } else { "IP" };
    let slot = game
        .live_combos(node, player)
        .iter()
        .position(|&(a, b)| (a, b) == want || (b, a) == want)
        .ok_or_else(|| {
            format!("{combo} is not live for {who} at node {node} (blocked by the board or not in range)")
        })?;

    println!("combo {combo} ({who}):");
    for (a, action) in actions.iter().enumerate() {
        let code = short_code(tree, node, player, actions, action);
        let freq = ns.strategy[a * combo_count + slot];
        println!("  {code:<5} {:<16} {:.2}%", label_text(action.label), freq * 100.0);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use engine::config::{Sizings, SolveConfig};

    #[test]
    fn json_rejects_rounded_percentage_collision_without_changing_text_lookup() {
        let mut cfg = SolveConfig {
            board: "Ks 7d 2c 8h 3d".into(),
            oop_range: "KK,A4s".into(),
            ip_range: "TT,JJ".into(),
            starting_pot: 100.0,
            effective_stack: 200.0,
            raise_cap: 0,
            ..SolveConfig::default()
        };
        cfg.sizings.oop.river.bet = Sizings::new(&[50.1, 50.2], false);
        let tree = GameTree::build(&cfg, &cfg.board_cards().unwrap()).unwrap();
        assert!(navigate(&tree, Some("bet:50"), true).unwrap_err().contains("ambiguous"));
        assert!(navigate(&tree, Some("bet:50"), false).is_ok());
        assert_ne!(tree.resolve_line("bet:50.1").unwrap(), tree.resolve_line("bet:50.2").unwrap());
    }
}
