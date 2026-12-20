// node tools/simtest.mjs  — オートパイロットで全コースの難易度と飛距離を確認する
import { COURSES, POSTURES, buildTrack, SliderSim, WaterSim, splashSpeed, makeRng } from '../js/physics.js';

function runSlider(track, postureFn, seed, startBonus = 7.5, skill = 1) {
  const rng = makeRng(seed);
  const sim = new SliderSim(track, rng);
  sim.start(startBonus);
  const dt = 1 / 120;
  let t = 0, res = null, delay = [];
  while (!res && t < 120) {
    sim.setPosture(postureFn(sim));
    // 人間っぽく少し遅れて反応する PD 制御
    const cmd = Math.max(-1, Math.min(1, -(3.0 * sim.theta + 0.9 * sim.omega) * skill));
    delay.push(cmd);
    const input = delay.length > 12 ? delay.shift() : 0;
    res = sim.step(dt, input);
    t += dt;
  }
  return { res, v: sim.v, maxV: sim.maxV, t, s: sim.s, len: track.length, sim };
}

function runWater(v0, posture, seed, hitRate = 0.7) {
  const rng = makeRng(seed + 99);
  const w = new WaterSim(v0, posture, rng);
  const dt = 1 / 120;
  let res = null, jumped = false;
  while (!res && w.t < 300) {
    if (w.waveTimer < 0.05 && !jumped) { if (rng.rand() < hitRate) w.jump(); jumped = true; }
    if (w.waveTimer > 0.5) jumped = false;
    const input = Math.max(-1, Math.min(1, -(2.5 * w.phi + 0.8 * w.phiDot)));
    res = w.step(dt, input);
  }
  return { res, km: w.km, t: w.t };
}

const smart = (sim) => {
  // 危なくなったらバランス姿勢、安全なら加速姿勢
  if (sim.danger > 0.55) return 3;
  if (sim.danger > 0.38) return 2;
  if (sim.danger > 0.22) return 1;
  return 0;
};

for (const c of COURSES) {
  const tr = buildTrack(c);
  console.log(`\n=== ${c.name}  len=${tr.length.toFixed(0)}m  start=${tr.startHeight.toFixed(1)}m`);
  const policies = [['dive', () => 0], ['lie', () => 1], ['sit', () => 2], ['star', () => 3], ['smart', smart]];
  for (const [name, fn] of policies) {
    let ok = 0, vs = [], kms = [], maxVs = [], fails = [];
    for (let seed = 1; seed <= 30; seed++) {
      const r = runSlider(tr, fn, seed);
      if (r.res === 'exit') {
        ok++;
        const lv = r.sim.launchVelocity();
        // 出口から着水までの放物線（ゲーム本体と同じ）
        const pos = lv.pos.slice(), vel = lv.vel.slice();
        while (pos[1] > 0.15) { vel[1] -= 9.81 / 120; for (let k = 0; k < 3; k++) { vel[k] *= 1 - 0.03 / 120; pos[k] += vel[k] / 120; } }
        const v0 = splashSpeed(vel);
        vs.push(v0); maxVs.push(r.maxV);
        kms.push(runWater(v0, name === 'smart' ? 1 : [0, 1, 2, 3][['dive', 'lie', 'sit', 'star'].indexOf(name)], seed).km);
      } else fails.push((r.s / r.len * 100).toFixed(0) + '%');
    }
    const avg = (a) => a.length ? (a.reduce((x, y) => x + y, 0) / a.length) : 0;
    console.log(`${name.padEnd(6)} clear ${String(ok).padStart(2)}/30  exitV=${avg(vs).toFixed(1)} maxV=${avg(maxVs).toFixed(1)}  km=${avg(kms).toFixed(0)} (max ${Math.max(0, ...kms).toFixed(0)})  fails@ ${fails.slice(0, 6).join(',')}`);
  }
}
