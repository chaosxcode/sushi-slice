/**
 * BIG RON — the load-bearing mascot. A master sprite sheet (ron_anim.webp +
 * ron_anim.json) drives real frame animation per game event; the ambient bob,
 * lean, entrance punch and tremble stay procedural on top. Poses without their
 * own clip yet alias onto the closest animated one. Full figure lives beside the
 * grid when space allows; the HUD dock face carries him on phones/popout.
 */
import { Assets, AnimatedSprite, Container, Sprite, Spritesheet, Texture, Ticker } from 'pixi.js';
import { raf, alive, ms } from './anim';

const ANIM_FPS = 12; // reaction animations
const IDLE_FPS_DEFAULT = 6; // idle breathes slowly; real value comes from the atlas

let shadowTex: Texture | null = null;
function getShadowTex(): Texture {
  if (shadowTex) return shadowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 48;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 24, 4, 64, 24, 60);
  grad.addColorStop(0, 'rgba(30, 20, 8, 0.42)');
  grad.addColorStop(1, 'rgba(30, 20, 8, 0)');
  g.fillStyle = grad;
  g.save();
  g.translate(64, 24);
  g.scale(1, 0.36);
  g.translate(-64, -24);
  g.fillRect(0, -50, 128, 150);
  g.restore();
  shadowTex = Texture.from(c);
  return shadowTex;
}

export type RonPose =
  | 'idle'
  | 'sweep'
  | 'alert'
  | 'slump'
  | 'soaked'
  | 'thumbs'
  | 'roar'
  | 'slam'
  | 'faint';

// poses that don't have their own generated clip yet fall back to the closest
// animated beat (keeps every trigger animated at a consistent scale)
const POSE_ALIAS: Partial<Record<RonPose, RonPose>> = {
  slam: 'roar',
  soaked: 'slump',
};

// Event → a POOL of fitting animations. react() picks one at random and never
// repeats the last reaction, so wins/losses/anticipation stay varied and the big
// celebrations (incl. faint) can land on ANY big win, not just the max.
export type RonMood = 'bigwin' | 'win' | 'loss' | 'alert';
const MOOD_POSES: Record<RonMood, RonPose[]> = {
  bigwin: ['roar', 'slam'],
  win: ['thumbs', 'roar', 'slam'],
  loss: ['slump', 'soaked'],
  alert: ['alert'],
};

/**
 * Ambient pick weights — anything not named here is 1.
 *
 * `faint` is the ENTRANCE clip: its middle frames are full-frame close-ups that
 * rush the camera and pull back out (that zoom is the artwork, not a
 * transform). It reads as punctuation, not as a fidget, so at an equal share of
 * six clips it would fire every ~90s and wear out fast. It stays in the
 * rotation — every clip is wired in — but at 1/10th of a normal fidget, which
 * against the ~15s ambient beat puts it around once every 12 minutes of play.
 *
 * Lower this to make her fainting rarer still; raise it toward 1 to make it an
 * ordinary fidget. It can never fire back-to-back regardless (see the lastReact
 * filter below).
 */
const AMBIENT_WEIGHT: Partial<Record<RonPose, number>> = { faint: 0.1 };

const ATLAS_JSON = 'assets/ron/ron_anim.json';

export class Ron extends Container {
  private sprite = new AnimatedSprite([Texture.EMPTY]);
  private inner = new Container();
  private pose: RonPose = 'idle';
  private revertTimer: number | null = null;
  private bobPhase = 0;
  private targetH = 240;

  private anims: Partial<Record<RonPose, Texture[]>> = {};
  /** while a one-shot clip is playing, requests may not cut it (see show()) */
  private busyUntil = 0;
  /** the newest request that arrived mid-clip; applied when the clip ends */
  private pending: { pose: RonPose; revertMs?: number } | null = null;
  private pendingTimer: number | null = null;
  /** true while the current clip is an idle FIDGET — those may be interrupted */
  private casual = false;
  private loopPoses = new Set<RonPose>(['idle', 'sweep']);
  private idleBodyH = 240; // her idle body height inside a sheet frame (px)
  private feetGap = 0; // scaled px from the source frame bottom down to her feet
  private idleFps = IDLE_FPS_DEFAULT; // playback fps for the long breathing idle
  private lastReact: RonPose | null = null; // for "never the same reaction twice"

  private shadow = new Sprite();

  constructor() {
    super();
    this.sprite.anchor.set(0.5, 1);
    this.sprite.animationSpeed = ANIM_FPS / 60;
    this.sprite.autoUpdate = true;
    // AnimatedSprite.autoUpdate advances off Ticker.shared; the Application runs
    // its own ticker, so ensure the shared one is actually running or frames freeze
    if (!Ticker.shared.started) Ticker.shared.start();
    // soft AO ellipse under the boots grounds him on the horizon — without it
    // the figure reads as pasted onto the scene
    this.shadow.texture = getShadowTex();
    this.shadow.anchor.set(0.5, 0.5);
    this.addChild(this.shadow);
    this.inner.addChild(this.sprite);
    this.addChild(this.inner);
    // Her brighter/more-saturated grade is BAKED INTO THE ATLAS PAGES, not run
    // as a filter here — see tools/bake-ron-grade.py, which reproduces Pixi's
    // ColorMatrixFilter maths offline. That trades an asset re-export for zero
    // per-frame GPU cost, which is the right way round for a grade that never
    // changes. Ungraded masters live in asset-backups/ron/; re-run the script to
    // change the strength (it always re-reads the master, so it cannot compound).
    // Do NOT re-add a ColorMatrixFilter here — it would grade her twice.
    // ambient bob on the inner container — never conflicts with pose swaps
    const tick = (now: number) => {
      if (this.destroyed) return;
      this.bobPhase = now / 1000;
      // gentle ambient bob — kept light because the idle clip now breathes for real
      this.inner.y = Math.sin(this.bobPhase * 1.1) * this.targetH * 0.004;
      this.inner.rotation = Math.sin(this.bobPhase * 0.7) * 0.006;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  async load(): Promise<void> {
    // one high-res sheet per pose (near-source resolution so nothing upscales);
    // trimmed frames carry a shared sourceSize so every pose stays aligned
    const manifest = await fetch(ATLAS_JSON).then((r) => r.json());
    this.idleBodyH = manifest?.meta?.idleBodyH ?? 240;
    this.feetGap = manifest?.meta?.feetGap ?? 0;
    this.idleFps = manifest?.meta?.idleFps ?? IDLE_FPS_DEFAULT;
    this.loopPoses = new Set<RonPose>(['idle', ...((manifest?.meta?.loop ?? []) as RonPose[])]);
    for (const s of manifest.sheets as Array<{ image: string; atlas: unknown }>) {
      const tex = (await Assets.load(`assets/ron/${s.image}`)) as Texture;
      const sheet = new Spritesheet(tex, s.atlas as ConstructorParameters<typeof Spritesheet>[1]);
      await sheet.parse();
      for (const [name, textures] of Object.entries(sheet.animations)) {
        this.anims[name as RonPose] = textures as Texture[];
      }
    }
    this.applyPose('idle');
  }

  setHeight(h: number): void {
    this.targetH = h;
    this.applyScale();
    this.shadow.width = h * 0.62;
    this.shadow.height = h * 0.12;
    this.shadow.y = -h * 0.01;
  }

  /** Resolve a pose to the animation it should actually play. */
  private resolve(pose: RonPose): RonPose {
    if (this.anims[pose]) return pose;
    const alias = POSE_ALIAS[pose];
    if (alias && this.anims[alias]) return alias;
    return 'idle';
  }

  private applyScale(): void {
    // scale so her idle body maps to targetH; nudge down by the (scaled) gap
    // from the source-frame bottom to her feet so she stays grounded on the shadow
    const s = this.targetH / this.idleBodyH;
    this.sprite.scale.set(s);
    this.sprite.y = this.feetGap * s;
  }

  private applyPose(pose: RonPose): void {
    const key = this.resolve(pose);
    const textures = this.anims[key];
    if (!textures) return;
    this.sprite.textures = textures;
    this.sprite.loop = this.loopPoses.has(key);
    this.sprite.animationSpeed = (key === 'idle' ? this.idleFps : ANIM_FPS) / 60;
    this.sprite.gotoAndPlay(0);
    this.applyScale();
  }

  /**
   * Switch pose; optionally auto-revert to idle after ms.
   *
   * A ONE-SHOT CLIP IS NEVER CUT MID-PLAY. The presenter pokes her from ~21
   * call sites, and every spin click lands another reaction — restarting the
   * clip from frame 0 each time is what read as "jumpy". Now:
   *   - a request for the SAME pose mid-clip only extends the revert horizon;
   *   - a request for a DIFFERENT pose mid-clip is PARKED and applied the
   *     moment the clip ends (newest request wins — reactions describe the
   *     latest event, so a stale parked one has nothing true to say);
   *   - idle fidgets (casual) are the exception: real reactions cut them.
   */
  show(pose: RonPose, revertMs?: number, opts?: { casual?: boolean }): void {
    if (this.destroyed) return; // guard a revert timer firing after teardown
    const now = performance.now();
    const key = this.resolve(pose);
    if (now < this.busyUntil && !this.casual) {
      if (key === this.resolve(this.pose)) {
        // same clip — let it play; just push the revert horizon out
        if (revertMs && this.revertTimer) {
          clearTimeout(this.revertTimer);
          const left = this.busyUntil - now;
          this.revertTimer = window.setTimeout(
            () => this.show('idle'),
            Math.max(revertMs, left + 300),
          );
        }
        return;
      }
      // park it (idle never parks — the revert that scheduled it will re-fire)
      if (pose !== 'idle') {
        this.pending = { pose, revertMs };
        if (!this.pendingTimer) {
          this.pendingTimer = window.setTimeout(() => {
            this.pendingTimer = null;
            const p = this.pending;
            this.pending = null;
            if (p && !this.destroyed) this.show(p.pose, p.revertMs);
          }, this.busyUntil - now);
        }
      }
      return;
    }
    if (this.revertTimer) {
      clearTimeout(this.revertTimer);
      this.revertTimer = null;
    }
    const changed = this.resolve(this.pose) !== key || !this.loopPoses.has(key);
    this.pose = pose;
    this.casual = Boolean(opts?.casual);
    this.inner.scale.set(1); // clear anything a previous tween left behind
    this.applyPose(pose);
    // NO SCALE PUNCH. There used to be a 160ms `0.94 -> 1` grow on every pose
    // change: it snapped her smaller and then zoomed her back out, which is the
    // twitch/zoom-out glitch. The clips are authored with their own attack —
    // they do not need a transform on top, and a transform that fights hand-
    // drawn motion always reads as a bug.
    void changed;
    const frames = this.anims[key]?.length ?? 0;
    const clipMs = (frames / ANIM_FPS) * 1000;
    this.busyUntil = this.loopPoses.has(key) ? 0 : now + clipMs;
    if (revertMs) {
      // hold the pose until the clip has finished (+ a beat), or revertMs,
      // whichever is longer — a 12fps clip can run ~2s
      const waitMs = this.loopPoses.has(key) ? revertMs : Math.max(revertMs, clipMs + 300);
      this.revertTimer = window.setTimeout(() => this.show('idle'), waitMs);
    }
  }

  /**
   * Roulette-wheel pick over AMBIENT_WEIGHT. Kept explicit rather than building
   * a repeated-entry array, so a weight far below 1 (faint) stays exact.
   */
  private static weightedPick(poses: RonPose[]): RonPose {
    const w = (p: RonPose) => AMBIENT_WEIGHT[p] ?? 1;
    let r = Math.random() * poses.reduce((t, p) => t + w(p), 0);
    for (const p of poses) {
      r -= w(p);
      if (r <= 0) return p;
    }
    return poses[poses.length - 1]; // float drift only
  }

  /**
   * EVERY NON-LOOPING CLIP THE ATLAS ACTUALLY LOADED, derived at run time
   * rather than hand-listed (owner call 2026-08-07: "I want all the extra
   * videos wired in"). `faint` used to be held out of the rotation as an
   * intro-only clip — it is in now. Because the pool is read off `this.anims`,
   * adding a sheet to ron_anim.json puts it in the loop on its own; there is no
   * list here that can be forgotten.
   */
  private ambientPool(): RonPose[] {
    return (Object.keys(this.anims) as RonPose[]).filter((p) => !this.loopPoses.has(p));
  }

  /**
   * SHE LOOPS ON HER OWN, INDEPENDENT OF THE GAME (owner call).
   *
   * She idles, and every ~9-21s plays one random clip, then returns to idle,
   * forever. Nothing about the round steers her — `react()` is inert — so she
   * can never be yanked mid-clip by a win, a loss, or a spin click, which is
   * what made her twitch.
   *
   * The gap is deliberately long and irregular: a short fixed beat reads as a
   * looping banner ad rather than a character idling. Tune it here.
   */
  startAmbientLoop(): void {
    const next = () => {
      if (this.destroyed) return;
      const wait = 9000 + Math.random() * 12000;
      window.setTimeout(() => {
        if (this.destroyed) return;
        // never interrupt a clip, and don't animate a hidden tab
        if (document.hidden || performance.now() < this.busyUntil) return next();
        const pool = this.ambientPool();
        if (!pool.length) return next();
        // never the same clip twice running, so the rotation reads as varied
        const choices = pool.length > 1 ? pool.filter((p) => p !== this.lastReact) : pool;
        const pick = Ron.weightedPick(choices);
        this.lastReact = pick;
        this.show(pick, 1);
        next();
      }, wait);
    };
    next();
  }

  /**
   * ONE-OFF ARRIVAL — the `faint` clip, played once at boot, then idle.
   *
   * That clip is the one whose FRAMES zoom: its middle rows are big close-ups
   * that fill the frame before pulling back out. So the zoom is the ARTWORK,
   * not a transform — no scale tween here, deliberately. Earlier attempts faked
   * it with scale and all of them read wrong, because a uniformly scaled
   * full-body pose is not the same thing as her coming at the camera.
   *
   * `show(pose, 1)` holds the pose for the clip's own full length (+300ms) and
   * reverts to idle on its own — see the revert logic in show().
   */
  entrance(): void {
    if (this.destroyed) return;
    this.show('faint', 1);
  }

  /**
   * INERT (owner call). She runs on her own loop — see startAmbientLoop — so
   * game events no longer steer her. Every event-driven pose change was another
   * chance to cut a clip short, and that was the jumpiness.
   *
   * Kept as a no-op rather than deleted: the presenter calls it from ~21 sites,
   * and stubbing here is one edit instead of twenty-one. Restore the body below
   * to put her back on the game's events.
   */
  react(_mood: RonMood, _revertMs?: number): void {
    return;
  }

  /** (former behaviour) Play a random animation for a mood, never repeating. */
  private reactByMood(mood: RonMood, revertMs?: number): void {
    const group = MOOD_POSES[mood].filter((p) => this.anims[p]);
    const src = group.length ? group : MOOD_POSES[mood];
    const pool =
      src.length > 1 && this.lastReact && src.includes(this.lastReact)
        ? src.filter((p) => p !== this.lastReact)
        : src;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    this.lastReact = pick;
    this.show(pick, revertMs);
  }

  /** Excitement tremble for beep steps 3-4. */
  tremble(durationMs = 600): void {
    void raf(
      durationMs,
      (k) => {
        if (this.inner.destroyed) return;
        this.inner.x = (Math.random() - 0.5) * 3 * (1 - k);
      },
      { ease: (t) => t, guard: alive(this.inner) },
    ).then(() => {
      if (!this.inner.destroyed) this.inner.x = 0;
    });
  }
}
