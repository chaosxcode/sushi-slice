import * as spine from '@esotericsoftware/spine-webgl';

export type CountupTier = 'big_win' | 'mega_win' | 'super_mega_win' | 'epic_win' | 'total_win';

type Bounds = { x: number; y: number; width: number; height: number };

type Runtime = {
  skeletonData: spine.SkeletonData;
  skeleton: spine.Skeleton;
  state: spine.AnimationState;
};

const ASSET_PATH = 'assets/spine/countup_tiers_sushi/';

class SushiCountupSpine {
  private readonly host = document.getElementById('bigwin');
  private readonly canvas = document.getElementById('bigwin-spine') as HTMLCanvasElement | null;
  private spineCanvas: spine.SpineCanvas | null = null;
  private runtime: Runtime | null = null;
  private bounds: Bounds = { x: -430, y: -310, width: 860, height: 620 };
  private pendingTier: CountupTier | null = null;
  private failed = false;

  constructor() {
    if (!this.canvas || !this.host) return;
    try {
      this.spineCanvas = new spine.SpineCanvas(this.canvas, {
        pathPrefix: ASSET_PATH,
        webglConfig: {
          alpha: true,
          antialias: true,
          premultipliedAlpha: true,
          preserveDrawingBuffer: false,
        },
        app: {
          loadAssets: (canvas) => {
            canvas.assetManager.loadText('countup_tiers.json');
            canvas.assetManager.loadTextureAtlas('countup_tiers.atlas');
          },
          initialize: (canvas) => this.initialize(canvas),
          update: (_canvas, delta) => this.update(delta),
          render: (canvas) => this.render(canvas),
          error: (_canvas, errors) => {
            this.failed = true;
            this.host?.classList.remove('spine-ready');
            if (new URLSearchParams(location.search).get('debug') === '1') {
              console.error('Sushi countup Spine failed to load', errors);
            }
          },
        },
      });
    } catch (error) {
      this.failed = true;
      if (new URLSearchParams(location.search).get('debug') === '1') {
        console.error('Sushi countup Spine failed to initialize', error);
      }
    }
  }

  get available(): boolean {
    return !this.failed && Boolean(this.canvas && this.spineCanvas);
  }

  play(tier: CountupTier): void {
    if (!this.available) return;
    this.pendingTier = tier;
    if (!this.runtime) return;
    this.startTier(tier);
  }

  remove(tier: CountupTier): void {
    const runtime = this.runtime;
    if (!runtime) return;
    runtime.state.clearTracks();
    runtime.state.setAnimation(0, `${tier}/remove`, false);
  }

  private initialize(canvas: spine.SpineCanvas): void {
    const atlas = canvas.assetManager.get('countup_tiers.atlas');
    const json = canvas.assetManager.get('countup_tiers.json');
    if (!atlas || !json) throw new Error('Countup Spine assets were not available after loading');

    const attachmentLoader = new spine.AtlasAttachmentLoader(atlas);
    const skeletonJson = new spine.SkeletonJson(attachmentLoader);
    const skeletonData = skeletonJson.readSkeletonData(json);
    const skeleton = new spine.Skeleton(skeletonData);
    const stateData = new spine.AnimationStateData(skeletonData);
    stateData.defaultMix = 0.08;
    const state = new spine.AnimationState(stateData);
    this.runtime = { skeletonData, skeleton, state };
    this.host?.classList.add('spine-ready');

    if (this.pendingTier) this.startTier(this.pendingTier);
  }

  private startTier(tier: CountupTier): void {
    const runtime = this.runtime;
    if (!runtime) return;
    this.bounds = this.calculateTierBounds(runtime.skeletonData, tier);
    runtime.skeleton.setToSetupPose();
    runtime.state.clearTracks();
    runtime.state.setAnimation(0, `${tier}/setup`, false);
    runtime.state.addAnimation(0, `${tier}/trigger`, false, 0);
    runtime.state.addAnimation(0, `${tier}/idle`, true, 0);
    runtime.state.apply(runtime.skeleton);
    runtime.skeleton.updateWorldTransform();
  }

  private update(delta: number): void {
    const runtime = this.runtime;
    if (!runtime) return;
    runtime.state.update(delta);
    runtime.skeleton.update(delta);
    runtime.state.apply(runtime.skeleton);
    runtime.skeleton.updateWorldTransform();
  }

  private render(canvas: spine.SpineCanvas): void {
    const { gl, renderer } = canvas;
    const htmlCanvas = canvas.htmlCanvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayWidth = Math.max(1, Math.round(htmlCanvas.clientWidth * dpr));
    const displayHeight = Math.max(1, Math.round(htmlCanvas.clientHeight * dpr));
    if (htmlCanvas.width !== displayWidth || htmlCanvas.height !== displayHeight) {
      htmlCanvas.width = displayWidth;
      htmlCanvas.height = displayHeight;
    }
    gl.viewport(0, 0, displayWidth, displayHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    const runtime = this.runtime;
    if (!runtime) return;
    const canvasAspect = displayWidth / displayHeight;
    const boundsAspect = this.bounds.width / this.bounds.height;
    let viewportWidth = this.bounds.width;
    let viewportHeight = this.bounds.height;
    if (boundsAspect > canvasAspect) viewportHeight = viewportWidth / canvasAspect;
    else viewportWidth = viewportHeight * canvasAspect;
    renderer.camera.viewportWidth = viewportWidth;
    renderer.camera.viewportHeight = viewportHeight;
    renderer.camera.zoom = 1;
    renderer.camera.position.x = this.bounds.x + this.bounds.width / 2;
    renderer.camera.position.y = this.bounds.y + this.bounds.height / 2;
    renderer.camera.position.z = 0;
    renderer.camera.update();

    renderer.begin();
    renderer.drawSkeleton(runtime.skeleton, false);
    renderer.end();
  }

  private calculateTierBounds(skeletonData: spine.SkeletonData, tier: CountupTier): Bounds {
    const sampleSkeleton = new spine.Skeleton(skeletonData);
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const suffix of ['trigger', 'idle'] as const) {
      const animation = skeletonData.findAnimation(`${tier}/${suffix}`);
      if (!animation) continue;
      const samples = Math.max(3, Math.min(36, Math.ceil(animation.duration * 14)));
      for (let index = 0; index <= samples; index += 1) {
        const time = animation.duration * (index / samples);
        sampleSkeleton.setToSetupPose();
        animation.apply(
          sampleSkeleton,
          -1,
          time,
          false,
          [],
          1,
          spine.MixBlend.setup,
          spine.MixDirection.mixIn,
        );
        sampleSkeleton.updateWorldTransform();
        const bounds = sampleSkeleton.getBoundsRect();
        if (!this.usable(bounds)) continue;
        minX = Math.min(minX, bounds.x);
        minY = Math.min(minY, bounds.y);
        maxX = Math.max(maxX, bounds.x + bounds.width);
        maxY = Math.max(maxY, bounds.y + bounds.height);
      }
    }
    if (!Number.isFinite(minX)) return { x: -430, y: -310, width: 860, height: 620 };
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const paddingX = Math.max(34, width * 0.1);
    const paddingY = Math.max(30, height * 0.12);
    return {
      x: minX - paddingX,
      y: minY - paddingY,
      width: width + paddingX * 2,
      height: height + paddingY * 2,
    };
  }

  private usable(bounds: Bounds): boolean {
    return (
      Number.isFinite(bounds.x) &&
      Number.isFinite(bounds.y) &&
      Number.isFinite(bounds.width) &&
      Number.isFinite(bounds.height) &&
      bounds.width > 0.01 &&
      bounds.height > 0.01
    );
  }
}

export function countupTierFor(winX: number, isMaxWin: boolean): CountupTier {
  if (isMaxWin) return 'total_win';
  if (winX >= 2500) return 'epic_win';
  if (winX >= 500) return 'super_mega_win';
  if (winX >= 100) return 'mega_win';
  return 'big_win';
}

export function countupRemoveMs(tier: CountupTier): number {
  if (tier === 'epic_win') return 1100;
  if (tier === 'super_mega_win') return 633;
  if (tier === 'mega_win') return 567;
  if (tier === 'total_win') return 600;
  return 533;
}

export const sushiCountupSpine = new SushiCountupSpine();
