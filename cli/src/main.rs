//! `solver`: command-line front end for the postflop solving engine.

mod inspect;
mod show;
mod solve;

use std::process::ExitCode;

use clap::{Parser, Subcommand};

#[derive(Parser)]
#[command(
    name = "solver",
    version,
    about = "Heads-up NLHE postflop GTO solver, for chipEV or tournament ICM"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Solve a spot with Discounted CFR and optionally save it. Pass `--tournament` to
    /// score it in tournament equity (ICM) instead of chips.
    Solve(solve::SolveArgs),
    /// Inspect a saved solution without re-solving.
    Show(show::ShowArgs),
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    let json_errors = matches!(&cli.command, Command::Show(args) if args.json);
    let result = match cli.command {
        Command::Solve(args) => solve::run(args),
        Command::Show(args) => show::run(args),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            if json_errors {
                eprintln!("{}", serde_json::json!({"schema_version": 1, "status": "error", "error": e}));
            } else {
                eprintln!("error: {e}");
            }
            ExitCode::FAILURE
        }
    }
}
