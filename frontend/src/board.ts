/**
 * The 6×6 buried field — PixiJS view.
 * Face-down soil plugs (stratum tile-backs) flip/flood open to reveal finds;
 * Hot Signal tag chips surface on tiles; Dig Deeper slides survivors down and
 * drops fresh plugs in one stratum deeper. All motion is rAF (see anim.ts).
 */
import { Assets, Container, Graphics, Sprite, Text, TextStyle, Texture } from 'pixi.js';
import { AABBRectangleBoundsProvider, Spine } from '@esotericsoftware/spine-pixi-v8';
import {
  COLS,
  EvUpdateGrid,
  ROWS,
  Stratum,
  SymbolId,
  TILES,
  TagDrop,
  colOf,
  rowOf,
} from './books';
import { alive, easeInQuad, easeOutBack, easeOutCubic, ms, raf, squash } from './anim';
import { audio } from './audio';

// symbol fill fraction of a tile. main.ts trims it ~10% on desktop (the big
// desktop board made the symbols read too large / crowded).
let SYM_FILL = 0.82;
export function setSymbolFill(v: number): void {
  SYM_FILL = v;
}

// symbols with a loaded texture (see loadBoardTextures). setState falls back to
// these so an unexpected/unloaded symbol can never render a blank placeholder.
const LOADED_SYMS: ReadonlySet<string> = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'L1', 'L2', 'L3', 'L4', 'SC', 'PP']);

type SpineSymbolSpec = { rig: string; entrance: string; idle: string };
const SPINE_SYMBOLS: Partial<Record<SymbolId, SpineSymbolSpec>> = {
  H1: { rig: 'ikura', entrance: 'pour', idle: 'bubble' },
  L1: { rig: 'wasabi', entrance: 'pop', idle: 'alive' },
  H2: { rig: 'tuna', entrance: 'assemble', idle: 'wiggle' },
  H3: { rig: 'octopus', entrance: 'snap', idle: 'sway' },
  H4: { rig: 'cleavers', entrance: 'assemble', idle: 'clack' },
  H5: { rig: 'tamago', entrance: 'wrap', idle: 'soft' },
  L2: { rig: 'soy', entrance: 'cap_on', idle: 'swim' },
  L3: { rig: 'chopsticks', entrance: 'drop', idle: 'tap' },
  L4: { rig: 'fishbones', entrance: 'assemble', idle: 'rattle' },
  SC: { rig: 'bento', entrance: 'open', idle: 'glimmer' },
  PP: { rig: 'fugu', entrance: 'poof', idle: 'toxic' },
};
// Stake serves each game below /{game}/{version}/index.html. Keep these URLs
// package-relative (matching every proven board texture above) and version the
// directory so a prior CDN-cached miss cannot suppress a corrected upload.
const SPINE_SYMBOL_ROOT = 'assets/spine/symbol_pilots_v2';
const readySpineRigs = new Set<string>();

// doc tags_sheet bands: verdigris bronze / silver-blue / glowing red-gold —
// band 1 must NOT read as the UI's meadow-green (one hue = one meaning)
const TAG_COLORS: Record<1 | 2 | 3, { bg: number; edge: number; text: number }> = {
  1: { bg: 0x8a6d35, edge: 0x57806a, text: 0xf3ecd9 },
  2: { bg: 0x8fb6d9, edge: 0x4a7099, text: 0x0d2b45 },
  3: { bg: 0xd94f3d, edge: 0xe8b54a, text: 0xffe9b0 },
};

class TileView extends Container {
  plug: Sprite;
  symbol: Sprite;
  spineSymbol: Spine | null = null;
  spineSymbolId: SymbolId | null = null;
  pit: Graphics;
  leftRim: Graphics;
  rightRim: Graphics;
  glassBevel: Graphics;
  chip: Container | null = null;
  ring: Graphics;
  content: Container;
  sym: SymbolId | null = null;
  stratum: Stratum = 0;
  faceUp = false;
  /** Right-column tiles hang their tag chip on the LEFT corner so the mascot's
   * hair can never cover the value (Stake round-2 item). */
  chipLeft = false;
  cell: number;
  /** true while a flip owns `content` — the ambient tick must not fight it */
  busy = false;
  phase = 0;
  pulseSpeed = 1;
  wiggleSpeed = 5;

  constructor(cell: number) {
    super();
    this.cell = cell;
    this.pit = new Graphics();
    this.pit.visible = false;
    this.symbol = new Sprite();
    this.symbol.anchor.set(0.5);
    this.symbol.visible = false;
    this.plug = new Sprite();
    this.plug.anchor.set(0.5);
    // Two additive edge catches sit over the face-down plug. Their alpha is
    // driven by the tile's physical board position in tick(), so the highlight
    // rolls across the whole grid instead of every tile blinking in unison.
    this.leftRim = new Graphics();
    this.rightRim = new Graphics();
    this.glassBevel = new Graphics();
    this.leftRim.blendMode = 'add';
    this.rightRim.blendMode = 'add';
    // ambient "alive" wrapper — idle pulse/wiggle live here so they never
    // fight the reveal/pop tweens that write plug/symbol/tile scale directly.
    this.content = new Container();
    this.content.addChild(this.pit, this.symbol, this.plug, this.glassBevel, this.leftRim, this.rightRim);
    this.ring = new Graphics();
    this.ring.visible = false;
    this.addChild(this.content, this.ring);
    this.phase = Math.random() * Math.PI * 2;
    this.pulseSpeed = 0.7 + Math.random() * 0.9; // independent interval per tile
    this.wiggleSpeed = 4 + Math.random() * 3;
  }

  /** Ambient idle motion — makes the board feel alive. Independent per tile;
   * the top-payer (H1) also wiggles when it's face-up. */
  tick(t: number): void {
    if (this.busy) return; // a flip owns content; resume ambient motion after
    const s = 1 + 0.06 * Math.sin(t * this.pulseSpeed + this.phase);
    this.content.scale.set(s);
    this.content.rotation =
      this.faceUp && this.sym === 'H1' && !this.spineSymbol ? 0.08 * Math.sin(t * this.wiggleSpeed + this.phase) : 0;
    if (!this.faceUp) {
      const travel = t * 1.45 - (this.x + this.y) * 0.018;
      const left = Math.pow((Math.sin(travel) + 1) * 0.5, 5);
      const right = Math.pow((Math.sin(travel - 0.72) + 1) * 0.5, 5);
      this.leftRim.alpha = 0.16 + left * 0.62;
      this.rightRim.alpha = 0.14 + right * 0.58;
      this.glassBevel.alpha = 0.58 + Math.max(left, right) * 0.34;
    }
  }

  setState(sym: SymbolId, stratum: Stratum, faceUp: boolean): void {
    this.sym = sym;
    this.stratum = stratum;
    this.faceUp = faceUp;
    // clamp stratum to the 3 loaded plug textures; fall back symbol so an
    // unloaded/unknown symbol never renders as a blank placeholder
    this.plug.texture = Texture.from(`tile${Math.min(Math.max(stratum, 0), 2)}`);
    this.plug.visible = !faceUp;
    this.plug.scale.set(this.cell / this.plug.texture.width);
    this.symbol.texture = Texture.from(`sym_${sym && LOADED_SYMS.has(sym) ? sym : 'L1'}`);
    this.selectSymbolRenderer(sym);
    this.setSymbolVisible(faceUp, faceUp);
    this.pit.visible = faceUp;
    this.leftRim.visible = this.rightRim.visible = !faceUp;
    this.glassBevel.visible = !faceUp;
    this.fit();
  }

  fit(): void {
    const s = this.cell;
    this.plug.width = this.plug.height = s;
    const edgeW = Math.max(2, s * 0.055);
    const edgeH = s * 0.72;
    const edgeY = -edgeH / 2;
    const edgeX = s / 2 - edgeW * 1.25;
    this.leftRim
      .clear()
      .roundRect(-edgeX, edgeY, edgeW, edgeH, edgeW / 2)
      .fill({ color: 0x68e9ff, alpha: 0.9 });
    this.rightRim
      .clear()
      .roundRect(edgeX - edgeW, edgeY, edgeW, edgeH, edgeW / 2)
      .fill({ color: 0xff4eb4, alpha: 0.82 });
    const inset = Math.max(2, s * 0.035);
    const radius = Math.max(7, s * 0.12);
    this.glassBevel
      .clear()
      .roundRect(-s / 2 + inset, -s / 2 + inset, s - inset * 2, s - inset * 2, radius)
      .stroke({ width: Math.max(1.5, s * 0.025), color: 0xc5f8ff, alpha: 0.5 })
      .moveTo(-s * 0.36, -s * 0.43)
      .lineTo(s * 0.26, -s * 0.43)
      .stroke({ width: Math.max(1.5, s * 0.022), color: 0x8af3ff, alpha: 0.48 })
      .moveTo(-s * 0.26, s * 0.43)
      .lineTo(s * 0.36, s * 0.43)
      .stroke({ width: Math.max(1.5, s * 0.022), color: 0xff70bd, alpha: 0.42 });
    const symScale = (s * SYM_FILL) / 512;
    this.symbol.scale.set(symScale);
    this.spineSymbol?.scale.set(symScale);
    // dug-out pit recess behind revealed finds — keeps the grid readable
    const r = Math.max(6, s * 0.12);
    this.pit
      .clear()
      .roundRect(-s / 2 + 1, -s / 2 + 1, s - 2, s - 2, r)
      .fill({ color: 0x4a3418, alpha: 0.55 })
      .roundRect(-s / 2 + 1, -s / 2 + 1, s - 2, s - 2, r)
      .stroke({ width: Math.max(2, s * 0.035), color: 0xe8d9b8, alpha: 0.7 });
  }

  /** Select a real Spine renderer for every live symbol, while preserving
   * the original WebP Sprite as an automatic per-tile fallback. */
  private selectSymbolRenderer(sym: SymbolId): void {
    if (this.spineSymbolId === sym && this.spineSymbol) return;
    if (this.spineSymbol) {
      this.spineSymbol.destroy({ children: true });
      this.spineSymbol = null;
      this.spineSymbolId = null;
    }
    const spec = SPINE_SYMBOLS[sym];
    if (!spec || !readySpineRigs.has(spec.rig)) return;
    const base = `${SPINE_SYMBOL_ROOT}/${spec.rig}/${spec.rig}`;
    try {
      const spine = Spine.from({
        skeleton: `${base}.json`,
        atlas: `${base}.atlas`,
        autoUpdate: true,
        boundsProvider: new AABBRectangleBoundsProvider(-256, -256, 512, 512),
      });
      spine.visible = false;
      spine.scale.set((this.cell * SYM_FILL) / 512);
      // pit, static fallback, Spine, then the face-down plug/rim stack
      this.content.addChildAt(spine, this.content.getChildIndex(this.plug));
      this.spineSymbol = spine;
      this.spineSymbolId = sym;
    } catch {
      // A missing/invalid runtime asset must degrade to the proven static art,
      // never to a blank tile or a failed game boot.
      this.spineSymbol = null;
      this.spineSymbolId = null;
    }
  }

  private setSymbolVisible(visible: boolean, entrance = false): void {
    this.symbol.visible = visible && !this.spineSymbol;
    if (!this.spineSymbol || !this.sym) return;
    this.spineSymbol.visible = visible;
    if (!visible) {
      this.spineSymbol.state.clearTracks();
      return;
    }
    const spec = SPINE_SYMBOLS[this.sym];
    if (!spec) return;
    this.spineSymbol.state.clearTracks();
    if (entrance) {
      this.spineSymbol.state.setAnimation(0, spec.entrance, false);
      this.spineSymbol.state.addAnimation(0, spec.idle, true, 0);
    } else {
      this.spineSymbol.state.setAnimation(0, spec.idle, true);
    }
  }

  resize(cell: number): void {
    this.cell = cell;
    this.fit();
    if (this.chip) this.positionChip();
  }

  /** Flip open: plug shrinks on X, symbol pops. */
  /**
   * A CARD FLIP, not a squash-and-balloon. Three phases on `content` (which
   * carries both faces, so one transform turns the whole card):
   *
   *   1. anticipation — a 50ms sink to 0.92. The wind-up that makes the turn
   *      read as intended motion instead of a glitch.
   *   2. front turns edge-on — x collapses on an ease-in while y bulges to
   *      1.06 (foreshortening), the tile lifts ~5% and the face shades toward
   *      slate as it turns away from the light.
   *   3. faces swap at the edge and the back OPENS with an overshoot past
   *      flat (easeOutBack), shading from bright edge-light back to neutral,
   *      settling down onto the mat.
   *
   * The symbol is part of the back face at full size from the moment it
   * appears — it inherits the card's opening from `content`, it does not grow
   * out of nothing on its own.
   */
  async reveal(fast: boolean): Promise<void> {
    if (this.faceUp) return;
    this.faceUp = true;
    this.busy = true;
    const half = ms(fast ? 80 : 120, 45);
    const target = (this.cell * SYM_FILL) / 512;
    const shade = (from: number, to: number, k: number) => {
      const f = [from >> 16, (from >> 8) & 255, from & 255];
      const t = [to >> 16, (to >> 8) & 255, to & 255];
      return (
        (Math.round(f[0] + (t[0] - f[0]) * k) << 16) |
        (Math.round(f[1] + (t[1] - f[1]) * k) << 8) |
        Math.round(f[2] + (t[2] - f[2]) * k)
      );
    };
    // 1 — anticipation
    await raf(ms(fast ? 35 : 50, 25), (k) => this.content.scale.set(1 - 0.08 * k), {
      guard: alive(this),
    });
    if (this.destroyed) return;
    // 2 — front turns edge-on
    await raf(
      half,
      (k) => {
        this.content.scale.x = 0.92 * (1 - k);
        this.content.scale.y = 0.92 + 0.14 * k;
        this.content.y = -this.cell * 0.05 * k;
        this.plug.tint = shade(0xffffff, 0x7f95ad, k);
      },
      { ease: easeInQuad, guard: alive(this) },
    );
    if (this.destroyed) return;
    // — the swap, at the edge
    this.plug.visible = false;
    this.leftRim.visible = this.rightRim.visible = false;
    this.glassBevel.visible = false;
    this.plug.tint = 0xffffff;
    this.pit.visible = true;
    this.setSymbolVisible(true, true);
    this.symbol.scale.set(target);
    this.spineSymbol?.scale.set(target);
    // 3 — back opens with overshoot, edge-light cooling to neutral
    await raf(
      half * 1.25,
      (k) => {
        this.content.scale.x = k;
        this.content.scale.y = 1.06 - 0.06 * k;
        this.content.y = -this.cell * 0.05 * (1 - k);
        this.symbol.tint = shade(0xdff2ff, 0xffffff, Math.min(1, k * 1.6));
      },
      { ease: easeOutBack, guard: alive(this) },
    );
    if (this.destroyed) return;
    this.content.scale.set(1);
    this.content.y = 0;
    this.symbol.tint = 0xffffff;
    this.busy = false;
  }

  /** The reverse of reveal(): the same card flip, run backwards. */
  async bury(): Promise<void> {
    if (!this.faceUp) return;
    this.faceUp = false;
    this.busy = true;
    const half = ms(110, 50);
    // back face turns edge-on...
    await raf(
      half,
      (k) => {
        this.content.scale.x = 1 - k;
        this.content.scale.y = 1 + 0.06 * k;
        this.content.y = -this.cell * 0.05 * k;
      },
      { ease: easeInQuad, guard: alive(this) },
    );
    if (this.destroyed) return;
    this.setSymbolVisible(false);
    this.pit.visible = false;
    this.plug.visible = true;
    this.leftRim.visible = this.rightRim.visible = true;
    this.glassBevel.visible = true;
    // ...and the front settles back down onto the mat
    await raf(
      half * 1.25,
      (k) => {
        this.content.scale.x = k;
        this.content.scale.y = 1.06 - 0.06 * k;
        this.content.y = -this.cell * 0.05 * (1 - k);
      },
      { ease: easeOutBack, guard: alive(this) },
    );
    if (this.destroyed) return;
    this.content.scale.set(1);
    this.content.y = 0;
    this.busy = false;
  }

  addTag(tag: TagDrop): void {
    this.removeTag();
    const c = new Container();
    const col = TAG_COLORS[tag.band];
    const r = this.cell * 0.19;
    const hex = new Graphics();
    // hexagonal chip
    hex.moveTo(r, 0);
    for (let i = 1; i <= 6; i++) {
      const a = (i * Math.PI) / 3;
      hex.lineTo(r * Math.cos(a), r * Math.sin(a));
    }
    hex.fill(col.bg).stroke({ width: Math.max(2, r * 0.16), color: col.edge });
    const label = new Text({
      text: `x${tag.value}`,
      style: new TextStyle({
        fontFamily: 'GDTitle, Baloo2',
        fontSize: Math.max(11, r * 0.95),
        fontWeight: '800',
        fill: col.text,
        stroke: { color: col.edge, width: Math.max(1.5, r * 0.09) },
      }),
    });
    label.anchor.set(0.5);
    c.addChild(hex, label);
    this.chip = c;
    this.addChild(c);
    this.positionChip();
    c.scale.set(0.001);
    void raf(ms(240, 130), (k) => c.scale.set(k), { ease: easeOutBack, guard: alive(c) });
  }

  private positionChip(): void {
    if (!this.chip) return;
    // chipLeft rides the tile's LEFT edge (-0.5): at desktop the mascot's hair
    // reaches past the -0.28 corner, and her react frames swing it further
    this.chip.position.set(this.cell * (this.chipLeft ? -0.5 : 0.28), -this.cell * 0.28);
  }

  removeTag(): void {
    if (this.chip) {
      this.chip.destroy({ children: true });
      this.chip = null;
    }
  }

  /** Sharp white additive win ring, held so wins read before clearing. */
  flashRing(on: boolean): void {
    this.ring.visible = on;
    if (!on) return;
    const s = this.cell;
    this.ring.clear().roundRect(-s / 2 + 2, -s / 2 + 2, s - 4, s - 4, s * 0.12).stroke({ width: Math.max(3, s * 0.055), color: 0xffffff });
    this.ring.blendMode = 'add';
    this.ring.alpha = 0;
    void raf(ms(180, 100), (k) => (this.ring.alpha = k), { guard: alive(this) });
  }
}

export interface BoardCallbacks {
  onTagSurfaced?: (tag: TagDrop) => void;
  onTileRevealed?: (tile: number, sym: SymbolId) => void;
}

export class BoardView extends Container {
  private tiles: (TileView | null)[] = new Array(TILES).fill(null);
  private cell = 64;
  private gap = 6;
  cb: BoardCallbacks = {};
  /** Server-bonus books ship a full face-up field per sweep and emit NO
   * sweepSegment to flip it, so refilled tiles must arrive face-up. Mock books
   * (progressive dig) keep this false. Set by the presenter per book. */
  boardDriven = false;

  /** Board pixel size for layout callers. */
  get sizePx(): number {
    return COLS * this.cell + (COLS - 1) * this.gap;
  }

  /** Drive the ambient idle motion — call every frame. */
  tick(t: number): void {
    for (const tv of this.tiles) tv?.tick(t);
  }

  layout(cell: number, gap: number): void {
    this.cell = cell;
    this.gap = gap;
    for (let t = 0; t < TILES; t++) {
      const tv = this.tiles[t];
      if (!tv) continue;
      tv.resize(cell);
      const { x, y } = this.posOf(t);
      tv.position.set(x, y);
    }
  }

  posOf(t: number): { x: number; y: number } {
    return {
      x: colOf(t) * (this.cell + this.gap) + this.cell / 2,
      y: rowOf(t) * (this.cell + this.gap) + this.cell / 2,
    };
  }

  /** Seed a fresh face-down field. */
  setField(board: SymbolId[], strata: Stratum[], faceUp = false): void {
    for (let t = 0; t < TILES; t++) {
      let tv = this.tiles[t];
      if (!tv) {
        tv = new TileView(this.cell);
        this.tiles[t] = tv;
        this.addChild(tv);
      }
      tv.removeTag();
      tv.flashRing(false);
      tv.chipLeft = colOf(t) === COLS - 1;
      tv.setState(board[t], strata[t], faceUp);
      const { x, y } = this.posOf(t);
      tv.position.set(x, y);
      tv.alpha = 1;
      tv.scale.set(1);
    }
  }

  /**
   * ATTRACT CLOSE. Flips the whole face-up greeting board back down, in a
   * diagonal sweep so it reads as one gesture rather than 36 things happening
   * at once. Used once at boot — the game opens showing real symbols (a far
   * better first impression than 36 identical plates) and then closes them.
   */
  async buryAll(): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (let t = 0; t < TILES; t++) {
      const tv = this.tiles[t];
      if (!tv) continue;
      // diagonal: row + col, so it wipes from the top-left corner outward
      const delay = (rowOf(t) + colOf(t)) * ms(38, 18);
      jobs.push(new Promise((res) => setTimeout(() => void tv.bury().then(res), delay)));
    }
    await Promise.all(jobs);
  }

  /** Re-bury between bonus sweeps: plugs drop back in from above. */
  async rebury(refills: Array<{ tile: number; symbol: SymbolId; stratum: Stratum }>): Promise<void> {
    const drops: Promise<void>[] = [];
    for (const r of refills) {
      const tv = this.tiles[r.tile];
      if (!tv) continue;
      tv.removeTag();
      tv.flashRing(false);
      tv.setState(r.symbol, r.stratum, false);
      const { x, y } = this.posOf(r.tile);
      const fromY = y - (rowOf(r.tile) + 2) * (this.cell + this.gap) * 0.6;
      tv.position.set(x, fromY);
      drops.push(
        raf(ms(300, 160), (k) => (tv.y = fromY + (y - fromY) * k), {
          delay: colOf(r.tile) * ms(18, 8),
          guard: alive(tv),
        }).then(() => {
          if (!tv.destroyed) tv.y = y;
        }),
      );
    }
    await Promise.all(drops);
  }

  /** Reveal a segment. Flood = staggered burst; flip = single. */
  async revealSegment(tiles: number[], kind: 'flip' | 'flood', tags: TagDrop[]): Promise<void> {
    const tagByTile = new Map(tags.map((t) => [t.tile, t]));
    if (kind === 'flip') {
      for (const t of tiles) {
        const tv = this.tiles[t];
        if (!tv) continue;
        await tv.reveal(true);
        this.cb.onTileRevealed?.(t, tv.sym!);
        const tag = tagByTile.get(t);
        if (tag) {
          tv.addTag(tag);
          this.cb.onTagSurfaced?.(tag);
        }
      }
      return;
    }
    audio.play('flood_pop');
    const per = ms(46, 24);
    const jobs = tiles.map((t, i) => {
      const tv = this.tiles[t];
      if (!tv) return Promise.resolve();
      return (async () => {
        await raf(1, () => {}, { delay: i * per });
        await tv.reveal(true);
        this.cb.onTileRevealed?.(t, tv.sym!);
        await squash(tv, 0.1, ms(180, 100));
        const tag = tagByTile.get(t);
        if (tag) {
          tv.addTag(tag);
          this.cb.onTagSurfaced?.(tag);
        }
      })();
    });
    await Promise.all(jobs);
  }

  /** Win highlight rings, held; returns tile positions for amount floats. */
  highlight(tiles: number[]): void {
    for (const t of tiles) this.tiles[t]?.flashRing(true);
  }

  /** Guarantee the given tiles are face-up before highlighting/popping. reveal()
   * no-ops on already-face-up tiles, so this is free for mock/base and flips any
   * server-bonus straggler that never got a sweepSegment. */
  async ensureFaceUp(tiles: number[]): Promise<void> {
    await Promise.all(tiles.map((t) => this.tiles[t]?.reveal(true) ?? Promise.resolve()));
  }

  clearHighlights(): void {
    for (const tv of this.tiles) tv?.flashRing(false);
  }

  /** Pop + clear winning tiles. */
  async popTiles(tiles: number[]): Promise<void> {
    const jobs = tiles.map((t, i) => {
      const tv = this.tiles[t];
      if (!tv) return Promise.resolve();
      return raf(
        ms(230, 130),
        (k) => {
          if (tv.destroyed) return;
          const s = k < 0.35 ? 1 + k * 0.5 : Math.max(0.001, 1.175 * (1 - (k - 0.35) / 0.65));
          tv.scale.set(s);
          tv.alpha = 1 - Math.max(0, (k - 0.5) / 0.5);
        },
        { delay: i * ms(16, 6), ease: (x) => x, guard: alive(tv) },
      );
    });
    await Promise.all(jobs);
  }

  /**
   * Dig Deeper — apply updateGrid: cleared tiles gone, survivors slide to
   * their new positions, incoming face-down plugs drop in from just above.
   */
  async applyUpdateGrid(ev: EvUpdateGrid): Promise<void> {
    audio.play('strata_crack');
    // snapshot views by source tile
    const bySrc = new Map<number, TileView>();
    for (let t = 0; t < TILES; t++) if (this.tiles[t]) bySrc.set(t, this.tiles[t]!);

    for (const t of ev.clearedTiles) {
      const tv = bySrc.get(t);
      if (tv) {
        bySrc.delete(t);
        tv.destroy({ children: true });
      }
    }

    const next: (TileView | null)[] = new Array(TILES).fill(null);
    const moves: Promise<void>[] = [];
    for (const s of ev.slides) {
      const tv = bySrc.get(s.from);
      if (!tv) continue;
      bySrc.delete(s.from);
      next[s.to] = tv;
      tv.chipLeft = colOf(s.to) === COLS - 1;
      const { x, y } = this.posOf(s.to);
      const fy = tv.y;
      moves.push(
        raf(ms(320, 170), (k) => (tv.y = fy + (y - fy) * k), { guard: alive(tv), ease: easeOutCubic }).then(() => {
          if (!tv.destroyed) {
            tv.y = y;
            tv.x = x;
          }
        }),
      );
    }
    // unmoved survivors stay in place
    for (const [t, tv] of bySrc) next[t] = tv;

    for (const inc of ev.incoming) {
      const tv = new TileView(this.cell);
      tv.chipLeft = colOf(inc.tile) === COLS - 1;
      // server bonus has no sweepSegment to reveal these later → arrive face-up
      tv.setState(inc.symbol, inc.stratum, this.boardDriven);
      const { x, y } = this.posOf(inc.tile);
      const startY = y - (rowOf(inc.tile) + 1.5) * (this.cell + this.gap);
      tv.position.set(x, startY);
      this.addChild(tv);
      next[inc.tile] = tv;
      moves.push(
        raf(ms(340, 180), (k) => (tv.y = startY + (y - startY) * k), {
          delay: colOf(inc.tile) * ms(20, 8),
          guard: alive(tv),
        }).then(() => {
          if (!tv.destroyed) tv.y = y;
        }),
      );
    }
    this.tiles = next;
    await Promise.all(moves);
  }

  /** The pipe strike beat on its tile. */
  async pipeStrike(tile: number): Promise<void> {
    const tv = this.tiles[tile];
    if (!tv) return;
    audio.play('pipe_clunk');
    await squash(tv, 0.22, ms(280, 160));
  }

  tileView(t: number): Container | null {
    return this.tiles[t];
  }

  /** Authoritative map of revealed paying symbols by tile (for pips). */
  revealedSymbols(): Map<number, SymbolId> {
    const out = new Map<number, SymbolId>();
    for (let t = 0; t < TILES; t++) {
      const tv = this.tiles[t];
      if (tv?.faceUp && tv.sym && tv.sym !== 'PP') out.set(t, tv.sym);
    }
    return out;
  }

  /** Global position of a tile's center (for FX/floats in other layers). */
  tileGlobal(t: number): { x: number; y: number } {
    const { x, y } = this.posOf(t);
    const p = this.toGlobal({ x, y });
    return { x: p.x, y: p.y };
  }
}

/** Preload all board textures into the Assets cache with friendly keys. */
export async function loadBoardTextures(): Promise<void> {
  const entries: Array<[string, string]> = [
    ['tile0', 'assets/tiles/tile0.webp'],
    ['tile1', 'assets/tiles/tile1.webp'],
    ['tile2', 'assets/tiles/tile2.webp'],
  ];
  for (const sym of ['H1', 'H2', 'H3', 'H4', 'H5', 'L1', 'L2', 'L3', 'L4', 'SC', 'PP']) {
    entries.push([`sym_${sym}`, `assets/symbols/${sym}.webp`]);
  }
  readySpineRigs.clear();
  const rigResults = Object.values(SPINE_SYMBOLS).map(async (spec) => {
    const base = `${SPINE_SYMBOL_ROOT}/${spec.rig}/${spec.rig}`;
    try {
      await Assets.load([`${base}.json`, `${base}.atlas`]);
      readySpineRigs.add(spec.rig);
    } catch (error) {
      // Do not let one bad CDN object turn every symbol static, and do not hide
      // the production cause: the static WebP still renders while the failed
      // rig and URL remain visible in the console for a Stake launch audit.
      console.error(`Spine symbol rig failed to load: ${spec.rig} (${base})`, error);
    }
  });
  const [texes] = await Promise.all([
    Promise.all(entries.map(([alias, src]) => Assets.load({ alias, src }))),
    Promise.all(rigResults),
  ]);
  // Mipmaps: symbols/tiles are drawn far smaller than their source art (a ~512px
  // symbol shows at ~45px per tile on mobile). Without mipmaps that heavy
  // minification aliases/shimmers; trilinear-filtered mipmaps keep them crisp.
  for (const tex of texes) {
    const src = (tex as Texture | undefined)?.source;
    if (src) {
      src.autoGenerateMipmaps = true;
      src.scaleMode = 'linear';
      src.update();
    }
  }
}
