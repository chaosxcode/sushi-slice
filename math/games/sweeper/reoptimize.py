"""Re-run the Rust optimizer ONLY, reusing the books already on disk.

A full run is ~25 min of simulation plus ~30 min of optimization. When only the
RTP allocation in game_optimization.py changed, the books are still valid and
re-simulating them is wasted time — the optimizer just needs to re-weight the
same books against the new targets.

Run:  env/bin/python3 games/sweeper/reoptimize.py [mode ...]
Then: env/bin/python3 games/sweeper/verify_gates.py
"""

import os
import sys

_GAME = os.path.dirname(os.path.abspath(__file__))
_ROOT = os.path.normpath(os.path.join(_GAME, "..", ".."))
for _p in (_ROOT, _GAME):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from gamestate import GameState
from game_config import GameConfig
from game_optimization import OptimizationSetup
from optimization_program.run_script import OptimizationExecution
from src.write_data.write_configs import generate_configs

if __name__ == "__main__":
    rust_threads = 20
    all_modes = [
        "base_standard",
        "base_xl",
        "base_rally",
        "feature_deepscan",
        "feature_bigdig",
        "feature_nightdig",
        "feature_kaiten",
    ]
    modes = sys.argv[1:] or all_modes
    unknown = sorted(set(modes) - set(all_modes))
    if unknown:
        raise SystemExit(f"unknown mode(s): {', '.join(unknown)}")

    config = GameConfig()
    gamestate = GameState(config)
    OptimizationSetup(config)

    # Rust reads its fences from library/configs/math_config.json.  Refresh that
    # file before invoking it; otherwise a source-only target change reuses the
    # previous run's stale fences and can reproduce the exact result we meant
    # to replace.
    generate_configs(gamestate)

    print(f"re-optimizing {len(modes)} modes against the EXISTING books\n")
    OptimizationExecution().run_all_modes(config, modes, rust_threads)
    generate_configs(gamestate)
    print("\ndone — now run verify_gates.py")
