"""Generate SWEEPER results: sims -> Rust optimizer -> weighted lookup tables.

Usage:
    env/bin/python3 games/sweeper/run.py              # full run, all 7 modes
    env/bin/python3 games/sweeper/run.py --sims-only  # sims only, no optimizer
    env/bin/python3 games/sweeper/run.py --quick      # 10k sims, no optimizer

--quick is the CHECKPOINT RUN. Before spending an hour on the optimizer, prove
the books are shaped right: STATUS.md session 4 records the optimizer failing
with "target avg_win unreachable" because every bonus book sat below its target,
which a 10k sim would have shown in two minutes.
"""

import os
import sys

# Self-bootstrap the path so this runs from anywhere, the way probe_kaiten.py
# already does. Without it, `env/bin/python3 games/sweeper/run.py` dies on
# `No module named 'src'` because only the script's own directory is on the
# path — the SDK root (for `src.*`) and the game directory (for `gamestate`,
# `game_config`, ...) both have to be added.
_GAME = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.normpath(os.path.join(_GAME, "..", ".."))
for _p in (_ROOT, _GAME):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from gamestate import GameState
from game_config import GameConfig
from game_optimization import OptimizationSetup
from optimization_program.run_script import OptimizationExecution
from utils.game_analytics.run_analysis import create_stat_sheet
from utils.rgs_verification import execute_all_tests
from src.state.run_sims import create_books
from src.write_data.write_configs import generate_configs

if __name__ == "__main__":

    quick = "--quick" in sys.argv
    sims_only = quick or "--sims-only" in sys.argv

    num_threads = 10
    rust_threads = 20
    batching_size = 10000
    compression = True
    profiling = False

    # ALL SEVEN MODES. This used to target base_standard alone, so a "full run"
    # silently rebuilt one mode and left the other five stale — the same class of
    # blindness that let verify_gates.py check 2 of 6 modes for months.
    # Mode names must match publish_files and the frontend's MODES table:
    # feature_*, never buy_* (Stake restrict the token — see game_config.py).
    modes = [
        "base_standard",
        "base_xl",
        "base_rally",
        "feature_deepscan",
        "feature_bigdig",
        "feature_nightdig",
        "feature_kaiten",
    ]

    full_sims = {
        "base_standard": int(1e5),
        "base_xl": int(1e5),
        "base_rally": int(1e5),
        "feature_deepscan": int(5e4),
        "feature_bigdig": int(5e4),
        "feature_nightdig": int(5e4),
        "feature_kaiten": int(5e4),
    }
    num_sim_args = {m: (int(1e4) if quick else full_sims[m]) for m in modes}

    run_conditions = {
        "run_sims": True,
        "run_optimization": not sims_only,
        "run_analysis": False,
        "run_format_checks": False,
    }
    target_modes = modes

    print(f"MODES: {', '.join(modes)}")
    print(f"SIMS : {num_sim_args}")
    print(f"OPTIMIZER: {'OFF (sims only)' if sims_only else 'ON'}\n")

    # PROTECT THE PUBLISHED PACKAGE. create_books writes straight into
    # library/publish_files/, so a --quick checkpoint run silently REPLACED the
    # shippable books with 10k throwaway ones while leaving the optimized
    # lookup tables in place — a package whose weights no longer describe its
    # books, which is worse than either half alone. (Recovered from git that
    # time; library/ is force-added past .gitignore precisely so it can be.)
    # A non-final run now stashes the existing package first and restores it
    # afterwards, so only a full optimized run can ever change what ships.
    import shutil
    pub = os.path.join(_GAME, "library", "publish_files")
    backup = pub + ".prepublish-backup"
    protect = sims_only and os.path.isdir(pub)
    if protect:
        if os.path.isdir(backup):
            shutil.rmtree(backup)
        shutil.copytree(pub, backup)
        print(f"published package backed up -> {backup}\n")

    config = GameConfig()
    gamestate = GameState(config)
    if run_conditions["run_optimization"] or run_conditions["run_analysis"]:
        optimization_setup_class = OptimizationSetup(config)

    if run_conditions["run_sims"]:
        create_books(
            gamestate,
            config,
            num_sim_args,
            batching_size,
            num_threads,
            compression,
            profiling,
        )

    generate_configs(gamestate)

    if run_conditions["run_optimization"]:
        OptimizationExecution().run_all_modes(config, target_modes, rust_threads)
        generate_configs(gamestate)

    if run_conditions["run_analysis"]:
        custom_keys = [{"symbol": "scatter"}]
        create_stat_sheet(gamestate, custom_keys=custom_keys)

    if run_conditions["run_format_checks"]:
        execute_all_tests(config)

    if protect:
        # Move the throwaway books somewhere they can still be validated, then
        # put the shippable package back exactly as it was.
        scratch = os.path.join(_GAME, "library", "checkpoint_books")
        if os.path.isdir(scratch):
            shutil.rmtree(scratch)
        shutil.move(pub, scratch)
        shutil.move(backup, pub)
        print(f"\ncheckpoint books  -> {scratch}")
        print(f"published package restored, untouched -> {pub}")
        print("validate with: env/bin/python3 games/sweeper/validate_kaiten_books.py"
              " --mode feature_kaiten --file "
              + os.path.join(scratch, "books_feature_kaiten.jsonl.zst"))
