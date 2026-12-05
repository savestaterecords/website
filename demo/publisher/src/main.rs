mod config;
mod crypto;
mod manifest;
mod media;
mod remote;
mod scan;
mod sync;

use anyhow::{Result, bail};
use clap::{Parser, Subcommand};
use std::io::{IsTerminal, Write};
use sync::{Ctx, Mode, Plan};

/// Publish the local demos folder to the encrypted web library.
#[derive(Parser)]
#[command(name = "demos", version)]
struct Cli {
    /// Flags for the default `publish` (e.g. `demos -n`)
    #[command(flatten)]
    run: RunArgs,
    #[command(subcommand)]
    command: Option<Command>,
}

#[derive(clap::Args, Clone, Copy, Default)]
struct RunArgs {
    /// Skip the confirmation prompt for deletions
    #[arg(short, long)]
    yes: bool,
    /// Show the plan and exit
    #[arg(short = 'n', long)]
    dry_run: bool,
}

#[derive(Subcommand)]
enum Command {
    /// Upload new and changed tracks; never delete (default)
    Publish(RunArgs),
    /// Delete remote tracks that no longer exist locally; never upload
    Prune(RunArgs),
    /// Make the remote library match the local folder exactly
    Sync(RunArgs),
    /// Create the config directory and library secret (never overwrites the secret)
    Init,
    /// Print the share URL
    Url,
    /// List what's live on the site (paths as the publisher sees them)
    Ls,
    /// Move a track on the site to a new path/number/name, without re-uploading
    Mv {
        /// <from> <to> pairs: several moves are applied together
        #[arg(required = true, num_args = 2.., value_names = ["FROM", "TO"])]
        paths: Vec<String>,
    },
    /// Remove tracks from the site by path (as `demos ls` prints them)
    Rm {
        #[arg(required = true)]
        paths: Vec<String>,
        /// Skip the confirmation prompt
        #[arg(short, long)]
        yes: bool,
    },
}

fn main() {
    if let Err(e) = run() {
        eprintln!("error: {e:#}");
        std::process::exit(1);
    }
}

fn run() -> Result<()> {
    let cli = Cli::parse();
    let home = config::home()?;
    let (mode, args) = match cli.command.unwrap_or(Command::Publish(cli.run)) {
        Command::Init => {
            let secret = config::init(&home)?;
            if let Ok(cfg) = config::Config::load(&home) {
                println!("{}", cfg.share_url(&secret));
            }
            return Ok(());
        }
        Command::Mv { paths } => {
            if paths.len() % 2 != 0 {
                anyhow::bail!("mv takes <from> <to> pairs");
            }
            let moves: Vec<(String, String)> = paths.chunks(2).map(|p| (p[0].clone(), p[1].clone())).collect();
            let cfg = config::Config::load(&home)?;
            let secret = config::load_secret(&home)?;
            let out = sync::move_tracks(&secret, cfg.remote()?.as_ref(), &moves)?;
            for (from, to) in &moves {
                eprintln!("  {from} -> {to}");
            }
            eprintln!("done: {} tracks live", out.tracks);
            return Ok(());
        }
        Command::Rm { paths, yes } => {
            let cfg = config::Config::load(&home)?;
            let secret = config::load_secret(&home)?;
            for p in &paths {
                eprintln!("  - {p}");
            }
            if !yes {
                if !std::io::stdin().is_terminal() {
                    bail!("pass --yes to remove non-interactively");
                }
                eprint!("Remove {} track(s) from the web library? [y/N] ", paths.len());
                std::io::stderr().flush()?;
                let mut line = String::new();
                std::io::stdin().read_line(&mut line)?;
                if !matches!(line.trim(), "y" | "Y" | "yes") {
                    bail!("aborted");
                }
            }
            let out = sync::remove_tracks(&secret, cfg.remote()?.as_ref(), &paths)?;
            eprintln!("done: {} tracks live, {} objects removed", out.tracks, out.deleted_objects);
            return Ok(());
        }
        Command::Ls => {
            let cfg = config::Config::load(&home)?;
            let secret = config::load_secret(&home)?;
            let m = sync::fetch_manifest(&secret, cfg.remote()?.as_ref())?;
            for artist in &m.artists {
                for album in &artist.albums {
                    for t in &album.tracks {
                        println!("{}", t.path);
                        if let Some(v) = &t.vocal {
                            println!("{}", v.path);
                        }
                    }
                }
            }
            return Ok(());
        }
        Command::Url => {
            let cfg = config::Config::load(&home)?;
            println!("{}", cfg.share_url(&config::load_secret(&home)?));
            return Ok(());
        }
        Command::Publish(a) => (Mode::Publish, a),
        Command::Prune(a) => (Mode::Prune, a),
        Command::Sync(a) => (Mode::Sync, a),
    };

    let cfg = config::Config::load(&home)?;
    let secret = config::load_secret(&home)?;
    let remote = cfg.remote()?;
    let mut cache = media::Cache::open(&cfg.cache_dir)?;
    let mut ctx = Ctx { secret: &secret, remote: remote.as_ref(), cache: &mut cache, tx: &media::Ffmpeg };

    eprintln!("{mode:?}: {} -> {}", cfg.library_root.display(), remote.describe());
    let prep = sync::prepare(mode, cfg.outbox, &cfg.library_root, &mut ctx)?;
    print_plan(&prep.plan, cfg.outbox);

    if args.dry_run {
        return Ok(());
    }
    if prep.plan.is_destructive() && !args.yes {
        confirm(&prep.plan)?;
    }

    let out = sync::execute(&prep, &mut ctx)?;
    if out.manifest_written || out.deleted_objects > 0 {
        eprintln!(
            "done: {} tracks live, {} objects uploaded, {} removed",
            out.tracks, out.uploaded, out.deleted_objects
        );
    } else {
        eprintln!("up to date ({} tracks)", out.tracks);
    }
    Ok(())
}

fn print_plan(p: &Plan, outbox: bool) {
    for path in &p.add {
        eprintln!("  + {path}");
    }
    for path in &p.replace {
        eprintln!("  ~ {path}");
    }
    for path in &p.delete {
        eprintln!("  - {path}");
    }
    let key = |k: &scan::AlbumKey| {
        format!("{}/{}", k.artist.as_deref().unwrap_or("misc"), k.album.as_deref().unwrap_or("misc"))
    };
    for k in &p.art_upload {
        eprintln!("  + {} cover", key(k));
    }
    for k in &p.art_delete {
        eprintln!("  - {} cover", key(k));
    }
    eprintln!(
        "{} new, {} changed, {} deleted, {} unchanged{}",
        p.add.len(),
        p.replace.len(),
        p.delete.len(),
        p.unchanged,
        if p.remote_only_kept > 0 && !outbox {
            format!(", {} remote-only kept (run `demos prune` to remove)", p.remote_only_kept)
        } else {
            String::new()
        }
    );
}

fn confirm(p: &Plan) -> Result<()> {
    if !std::io::stdin().is_terminal() {
        bail!("this run deletes remote content; pass --yes to allow it non-interactively");
    }
    eprint!(
        "Delete {} track(s) and {} cover(s) from the web library? [y/N] ",
        p.delete.len(),
        p.art_delete.len()
    );
    std::io::stderr().flush()?;
    let mut line = String::new();
    std::io::stdin().read_line(&mut line)?;
    if !matches!(line.trim(), "y" | "Y" | "yes") {
        bail!("aborted");
    }
    Ok(())
}
