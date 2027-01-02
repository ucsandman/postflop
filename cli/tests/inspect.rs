//! Real CLI contract tests: use the public synthetic fixture and parse stdout as JSON.
use std::{path::PathBuf, process::{Command, Output}};

use engine::{nlhe::NlheGame, solution::Solution};
use serde_json::Value;

fn bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_solver"))
}
fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../fixture-river.json")
}
fn show(path: &std::path::Path, args: &[&str]) -> Output {
    bin().args(["show", "--solution"]).arg(path).arg("--json").args(args)
        .output().expect("run real solver")
}
fn ok(out: Output) -> Value {
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    serde_json::from_slice(&out.stdout).expect("exactly one JSON response")
}
fn err(out: Output) -> Value {
    assert!(!out.status.success());
    assert!(out.stdout.is_empty(), "errors must not look like successful evidence");
    let diagnostic: Value = serde_json::from_slice(&out.stderr).expect("JSON error diagnostic");
    assert_eq!(diagnostic["status"], "error");
    diagnostic
}

#[test]
fn json_reports_real_frequencies_precise_sizes_and_conditional_action_evs() {
    let path = fixture();
    let root = ok(show(&path, &[]));
    assert_eq!(root["schema_version"], 1);
    assert_eq!(root["payoff_unit"], "chips");
    assert_eq!(root["convergence"]["metric"], "exploitability");
    assert_eq!(root["node"]["actions"][1]["token_chips"], "bet:10");
    assert_eq!(root["node"]["actions"][1]["amount_to_chips"], 10.0);
    assert_eq!(root["node"]["actions"][1]["percent_of_pot"], 100.0);
    assert!(root["node"]["actions"][1]["combo_action_ev"].is_null());

    let answer = ok(show(&path, &["--line-chips", "check,bet:10", "--combo", "KdKc", "--with-ev"]));
    let sol = Solution::load(path).expect("synthetic fixture loads");
    let game = NlheGame::new(&sol.config).expect("tree rebuilds");
    let node = game.tree().resolve_line("check,bet:10").unwrap();
    let ns = sol.nodes.iter().find(|n| n.node == node).unwrap();
    let slot = sol.root_combos[0].iter().position(|c| c.cards == "KcKd").unwrap();
    assert_eq!(answer["node"]["id"], node);
    assert_eq!(answer["node"]["position"], "OOP");
    let actions = answer["node"]["actions"].as_array().unwrap();
    assert_eq!(actions.len(), 2);
    let mut total = 0.0;
    for (a, action) in actions.iter().enumerate() {
        let recorded = ns.strategy[a * ns.combo_count as usize + slot] as f64;
        let frequency = action["combo_frequency"].as_f64().unwrap();
        assert!((frequency - recorded).abs() < 1e-7);
        total += frequency;
    }
    assert!((total - 1.0).abs() < 1e-6);

    // KcKd always beats this fixture's TT and JJ range. At this node a call wins
    // the 30-chip pot with a 15-chip stake; folding forfeits the 5-chip root stake.
    assert_eq!(actions[0]["label"], "fold");
    assert_eq!(actions[1]["label"], "call");
    assert!((actions[0]["combo_action_ev"].as_f64().unwrap() + 5.0).abs() < 1e-3);
    assert!((actions[1]["combo_action_ev"].as_f64().unwrap() - 15.0).abs() < 1e-3);
    let legacy = ok(show(&fixture(), &["--line", "check,bet:100", "--combo", "KcKd"]));
    assert_eq!(legacy["node"]["id"], node);
    assert!(legacy["node"]["actions"][0]["combo_action_ev"].is_null());
}

#[test]
fn invalid_combo_amount_and_path_fail_closed() {
    let path = fixture();
    let bad_combo = err(show(&path, &["--combo", "KsKc"]));
    assert!(bad_combo["error"].as_str().unwrap().contains("blocked"));
    let bad_amount = err(show(&path, &["--line-chips", "check,bet:100"]));
    assert!(bad_amount["error"].as_str().unwrap().contains("not offered"));
    let bad_path = err(show(&path, &["--line", "check,,bet:100"]));
    assert!(bad_path["error"].as_str().unwrap().contains("empty"));
    assert_eq!(ok(show(&path, &["--line-chips", "check,check"]))["node"]["kind"], "terminal");
    err(show(&path, &["--line-chips", "check,check", "--combo", "KcKd"]));
}

#[test]
fn same_shape_but_reordered_action_labels_rejected() {
    let mut sol = Solution::load(fixture()).unwrap();
    sol.nodes[0].actions.swap(0, 1);
    let path = std::env::temp_dir().join(format!("solver_inspect_bad_labels_{}.json", std::process::id()));
    sol.save(&path).unwrap();
    let diagnostic = err(show(&path, &[]));
    assert!(diagnostic["error"].as_str().unwrap().contains("does not match"));
    std::fs::remove_file(path).ok();
}

#[test]
fn duplicate_and_missing_strategy_nodes_rejected_before_ev_walk() {
    let original = Solution::load(fixture()).unwrap();
    let dir = std::env::temp_dir().join(format!("solver_inspect_bad_nodes_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let mut duplicate = original.clone();
    duplicate.nodes.push(duplicate.nodes[0].clone());
    let dup_path = dir.join("duplicate.json");
    duplicate.save(&dup_path).unwrap();
    assert!(err(show(&dup_path, &["--combo", "KcKd", "--with-ev"]))["error"].as_str().unwrap().contains("duplicate"));
    let mut missing = original;
    missing.nodes.remove(1);
    let missing_path = dir.join("missing.json");
    missing.save(&missing_path).unwrap();
    assert!(err(show(&missing_path, &["--combo", "KcKd", "--with-ev"]))["error"].as_str().unwrap().contains("missing strategy"));
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn icm_solution_reports_nashconv_and_cste_not_chip_profit() {
    let dir = std::env::temp_dir().join(format!("solver_inspect_icm_{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let out = dir.join("solution.json");
    let inputs = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures");
    let solve = bin().args(["solve", "--config"]).arg(inputs.join("river.toml"))
        .arg("--tournament").arg(inputs.join("bubble.toml"))
        .arg("--out").arg(&out).output().unwrap();
    assert!(solve.status.success(), "{}", String::from_utf8_lossy(&solve.stderr));
    let json = ok(show(&out, &["--line-chips", "check,bet:10", "--combo", "KcKd", "--with-ev"]));
    assert_eq!(json["payoff_unit"], "cste");
    assert_eq!(json["convergence"]["metric"], "nashconv");
    assert_eq!(json["assumptions"]["tournament"]["payouts"], serde_json::json!([500.0, 300.0, 200.0]));
    assert!(json["node"]["actions"][0]["combo_action_ev"].as_f64().unwrap().is_finite());
    std::fs::remove_dir_all(dir).ok();
}

#[test]
fn zero_compatible_opponent_reach_reports_null_not_break_even() {
    let mut sol = Solution::load(fixture()).unwrap();
    let ip_after_check = sol.nodes.iter_mut().find(|n| n.node == 1).unwrap();
    assert_eq!(ip_after_check.actions.len(), 2);
    let width = ip_after_check.combo_count as usize;
    ip_after_check.strategy[..width].fill(1.0);
    ip_after_check.strategy[width..].fill(0.0);
    let path = std::env::temp_dir().join(format!("solver_inspect_zero_reach_{}.json", std::process::id()));
    sol.save(&path).unwrap();
    let answer = ok(show(&path, &["--line-chips", "check,bet:10", "--combo", "KcKd", "--with-ev"]));
    assert_eq!(answer["node"]["combo"]["compatible_opponent_reach_nonzero"], false);
    for action in answer["node"]["actions"].as_array().unwrap() {
        assert!(action["range_frequency"].is_null());
        assert!(action["combo_action_ev"].is_null());
    }
    std::fs::remove_file(path).ok();
}
