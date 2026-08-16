"""Verify all SWEEPER modes against Stake approval gates from the optimized LUTs.
Run: cd math-sdk && source env/bin/activate && python games/sweeper/verify_gates.py
"""
import csv, math, glob, os, sys

PUB = os.path.join(os.path.dirname(__file__), "library", "publish_files")

# Mode names MUST match the published lookUpTable_<mode>_0.csv files. They did
# not: this table said base/buy_deepscan/buy_bigdig/buy_nightdig while the
# published files are base_standard/feature_*. A name that matches nothing
# printed "(no LUT)" and was skipped, so for a long time this script verified
# only 2 of the 6 modes while reporting a clean pass. Any mode present on disk
# but missing here is now a hard FAIL (see the reconciliation at the bottom).
MODE_CAP = {"base_standard": 15000, "base_xl": 15000, "base_rally": 15000, "feature_kaiten": 15000,
            "feature_deepscan": 500, "feature_bigdig": 15000, "feature_nightdig": 15000}
MODE_COST = {"base_standard": 1.0, "base_xl": 1.0, "base_rally": 1.25, "feature_kaiten": 100.0,
             "feature_deepscan": 5.0, "feature_bigdig": 80.0, "feature_nightdig": 400.0}


def load(mode):
    fn = os.path.join(PUB, f"lookUpTable_{mode}_0.csv")
    if not os.path.exists(fn):
        return None
    rows = []
    with open(fn) as f:
        for r in csv.reader(f):
            if len(r) >= 3:
                try:
                    rows.append((float(r[1]), float(r[2]) / 100.0))
                except ValueError:
                    pass
    return rows


def stats(mode):
    rows = load(mode)
    if not rows:
        return None
    tw = sum(w for w, _ in rows)
    cost = MODE_COST[mode]
    rtp = sum(w * x for w, x in rows) / tw / cost
    mean = sum(w * x for w, x in rows) / tw
    sd = math.sqrt(sum(w * (x - mean) ** 2 for w, x in rows) / tw)
    nz = sum(w for w, x in rows if x > 0)
    cap = MODE_CAP[mode]
    pcap = sum(w for w, x in rows if x >= cap) / tw
    over = max((x for _, x in rows), default=0)
    # win-range gap check up to the cap
    bands = [(30, 100), (100, 300), (300, 1000), (1000, 5000), (5000, 15000)]
    gap = any(lo < cap and sum(w for w, x in rows if lo <= x < hi) == 0 for lo, hi in bands)
    return dict(rtp=rtp, sd=sd, hit=tw / nz if nz else 0, pcap=pcap, over=over, cap=cap, gap=gap)


def tail_scale(cost):
    if cost >= 1000: return 0.2
    if cost >= 500: return 0.5
    if cost >= 200: return 0.8
    return 1.0


def tail_probs(mode):
    rows = load(mode)
    tw = sum(w for w, _ in rows)
    sc = tail_scale(MODE_COST[mode])
    p5 = sum(w for w, x in rows if x >= 5000) / tw * sc
    p10 = sum(w for w, x in rows if x >= 10000) / tw * sc
    return p5, p10


def tail_liability(mode):
    """Return cost-normalized ETL and CVaR values used by Stake's risk gates.

    The SDK's generic rgs_verification currently compares raw buy-mode payouts
    against base-bet limits, which produces false warnings for high-cost modes.
    Approval guidance defines CVaR relative to mode cost; ETL is likewise the
    RTP contribution after normalizing the payout by that cost.
    """
    rows = load(mode)
    tw = sum(w for w, _ in rows)
    cost = MODE_COST[mode]
    etl40 = sum(w * x for w, x in rows if x >= 40 * cost) / tw / cost
    etl10 = sum(w * x for w, x in rows if x >= 10000) / tw / cost

    cumulative = 0.0
    tail_start = 0.0
    for w, x in sorted(rows, key=lambda row: row[1]):
        cumulative += w / tw
        if cumulative >= 0.999:
            tail_start = x
            break
    tail_weight = sum(w for w, x in rows if x >= tail_start)
    cvar = sum(w * x for w, x in rows if x >= tail_start) / tail_weight / cost
    return etl40, etl10, cvar


print(f"{'mode':16} {'RTP%':>7} {'std(base)':>10} {'hit':>8} {'maxwin freq':>15} {'cap':>4} {'gap':>4}")
rtps = []
failures = []
for mode in MODE_CAP:
    s = stats(mode)
    if not s:
        # A mode declared here with no published LUT is a FAILURE, not a note:
        # it means a mode never got built, or was renamed and is now unverified.
        print(f"{mode:16}  (no LUT)  <- NOT VERIFIED")
        failures.append(f"{mode}: no lookUpTable_{mode}_0.csv in publish_files")
        continue
    rtps.append(s["rtp"] * 100)
    freq = f"1 in {1/s['pcap']:,.0f}" if s["pcap"] > 0 else "none"
    okrtp = "✓" if 90.0 <= s["rtp"] * 100 <= 96.70 else "✗"
    if not (90.0 <= s["rtp"] * 100 <= 96.70):
        failures.append(f"{mode}: RTP {s['rtp']*100:.2f}% outside 90-96.70%")
    # std-dev gate applies ONLY to the 1.0x-cost base mode (doc: "Base (1.0x cost)")
    sd_str = f"{s['sd']:6.1f}" + ("✓" if 0.6 <= s["sd"] <= 60 else "✗") if MODE_COST[mode] == 1.0 else f"{s['sd']:6.1f} —"
    if MODE_COST[mode] == 1.0 and not (0.6 <= s["sd"] <= 60):
        failures.append(f"{mode}: std dev {s['sd']:.1f} outside 0.6-60")
    okcap = "✓" if s["over"] <= s["cap"] * 1.001 else f"✗{s['over']:.0f}"
    if s["over"] > s["cap"] * 1.001:
        failures.append(f"{mode}: max win {s['over']:.0f} exceeds the {s['cap']:.0f} cap")
    okgap = "✗" if s["gap"] else "✓"
    if s["gap"]:
        failures.append(f"{mode}: a win-range band has zero probability")
    if s["pcap"] <= 0:
        failures.append(f"{mode}: the max win is unreachable")
    print(f"{mode:16} {s['rtp']*100:6.2f}{okrtp} {sd_str:>10} 1 in {s['hit']:.2f} {freq:>15} {okcap:>4} {okgap:>4}")

# Reconcile against what is actually ON DISK, so a mode that exists but is not
# declared above cannot slip through unverified either.
published = {
    os.path.basename(p)[len("lookUpTable_"):-len("_0.csv")]
    for p in glob.glob(os.path.join(PUB, "lookUpTable_*_0.csv"))
}
unknown = published - set(MODE_CAP)
if unknown:
    print(f"\n⚠ published but NOT verified (add them to MODE_CAP/MODE_COST): {sorted(unknown)}")
    failures.extend(f"{m}: published but not declared in this script" for m in sorted(unknown))

spread = max(rtps) - min(rtps) if rtps else 0.0
print(f"\ncross-mode RTP spread = {spread:.3f}%  (gate <0.5%: {'✓ PASS' if spread < 0.5 else '✗ FAIL'})")
if spread >= 0.5:
    failures.append(f"cross-mode RTP spread {spread:.3f}% >= 0.5%")

# tail-risk gates (3-star): P(>=5000x) <= 1e-2, P(>=10000x) <= 2e-2 (cost-scaled)
print("\ntail-risk (cost-scaled; 3-star limits P5<=1e-2, P10<=2e-2):")
worst5 = worst10 = 0
for mode in MODE_CAP:
    if not load(mode): continue
    p5, p10 = tail_probs(mode)
    worst5, worst10 = max(worst5, p5), max(worst10, p10)
    if p5 > 1e-2:
        failures.append(f"{mode}: P(>=5000x) {p5:.2e} > 1e-2")
    if p10 > 2e-2:
        failures.append(f"{mode}: P(>=10000x) {p10:.2e} > 2e-2")
    print(f"   {mode:16} P(>=5000)={p5:.2e} {'✓' if p5<=1e-2 else '✗'}   P(>=10000)={p10:.2e} {'✓' if p10<=2e-2 else '✗'}")
print(f"   WORST: P5={worst5:.2e} ({'PASS' if worst5<=1e-2 else 'FAIL'})  P10={worst10:.2e} ({'PASS' if worst10<=2e-2 else 'FAIL'})")

print("\ntail liability (cost-normalized; ETL40<=0.9, ETL10K<=0.8, CVaR<=800):")
for mode in MODE_CAP:
    if not load(mode):
        continue
    etl40, etl10, cvar = tail_liability(mode)
    if etl40 > 0.9:
        failures.append(f"{mode}: normalized ETL40 {etl40:.3f} > 0.9")
    if etl10 > 0.8:
        failures.append(f"{mode}: normalized ETL10K {etl10:.3f} > 0.8")
    if cvar > 800:
        failures.append(f"{mode}: normalized CVaR {cvar:.1f} > 800")
    print(
        f"   {mode:16} ETL40={etl40:.3f} {'✓' if etl40<=0.9 else '✗'}"
        f"   ETL10K={etl10:.3f} {'✓' if etl10<=0.8 else '✗'}"
        f"   CVaR={cvar:.1f} {'✓' if cvar<=800 else '✗'}"
    )

# EXIT NON-ZERO ON FAILURE. This script used to print its verdict and always
# exit 0, so nothing calling it could tell pass from fail.
if failures:
    print(f"\n✗ FAIL — {len(failures)} problem(s):")
    for f in failures:
        print(f"   · {f}")
    sys.exit(1)
print(f"\n✓ PASS — all {len(rtps)} modes verified against every gate")
