//! Machine-readable offline inspection of saved solver evidence. Unlike a live
//! solver, this never observes a poker client, changes a strategy or plays a hand.
use std::collections::HashMap;
use std::io::{self, Write};

use engine::br::{self, StrategyProfile};
use engine::cards;
use engine::game::Game;
use engine::nlhe::NlheGame;
use engine::solution::{ActionLabelData, NodeStrategy, Solution, FORMAT_VERSION};
use engine::tree::{Action, ActionLabel, NodeKind, Terminal, NO_CHILD};
use serde_json::{json, Value};

type ProfileMap<'a> = HashMap<u32, &'a NodeStrategy>;

struct FileProfile<'a>(&'a ProfileMap<'a>);
impl StrategyProfile for FileProfile<'_> {
    fn strategy_into(&self, node: u32, out: &mut [f32]) {
        // Validated for *every* decision node before the traversal starts.
        out.copy_from_slice(&self.0[&node].strategy);
    }
}

/// The general loader checks file shape, not all slot identities or completeness.
/// Machine-readable evidence must refuse incomplete, reordered or invalid profiles.
fn validate_profile<'a>(sol: &'a Solution, game: &NlheGame) -> Result<ProfileMap<'a>, String> {
    let mut map = HashMap::new();
    for ns in &sol.nodes {
        if map.insert(ns.node, ns).is_some() {
            return Err(format!("duplicate strategy node {}", ns.node));
        }
    }
    let tree = game.tree();
    for id in 0..tree.len() as u32 {
        let NodeKind::Decision { player, actions } = &tree.node(id).kind else {
            continue;
        };
        let ns = map.get(&id).ok_or_else(|| format!("missing strategy for node {id}"))?;
        let width = game.live_combos(id, *player).len();
        if ns.combo_count as usize != width || ns.player != *player
            || ns.strategy.len() != actions.len() * width
            || ns.actions.iter().copied().ne(actions.iter().map(|a| ActionLabelData::from(a.label)))
        {
            return Err(format!("saved strategy does not match rebuilt node {id}"));
        }
        if ns.strategy.iter().any(|p| !p.is_finite() || *p < 0.0 || *p > 1.0)
            || (0..width).any(|i| {
                let sum: f64 = (0..actions.len()).map(|a| ns.strategy[a * width + i] as f64).sum();
                (sum - 1.0).abs() > 1e-4
            })
        {
            return Err(format!("invalid strategy probabilities at node {id}"));
        }
    }
    // The file also carries root combo identities. Match against the live range order
    // to avoid treating a plausible-shaped but reordered saved grid as evidence.
    for player in 0..2usize {
        let root = tree.root();
        let indices = game.combo_indices(root, player as u8);
        let combos = game.live_combos(root, player as u8);
        if sol.root_combos[player].len() != combos.len()
            || sol.root_combos[player].iter().zip(combos.iter().zip(indices)).any(|(saved, (&(a, b), &idx))|
                saved.index != idx || saved.cards != format!("{}{}", cards::card_to_string(a), cards::card_to_string(b)))
        {
            return Err(format!("saved root combos for player {player} do not match rebuilt ranges"));
        }
    }
    Ok(map)
}

#[derive(Clone, Copy)]
enum Edge {
    Action(usize),
    Chance(usize),
}

/// The same conditional reach convention used by the existing WASM inspector.
/// Builds a path from the exact selected tree node, not from observed opponent cards.
fn path_to(game: &NlheGame, node: u32) -> Result<Vec<(u32, Edge)>, String> {
    let tree = game.tree();
    let mut parents = vec![None; tree.len()];
    for id in 0..tree.len() as u32 {
        match &tree.node(id).kind {
            NodeKind::Decision { actions, .. } => {
                for (idx, action) in actions.iter().enumerate() {
                    parents[action.child as usize] = Some((id, Edge::Action(idx)));
                }
            }
            NodeKind::Chance { child_for_card, .. } => {
                for (idx, &child) in child_for_card.iter().filter(|&&c| c != NO_CHILD).enumerate() {
                    parents[child as usize] = Some((id, Edge::Chance(idx)));
                }
            }
            NodeKind::Terminal(_) => {}
        }
    }
    let mut path = Vec::new();
    let mut cur = node;
    while cur != tree.root() {
        let (parent, edge) = parents[cur as usize].ok_or_else(|| format!("node {cur} has no parent"))?;
        path.push((parent, edge));
        cur = parent;
    }
    path.reverse();
    Ok(path)
}

fn reach(game: &NlheGame, profile: &ProfileMap<'_>, path: &[(u32, Edge)], player: u8, with_chance_weight: bool) -> Vec<f32> {
    let mut cur = game.root_weights(player).to_vec();
    for &(id, edge) in path {
        match edge {
            Edge::Action(a) => {
                if let NodeKind::Decision { player: mover, .. } = &game.tree().node(id).kind {
                    if *mover == player {
                        let base = a * cur.len();
                        for (i, w) in cur.iter_mut().enumerate() {
                            *w *= profile[&id].strategy[base + i];
                        }
                    }
                }
            }
            Edge::Chance(k) => {
                let edge = game.chance_outcome(id, k);
                let weight = if with_chance_weight { edge.weight } else { 1.0 };
                cur = edge.parent_of_child[player as usize].iter()
                    .map(|&i| cur[i as usize] * weight).collect();
            }
        }
    }
    cur
}

fn action_name(label: ActionLabel) -> &'static str {
    match label {
        ActionLabel::Fold => "fold",
        ActionLabel::Check => "check",
        ActionLabel::Call => "call",
        ActionLabel::Bet(_) => "bet",
        ActionLabel::Raise(_) => "raise",
        ActionLabel::AllIn => "allin",
    }
}

fn action_json(game: &NlheGame, node: u32, player: u8, actions: &[Action], idx: usize) -> Value {
    let tree = game.tree();
    let action = &actions[idx];
    let amount_to = match action.label {
        ActionLabel::Bet(n) | ActionLabel::Raise(n) => Some(n),
        _ => None,
    };
    let added = tree.node(node).stacks[player as usize] - tree.node(action.child).stacks[player as usize];
    // A fold terminal may return the bettor's unmatched chips, but not the folder's.
    json!({
        "index": idx,
        "label": action_name(action.label),
        "token_chips": action.label.token(),
        "amount_to_chips": amount_to,
        "chips_added": added,
        "percent_of_pot": crate::show::action_percent(tree, node, player, actions, action),
        "child": action.child,
    })
}

fn selected_slot(game: &NlheGame, node: u32, player: u8, cards_text: &str) -> Result<usize, String> {
    let cards = cards::parse_cards(cards_text).map_err(|e| format!("--combo {cards_text:?}: {e}"))?;
    if cards.len() != 2 || cards[0] == cards[1] {
        return Err("--combo must name exactly two distinct cards".to_string());
    }
    game.live_combos(node, player).iter().position(|&(a,b)|
        (a == cards[0] && b == cards[1]) || (a == cards[1] && b == cards[0]))
        .ok_or_else(|| format!("combo {cards_text} is blocked or not in acting player's range at node {node}"))
}

fn inspect(sol: &Solution, game: &NlheGame, node: u32, combo: Option<&str>, with_ev: bool) -> Result<Value, String> {
    if !(1..=FORMAT_VERSION).contains(&sol.format_version) {
        return Err("unsupported saved solution format".into());
    }
    if sol.config.turn_chance_sampling {
        return Err("turn chance sampling is unsupported".into());
    }
    let tournament = sol.config.tournament.is_some();
    let unit = if tournament { "cste" } else { "chips" };
    if sol.meta.payoff_unit != unit {
        return Err("saved payoff unit does not agree with tournament configuration".into());
    }
    if !sol.meta.exploitability_chips.is_finite()
        || !sol.meta.exploitability_pct_of_pot.is_finite()
        || sol.meta.iterations == 0
    {
        return Err("invalid saved solve metadata (no measured iterations)".into());
    }
    let profile = validate_profile(sol, game)?;
    let tree = game.tree();
    let n = tree.node(node);
    let board: Vec<String> = game.board_at(node).iter().map(|&c| cards::card_to_string(c)).collect();
    let mut data = json!({
        "id": node, "street": n.street, "board": board, "pot_chips": n.pot,
        "stacks_behind_chips": n.stacks, "effective_stack_chips": n.effective_stack(),
    });
    match &n.kind {
        NodeKind::Decision { player, actions } => {
            let player = *player;
            let ns = profile[&node];
            let width = ns.combo_count as usize;
            let slot = combo.map(|c| selected_slot(game, node, player, c)).transpose()?;
            let path = path_to(game, node)?;
            let own_reach = reach(game, &profile, &path, player, false);
            let opp_reach = reach(game, &profile, &path, 1 - player, true);
            let masses = game.compatible_mass(node, player, &opp_reach);
            let weights: Vec<f64> = own_reach.iter().zip(&masses).map(|(&a, &b)| a as f64 * b as f64).collect();
            let total: f64 = weights.iter().sum();
            let mut list = Vec::new();
            for a in 0..actions.len() {
                let mut val = action_json(game, node, player, actions, a);
                let avg = (total > 0.0).then(|| {
                    weights.iter().enumerate().map(|(i, w)| *w * ns.strategy[a * width + i] as f64).sum::<f64>() / total
                });
                val["range_frequency"] = json!(avg);
                val["combo_frequency"] = json!(slot.map(|i| ns.strategy[a * width + i]));
                let ev = if with_ev {
                    let i = slot.ok_or_else(|| "--with-ev requires --combo".to_string())?;
                    if masses[i] > 0.0 {
                        let mut raw = vec![0.0; width];
                        // Decision edges preserve combo slots. Hold this action fixed,
                        // then play the saved profile; do not maximize later actions.
                        br::subtree_values(game, actions[a].child, player, &FileProfile(&profile), &opp_reach, false, &mut raw);
                        let v = raw[i] / masses[i];
                        if v.is_finite() { Some(v) } else { return Err("nonfinite computed EV".into()); }
                    } else { None }
                } else { None };
                val["combo_action_ev"] = json!(ev);
                list.push(val);
            }
            data["kind"] = json!("decision");
            data["player"] = json!(player);
            data["position"] = json!(if player == 0 { "OOP" } else { "IP" });
            data["locked"] = json!(game.locked_strategy(node).is_some());
            data["live_combo_count"] = json!(width);
            data["actions"] = json!(list);
            data["combo"] = match slot {
                Some(i) => {
                    let (a,b) = game.live_combos(node, player)[i];
                    json!({
                        "cards": format!("{}{}", cards::card_to_string(a), cards::card_to_string(b)),
                        "index": game.combo_indices(node, player)[i],
                        "own_strategy_reach_nonzero": own_reach[i] > 0.0,
                        "compatible_opponent_reach_nonzero": masses[i] > 0.0,
                    })
                }
                None => Value::Null,
            };
        }
        NodeKind::Chance { child_for_card, .. } => {
            if combo.is_some() { return Err("selected node is a chance node; --combo requires a decision".into()); }
            data["kind"] = json!("chance");
            data["valid_cards"] = json!(child_for_card.iter().enumerate()
                .filter(|(_, &child)| child != NO_CHILD).map(|(c, &child)|
                    json!({"card": cards::card_to_string(c as u8), "child": child})).collect::<Vec<_>>());
        }
        NodeKind::Terminal(t) => {
            if combo.is_some() { return Err("selected node is terminal; --combo requires a decision".into()); }
            data["kind"] = json!("terminal");
            data["terminal"] = match t {
                Terminal::Fold { folder, pot } => json!({"kind":"fold", "folder": folder, "pot_chips": pot}),
                Terminal::Showdown { pot } => json!({"kind":"showdown", "pot_chips": pot}),
            };
        }
    }

    Ok(json!({
        "schema_version": 1,
        "status": "ok",
        "mode": "offline_saved_heads_up_postflop_nlhe",
        "metadata_source": "saved_solution_not_remeasured",
        "solution_format_version": sol.format_version,
        "engine_version": sol.meta.engine_version,
        "node_count": sol.node_count,
        "iterations": sol.meta.iterations,
        "payoff_unit": unit,
        "convergence": {
            "metric": if tournament { "nashconv" } else { "exploitability" },
            "value": sol.meta.exploitability_chips,
            "percent_of_starting_pot": sol.meta.exploitability_pct_of_pot,
            "target_percent": sol.config.target_exploitability,
            "target_met": (sol.meta.exploitability_pct_of_pot as f64) <= sol.config.target_exploitability,
        },
        "root_evs": sol.meta.root_evs,
        "root_ev_convention": if tournament { "zero_sum field is net CSTE relative to root equity, despite its legacy name; pot_share field is absolute CSTE equity" } else { "net chips and pot-inclusive chips per hand, averaged over the root ranges" },
        "assumptions": sol.config,
        "frequency_convention": "fraction_0_to_1; range_frequency weighted by both players' conditional reach and card removal",
        "ev_convention": "combo_action_ev uses saved strategy after forcing the selected action; net relative to start of this solve in payoff_unit; null if not requested or zero compatible opponent reach; not an observed result or proof of unique optimality",
        "ev_requested": with_ev,
        "node": data,
    }))
}

pub(crate) fn write_json(sol: &Solution, game: &NlheGame, node: u32, combo: Option<&str>, with_ev: bool) -> Result<(), String> {
    let output = inspect(sol, game, node, combo, with_ev)?;
    let stdout = io::stdout();
    let mut out = stdout.lock();
    serde_json::to_writer(&mut out, &output).map_err(|e| e.to_string())?;
    writeln!(out).map_err(|e| e.to_string())
}
