#!/usr/bin/env node
/** Parse and simulate every pilot with the official Spine 4.2 core runtime. */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AnimationState,
  AnimationStateData,
  AtlasAttachmentLoader,
  Physics,
  Skeleton,
  SkeletonJson,
  TextureAtlas,
} from '../node_modules/@esotericsoftware/spine-pixi-v8/node_modules/@esotericsoftware/spine-core/dist/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pilotRoot = path.join(root, 'public/assets/spine/symbol_pilots');

class FakeTexture {
  constructor(width, height) {
    this.width = width;
    this.height = height;
  }
  setFilters() {}
  setWraps() {}
  dispose() {}
  getImage() { return { width: this.width, height: this.height }; }
}

const report = [];
for (const rig of ['wasabi', 'tuna', 'cleavers', 'octopus', 'ikura', 'tamago', 'soy', 'chopsticks', 'fishbones', 'bento', 'fugu']) {
  const directory = path.join(pilotRoot, rig);
  const atlas = new TextureAtlas(fs.readFileSync(path.join(directory, `${rig}.atlas`), 'utf8'));
  for (const page of atlas.pages) page.setTexture(new FakeTexture(page.width, page.height));
  const reader = new SkeletonJson(new AtlasAttachmentLoader(atlas));
  const data = reader.readSkeletonData(JSON.parse(fs.readFileSync(path.join(directory, `${rig}.json`), 'utf8')));
  const skeleton = new Skeleton(data);
  const animations = [];
  for (const animation of data.animations) {
    skeleton.setToSetupPose();
    const state = new AnimationState(new AnimationStateData(data));
    state.setAnimation(0, animation.name, false);
    let moved = false;
    const start = data.bones.map((boneData) => {
      const candidate = skeleton.findBone(boneData.name);
      return candidate ? [candidate.x, candidate.y, candidate.rotation, candidate.scaleX, candidate.scaleY] : [];
    });
    const duration = Math.max(animation.duration, 0.1);
    for (let time = 0; time <= duration + 0.05; time += 1 / 60) {
      state.update(1 / 60);
      state.apply(skeleton);
      skeleton.updateWorldTransform(Physics.update);
      data.bones.forEach((boneData, index) => {
        const candidate = skeleton.findBone(boneData.name);
        if (!candidate) return;
        const now = [candidate.x, candidate.y, candidate.rotation, candidate.scaleX, candidate.scaleY];
        if (now.some((value, component) => Math.abs(value - start[index][component]) > 0.001)) moved = true;
      });
    }
    if (!moved) throw new Error(`${rig}/${animation.name} did not move any bone`);
    animations.push({ name: animation.name, duration: Number(animation.duration.toFixed(3)) });
  }
  report.push({ rig, version: data.version, bones: data.bones.length, slots: data.slots.length, animations });
}

console.log(JSON.stringify(report, null, 2));
console.log('PASS: all eleven symbol rigs parse and animate on the official Spine 4.2 runtime.');
