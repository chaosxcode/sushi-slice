import { Application, Assets } from 'pixi.js';
import { AABBRectangleBoundsProvider, Spine } from '@esotericsoftware/spine-pixi-v8';

type Pilot = {
  id: 'wasabi' | 'tuna' | 'cleavers' | 'octopus';
  title: string;
  detail: string;
  source: string;
  entrance: string;
  idle: string;
};

const PILOTS: Pilot[] = [
  { id: 'wasabi', title: 'Wasabi Gremlin', detail: '6 bones · gaze + double blink', source: 'L1', entrance: 'pop', idle: 'alive' },
  { id: 'tuna', title: 'Tuna Nigiri', detail: '3 bones · topping drop + settle', source: 'H2', entrance: 'assemble', idle: 'wiggle' },
  { id: 'cleavers', title: 'Twin Cleavers', detail: '4 bones · independent clash + glint', source: 'H4', entrance: 'assemble', idle: 'clack' },
  { id: 'octopus', title: 'Octopus Arm', detail: '4-bone chain · segmented sway', source: 'H3', entrance: 'snap', idle: 'sway' },
];
const SPINE_SYMBOL_ROOT = 'assets/spine/symbol_pilots_v2';

const css = `
  #symbol-spine-pilots{position:fixed;inset:0;z-index:100000;overflow:hidden;color:#fff;
    background:radial-gradient(circle at 50% 12%,#173358 0,#090f1d 48%,#04070d 100%);
    font-family:Rubik,system-ui,sans-serif}
  #symbol-spine-pilots canvas{position:absolute;inset:0;width:100%;height:100%}
  .ssp-head{position:absolute;z-index:3;left:20px;right:20px;top:14px;text-align:center;pointer-events:none}
  .ssp-kicker{color:#59f4ff;font-size:11px;font-weight:900;letter-spacing:.22em;text-transform:uppercase}
  .ssp-head h1{font:900 clamp(25px,4vw,42px)/1 Baloo2,Rubik,sans-serif;margin:3px 0 4px;
    text-shadow:0 0 20px rgba(89,244,255,.28)}
  .ssp-head p{margin:0;color:#aebdd2;font-size:clamp(11px,1.5vw,14px)}
  .ssp-grid{position:absolute;z-index:2;inset:108px 20px 16px;display:grid;grid-template-columns:repeat(2,1fr);
    grid-template-rows:repeat(2,1fr);gap:14px;pointer-events:none}
  .ssp-card{position:relative;min-height:0;border:1px solid rgba(89,244,255,.35);border-radius:18px;
    background:linear-gradient(145deg,rgba(20,39,64,.50),rgba(7,12,23,.30));
    box-shadow:inset 0 0 0 1px rgba(255,46,136,.10),0 12px 38px rgba(0,0,0,.25);overflow:hidden}
  .ssp-card::before{content:'';position:absolute;inset:0;background:linear-gradient(115deg,transparent 30%,rgba(255,255,255,.07) 46%,transparent 60%);transform:translateX(-100%);animation:sspSweep 4.8s linear infinite}
  @keyframes sspSweep{to{transform:translateX(100%)}}
  .ssp-copy{position:absolute;left:15px;top:13px}
  .ssp-title{font:900 clamp(15px,2vw,22px)/1 Baloo2,Rubik,sans-serif}
  .ssp-detail{margin-top:4px;color:#7eeaf5;font-size:11px;font-weight:700}
  .ssp-original{position:absolute;left:14px;bottom:14px;width:62px;height:62px;border-radius:12px;
    border:1px solid rgba(255,255,255,.22);background:rgba(1,4,10,.62);object-fit:contain;opacity:.78}
  .ssp-original-label{position:absolute;left:18px;bottom:79px;color:#7f90a8;font-size:8px;font-weight:900;letter-spacing:.12em}
  .ssp-actions{position:absolute;right:13px;bottom:13px;display:flex;gap:7px;pointer-events:auto}
  .ssp-actions button{appearance:none;border:1px solid rgba(89,244,255,.55);border-radius:999px;padding:8px 12px;
    background:#10243b;color:#eaffff;font:800 10px/1 Rubik,system-ui;cursor:pointer;box-shadow:inset 0 0 0 1px rgba(255,46,136,.18)}
  .ssp-actions button:first-child{background:linear-gradient(135deg,#ff2e88,#a81870);border-color:#ff83ba}
  .ssp-badge{position:absolute;right:14px;top:13px;padding:5px 8px;border-radius:999px;background:rgba(5,10,20,.75);
    color:#b8c7da;font-size:9px;font-weight:800;letter-spacing:.08em}
  @media(max-width:700px){.ssp-grid{inset:96px 8px 8px;gap:7px}.ssp-card{border-radius:12px}.ssp-head{top:8px}.ssp-detail{display:none}.ssp-copy{left:9px;top:9px}.ssp-badge{right:8px;top:8px}.ssp-original{width:44px;height:44px;left:8px;bottom:8px}.ssp-original-label{display:none}.ssp-actions{right:7px;bottom:7px;gap:4px}.ssp-actions button{padding:7px 8px;font-size:9px}}
  @media(prefers-reduced-motion:reduce){.ssp-card::before{animation:none}}
`;

function play(spine: Spine, pilot: Pilot, entrance: boolean): void {
  spine.state.clearTracks();
  if (entrance) {
    spine.state.setAnimation(0, pilot.entrance, false);
    spine.state.addAnimation(0, pilot.idle, true, 0);
  } else {
    spine.state.setAnimation(0, pilot.idle, true);
  }
}

export async function mountSymbolSpinePilots(): Promise<void> {
  document.getElementById('loader')?.remove();
  const existing = document.getElementById('symbol-spine-pilots');
  if (existing) existing.remove();

  const style = document.createElement('style');
  style.textContent = css;
  document.head.appendChild(style);
  const root = document.createElement('main');
  root.id = 'symbol-spine-pilots';
  root.innerHTML = `
    <header class="ssp-head">
      <div class="ssp-kicker">Official Spine 4.2 runtime pilots</div>
      <h1>Living Sushi Symbols</h1>
      <p>Original art, cut into real attachments and driven by bones. Use REPLAY to fire each reveal animation.</p>
    </header>
    <section class="ssp-grid">
      ${PILOTS.map((pilot) => `
        <article class="ssp-card" data-pilot="${pilot.id}">
          <div class="ssp-copy"><div class="ssp-title">${pilot.title}</div><div class="ssp-detail">${pilot.detail}</div></div>
          <div class="ssp-badge">SPINE</div>
          <span class="ssp-original-label">ORIGINAL</span><img class="ssp-original" src="/assets/symbols/${pilot.source}.webp" alt="Original ${pilot.title}">
          <div class="ssp-actions"><button type="button" data-action="replay">REPLAY</button><button type="button" data-action="idle">IDLE</button></div>
        </article>`).join('')}
    </section>`;
  document.body.appendChild(root);

  const app = new Application();
  await app.init({ resizeTo: root, antialias: true, autoDensity: true, resolution: Math.min(devicePixelRatio || 1, 2), backgroundAlpha: 0, preference: 'webgl' });
  root.prepend(app.canvas);

  const urls = PILOTS.flatMap((pilot) => {
    const base = `${SPINE_SYMBOL_ROOT}/${pilot.id}/${pilot.id}`;
    return [`${base}.json`, `${base}.atlas`];
  });
  await Assets.load(urls);

  const instances = new Map<Pilot['id'], Spine>();
  for (const pilot of PILOTS) {
    const base = `${SPINE_SYMBOL_ROOT}/${pilot.id}/${pilot.id}`;
    const spine = Spine.from({
      skeleton: `${base}.json`,
      atlas: `${base}.atlas`,
      autoUpdate: true,
      boundsProvider: new AABBRectangleBoundsProvider(-256, -256, 512, 512),
    });
    app.stage.addChild(spine);
    instances.set(pilot.id, spine);
    play(spine, pilot, true);
  }

  const layout = () => {
    const width = root.clientWidth;
    const height = root.clientHeight;
    const margin = width <= 700 ? 8 : 20;
    const gap = width <= 700 ? 7 : 14;
    const top = width <= 700 ? 96 : 108;
    const bottom = width <= 700 ? 8 : 16;
    const cellWidth = (width - margin * 2 - gap) / 2;
    const cellHeight = (height - top - bottom - gap) / 2;
    const symbolScale = Math.max(0.18, Math.min(cellWidth * 0.64, cellHeight * 0.74) / 512);
    PILOTS.forEach((pilot, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const instance = instances.get(pilot.id)!;
      instance.position.set(
        margin + column * (cellWidth + gap) + cellWidth * 0.54,
        top + row * (cellHeight + gap) + cellHeight * 0.56,
      );
      instance.scale.set(symbolScale);
    });
  };
  layout();
  window.addEventListener('resize', layout);

  root.querySelectorAll<HTMLElement>('.ssp-card').forEach((card) => {
    const pilot = PILOTS.find((candidate) => candidate.id === card.dataset.pilot)!;
    const spine = instances.get(pilot.id)!;
    card.querySelector('[data-action="replay"]')?.addEventListener('click', () => play(spine, pilot, true));
    card.querySelector('[data-action="idle"]')?.addEventListener('click', () => play(spine, pilot, false));
  });

  Object.assign(window, { __spinePilotsReady: true, __spinePilots: Object.fromEntries(instances) });
}
