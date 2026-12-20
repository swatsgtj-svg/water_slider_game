// ============================================================
//  physics.js  — 描画に依存しない純粋なシミュレーション部分
//  (node からもテストできるように three.js は使わない)
// ============================================================

export const G = 9.81;

// ---- 水上パートのスケール ---------------------------------
// 実際の速度 (m/s) 1m 進むごとに何 km 進んだことにするか
export const KM_PER_M = 13;
// 画面上 1km を何 m で表示するか（見た目の速度 = 実速度 × 約2）
export const VIS_M_PER_KM = 2.1 / KM_PER_M;

// 太平洋ルート上の目印 (km)
export const ROUTE = [
  { km: 0, name: '日本・湘南', lon: 139.5, lat: 35.3 },
  { km: 1000, name: '伊豆・小笠原沖', lon: 149.5, lat: 33.0 },
  { km: 3900, name: '日付変更線', lon: 180.0, lat: 29.5 },
  { km: 4150, name: 'ミッドウェー島', lon: 182.6, lat: 28.2 },
  { km: 6250, name: 'ハワイ・オアフ島', lon: 202.1, lat: 21.3 },
  { km: 10300, name: 'アメリカ・ロサンゼルス', lon: 241.8, lat: 34.0 },
];
export const USA_KM = 10300;

// ---- 姿勢 ---------------------------------------------------
//   drag     : 空気/水の抵抗 (v² 比例)  小さいほど加速重視
//   mu       : 摩擦
//   wobble   : 揺れ（乱れ）の大きさ
//   control  : 体重移動でバランスを戻す力
//   damp     : ブレの収まりやすさ
export const POSTURES = [
  {
    id: 'dive', key: '1', name: '頭からダイブ', short: 'ダイブ', type: '加速 MAX',
    drag: 0.0040, mu: 0.028, wobble: 1.55, control: 0.70, damp: 1.5,
    waterDrag: 0.80, waterWobble: 1.45, waterControl: 0.8,
  },
  {
    id: 'lie', key: '2', name: 'あおむけ寝そべり', short: '寝そべり', type: '加速重視',
    drag: 0.0056, mu: 0.034, wobble: 1.05, control: 0.95, damp: 2.0,
    waterDrag: 0.90, waterWobble: 1.1, waterControl: 1.0,
  },
  {
    id: 'sit', key: '3', name: 'すわり', short: 'すわり', type: 'バランス重視',
    drag: 0.0085, mu: 0.045, wobble: 0.70, control: 1.25, damp: 2.7,
    waterDrag: 1.08, waterWobble: 0.75, waterControl: 1.25,
  },
  {
    id: 'star', key: '4', name: '大の字ブレーキ', short: '大の字', type: 'バランス MAX',
    drag: 0.0160, mu: 0.075, wobble: 0.38, control: 1.55, damp: 3.5,
    waterDrag: 1.45, waterWobble: 0.45, waterControl: 1.5,
  },
];

// ---- コース --------------------------------------------------
// S(長さ, 下り角度°)            : 直線
// T(半径, 旋回角°(+左/-右), 下り角度°) : カーブ
const S = (len, pitch) => ({ len, turn: 0, pitch });
const T = (radius, turn, pitch) => ({ len: Math.abs(turn) * Math.PI / 180 * radius, turn, pitch });

export const COURSES = [
  {
    id: 'easy', name: 'ちびっこウェーブ', level: 1, stars: '★☆☆☆',
    desc: 'ゆるやかなカーブが続く入門コース。まずはここで練習！',
    color: 0x2fb6ff, stripe: 0xffffff, radius: 1.8, lip: 1.52,
    segs: [S(14, 16), T(30, 80, 11), S(10, 14), T(28, -100, 11), S(12, 15), T(34, 120, 10), S(16, 13), T(30, -70, 10), S(22, 14), S(6, 4)],
  },
  {
    id: 'normal', name: 'うずしおスパイラル', level: 2, stars: '★★☆☆',
    desc: '鳴門の渦をイメージした大回転。目が回らないように！',
    color: 0xffc21a, stripe: 0xff5a1f, radius: 1.7, lip: 1.47,
    segs: [S(18, 24), T(24, 360, 13), S(14, 22), T(30, -90, 14), T(30, 90, 14), S(10, 18), T(22, -300, 14), S(28, 24), S(6, 4)],
  },
  {
    id: 'hard', name: '富士山ドロップ', level: 3, stars: '★★★☆',
    desc: '急降下からの切り返し連続。スピードと姿勢の使い分けがカギ。',
    color: 0xff3b5c, stripe: 0xffffff, radius: 1.6, lip: 1.43,
    segs: [S(24, 38), T(34, 100, 24), S(18, 34), T(32, -120, 22), T(32, 110, 22), S(26, 36), T(38, -200, 20), S(18, 30), T(34, 70, 18), S(36, 32), S(6, 4)],
  },
  {
    id: 'extreme', name: '天狗の大滝', level: 4, stars: '★★★★',
    desc: 'ほぼ垂直の大滝から始まる伝説のコース。アメリカに届くのはここだけ…？',
    color: 0x8a3dff, stripe: 0x39ffe1, radius: 1.55, lip: 1.40,
    segs: [S(26, 62), S(10, 34), T(40, -110, 26), S(22, 48), T(40, 120, 26), T(40, -120, 26), S(30, 46), T(46, -340, 22), S(26, 52), T(44, 90, 22), S(46, 44), S(6, 4)],
  },
];

// ============================================================
//  トラック生成
// ============================================================
export function buildTrack(course, ds = 0.5) {
  // 1) 生データ（区間ごとの旋回率と下り角）を ds 刻みで並べる
  const rawTurn = [], rawPitch = [];
  for (const seg of course.segs) {
    const n = Math.max(1, Math.round(seg.len / ds));
    const rate = (seg.turn * Math.PI / 180) / (n * ds); // rad / m
    for (let i = 0; i < n; i++) { rawTurn.push(rate); rawPitch.push(seg.pitch * Math.PI / 180); }
  }
  // 出口のジャンプ台（少し上向き）
  const kick = Math.round(6 / ds);
  for (let i = 0; i < kick; i++) { rawTurn.push(0); rawPitch.push(-9 * Math.PI / 180); }

  // 2) 移動平均でなめらかに
  const smooth = (arr, halfWin) => {
    const out = new Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      let sum = 0, c = 0;
      for (let j = i - halfWin; j <= i + halfWin; j++) {
        const k = Math.min(arr.length - 1, Math.max(0, j));
        sum += arr[k]; c++;
      }
      out[i] = sum / c;
    }
    return out;
  };
  const turn = smooth(smooth(rawTurn, Math.round(4 / ds)), Math.round(3 / ds));
  const pitch = smooth(smooth(rawPitch, Math.round(5 / ds)), Math.round(3 / ds));

  // 3) 積分して中心線を作る
  const n = turn.length + 1;
  const pos = new Float64Array(n * 3);
  const tan = new Float64Array(n * 3);
  let x = 0, y = 0, z = 0, psi = 0; // psi: 進行方位 (0 = -Z 方向)
  for (let i = 0; i < n; i++) {
    const p = pitch[Math.min(i, pitch.length - 1)];
    const dx = -Math.sin(psi) * Math.cos(p);
    const dy = -Math.sin(p);
    const dz = -Math.cos(psi) * Math.cos(p);
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    tan[i * 3] = dx; tan[i * 3 + 1] = dy; tan[i * 3 + 2] = dz;
    if (i < n - 1) {
      x += dx * ds; y += dy * ds; z += dz * ds;
      psi += turn[i] * ds;
    }
  }
  // 出口の高さを海面 + 2.2m に合わせる
  const exitY = 2.2;
  const shift = exitY - y;
  for (let i = 0; i < n; i++) pos[i * 3 + 1] += shift;

  // 4) フレーム (T, R, N) と曲率ベクトル K = dT/ds
  const R = new Float64Array(n * 3), N = new Float64Array(n * 3), K = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const tx = tan[i * 3], ty = tan[i * 3 + 1], tz = tan[i * 3 + 2];
    // R = T × up(0,1,0) = (ty*0 - tz*1, tz*0 - tx*0, tx*1 - ty*0) = (-tz, 0, tx)
    let rx = -tz, rz = tx; const rl = Math.hypot(rx, rz) || 1; rx /= rl; rz /= rl;
    R[i * 3] = rx; R[i * 3 + 1] = 0; R[i * 3 + 2] = rz;
    // N = R × T
    N[i * 3] = 0 * tz - rz * ty;
    N[i * 3 + 1] = rz * tx - rx * tz;
    N[i * 3 + 2] = rx * ty - 0 * tx;
    const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
    const span = (b - a) * ds;
    for (let c = 0; c < 3; c++) K[i * 3 + c] = (tan[b * 3 + c] - tan[a * 3 + c]) / span;
  }

  return {
    course, ds, n, length: (n - 1) * ds,
    pos, tan, R, N, K,
    startHeight: pos[1],
    exitHeading: Math.atan2(-tan[(n - 1) * 3], -tan[(n - 1) * 3 + 2]),
  };
}

// s における各量を補間して返す（out オブジェクトを再利用）
export function sampleTrack(tr, s, out) {
  const f = Math.min(tr.n - 1.0001, Math.max(0, s / tr.ds));
  const i = Math.floor(f), t = f - i, j = i + 1;
  for (const key of ['pos', 'tan', 'R', 'N', 'K']) {
    const src = tr[key];
    const o = out[key] || (out[key] = [0, 0, 0]);
    for (let c = 0; c < 3; c++) o[c] = src[i * 3 + c] * (1 - t) + src[j * 3 + c] * t;
  }
  return out;
}

// ============================================================
//  乱数（テスト用にシード可能）
// ============================================================
export function makeRng(seed = Date.now() % 2147483647) {
  let s = seed >>> 0 || 1;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const gauss = () => {
    let u = 0, v = 0;
    while (u === 0) u = rand();
    v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return { rand, gauss };
}

// ============================================================
//  スタートダッシュ判定
// ============================================================
// dt: GO の瞬間からのずれ（秒, 負=早い）
export function judgeStart(dt) {
  if (dt < -0.12) return { label: 'フライング…', bonus: 0.5, cls: 'bad', stumble: true };
  const a = Math.abs(dt);
  if (a <= 0.06) return { label: 'PERFECT!!', bonus: 11, cls: 'perfect' };
  if (a <= 0.15) return { label: 'GREAT!', bonus: 7.5, cls: 'great' };
  if (a <= 0.30) return { label: 'GOOD', bonus: 4.5, cls: 'good' };
  return { label: 'おそい…', bonus: 2, cls: 'bad' };
}

// ============================================================
//  スライダー区間のシミュレーション
// ============================================================
export class SliderSim {
  constructor(track, rng = makeRng()) {
    this.tr = track;
    this.rng = rng;
    this.s = 0.5;
    this.v = 0;
    this.theta = 0;     // 断面上の角度 (0 = 底, +右)
    this.omega = 0;
    this.noise = 0;
    this.posture = 1;
    this.postureBlend = 1; // 姿勢変更直後は 0 → 1
    this.state = 'ready'; // ready | slide | flyout | exit
    this.maxV = 0;
    this.lastPress = 0;
    this.danger = 0;
    this.smp = {};
  }

  start(bonus, stumble = false) {
    this.state = 'slide';
    this.v = bonus;
    if (stumble) { this.omega = (this.rng.rand() < 0.5 ? -1 : 1) * 1.2; }
  }

  setPosture(i) {
    if (i === this.posture) return;
    this.posture = i;
    this.postureBlend = 0;
  }

  // input: -1(左) .. +1(右)
  step(dt, input) {
    if (this.state !== 'slide') return;
    const tr = this.tr, P = POSTURES[this.posture];
    const sm = sampleTrack(tr, this.s, this.smp);
    const { tan: Tv, R: Rv, N: Nv, K: Kv } = sm;
    const v = this.v;
    const r = tr.course.radius - 0.35; // 体の中心が通る半径

    // 見かけの加速度 = 重力 − 向心加速度
    const ax = -v * v * Kv[0], ay = -G - v * v * Kv[1], az = -v * v * Kv[2];
    const fR = ax * Rv[0] + ay * Rv[1] + az * Rv[2];
    const fN = ax * Nv[0] + ay * Nv[1] + az * Nv[2];
    const c = Math.cos(this.theta), sn = Math.sin(this.theta);

    // 壁に押し付けられる加速度
    const press = Math.max(0, fR * sn - fN * c);
    this.lastPress = press;

    // ---- 乱れ（速いほど激しい） ----
    this.postureBlend = Math.min(1, this.postureBlend + dt * 2.5);
    const changing = 1 - this.postureBlend; // 姿勢変更中は不安定
    const amp = P.wobble * (0.35 + (v / 13) ** 2) * (1 + changing * 1.5);
    this.noise += (-this.noise * 2.2) * dt + this.rng.gauss() * Math.sqrt(dt) * 2.1;
    const noiseAcc = this.noise * amp;

    // ---- 体重移動 ----
    const steer = input * P.control * 9.0 / (1 + v / 45) * (0.5 + 0.5 * this.postureBlend);

    // 断面方向の角加速度
    const tangential = fR * c + fN * sn + steer + noiseAcc;
    const damp = P.damp * 1.6 / (1 + v / 60);
    const alpha = tangential / r - damp * this.omega;
    this.omega += alpha * dt;
    this.theta += this.omega * dt;

    // ---- 進行方向 ----
    const gT = -G * Tv[1];
    const dv = gT - P.mu * press - P.drag * v * v - 0.02 * Math.abs(this.omega) * v;
    this.v = Math.max(0.6, this.v + dv * dt);
    this.s += this.v * dt;
    this.maxV = Math.max(this.maxV, this.v);
    this.danger = Math.abs(this.theta) / tr.course.lip;

    if (Math.abs(this.theta) > tr.course.lip) {
      this.state = 'flyout';
      return 'flyout';
    }
    if (this.s >= tr.length) {
      this.s = tr.length;
      this.state = 'exit';
      return 'exit';
    }
    return null;
  }

  // 今いるワールド座標と、各種ベクトル
  riderFrame(lift = 0.35) {
    const tr = this.tr;
    const sm = sampleTrack(tr, this.s, this.smp);
    const r = tr.course.radius - lift;
    const c = Math.cos(this.theta), sn = Math.sin(this.theta);
    const u = [0, 0, 0], e = [0, 0, 0], pos = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      u[k] = sm.R[k] * sn - sm.N[k] * c;      // 中心 → 体
      e[k] = sm.R[k] * c + sm.N[k] * sn;      // 断面の接線（+θ 方向）
      pos[k] = sm.pos[k] + u[k] * r;
    }
    return { pos, u, e, T: sm.tan.slice(), R: sm.R.slice(), N: sm.N.slice() };
  }

  // 飛び出し / 出口での速度ベクトル
  launchVelocity() {
    const f = this.riderFrame();
    const r = this.tr.course.radius - 0.35;
    const vel = [0, 0, 0];
    for (let k = 0; k < 3; k++) vel[k] = f.T[k] * this.v + f.e[k] * this.omega * r;
    return { pos: f.pos, vel };
  }
}

// ============================================================
//  水上パート
// ============================================================
export class WaterSim {
  constructor(v0, posture, rng = makeRng()) {
    this.rng = rng;
    this.v = v0;
    this.v0 = v0;
    this.posture = posture;
    this.postureBlend = 1;
    this.km = 0;
    this.t = 0;
    this.phi = 0;       // 体の傾き
    this.phiDot = 0;
    this.noise = 0;
    this.state = 'ride'; // ride | sink | fall | arrive
    this.waveTimer = 2.2;
    this.wavePeriod = 2.4;
    this.waveHits = 0;
    this.lastWave = null; // {result, t}
    this.combo = 0;
  }

  setPosture(i) {
    if (i === this.posture) return;
    this.posture = i;
    this.postureBlend = 0;
  }

  // 次の波までの時間 (負なら通過済み)
  get waveIn() { return this.waveTimer; }

  // 波でジャンプ (Space)
  jump() {
    if (this.state !== 'ride') return null;
    const d = Math.abs(this.waveTimer);
    let res;
    // boost: 速度に対する割合
    if (d <= 0.10) res = { label: 'ビッグウェーブ!!', boost: 0.034, cls: 'perfect' };
    else if (d <= 0.22) res = { label: 'ナイス波乗り!', boost: 0.022, cls: 'great' };
    else if (d <= 0.38) res = { label: 'ジャンプ', boost: 0.010, cls: 'good' };
    else res = { label: 'ミス…', boost: -0.03, cls: 'bad' };
    if (this.waveConsumed) res = { label: 'ミス…', boost: -0.03, cls: 'bad' };
    if (res.boost > 0) {
      this.combo++;
      res.boost *= 1 + Math.min(this.combo, 10) * 0.03;
      this.waveConsumed = true;
      this.waveHits++;
      res.combo = this.combo;
    } else this.combo = 0;
    this.v = Math.max(0.2, this.v * (1 + res.boost) + (res.boost > 0 ? 0.25 : 0));
    this.lastWave = { ...res, t: this.t };
    return res;
  }

  step(dt, input) {
    if (this.state !== 'ride') return null;
    const P = POSTURES[this.posture];
    this.t += dt;
    this.postureBlend = Math.min(1, this.postureBlend + dt * 2.5);

    // 波のタイマー
    this.waveTimer -= dt;
    if (this.waveTimer < -0.4) {
      if (!this.waveConsumed) this.combo = 0;
      this.waveConsumed = false;
      this.waveTimer += this.wavePeriod * (0.8 + this.rng.rand() * 0.45);
    }

    // 減速
    const v = this.v;
    const dec = (0.62 + 0.009 * v) * P.waterDrag;
    this.v = Math.max(0, v - dec * dt);
    this.km += this.v * dt * KM_PER_M;

    // バランス（倒立振子っぽく不安定）
    const amp = P.waterWobble * (0.5 + (v / 22) ** 2) * (1 + (1 - this.postureBlend));
    this.noise += -this.noise * 2.0 * dt + this.rng.gauss() * Math.sqrt(dt) * 2.0;
    const acc = 2.2 * Math.sin(this.phi) + this.noise * amp * 0.55 + input * 5.0 * P.waterControl - 2.4 * this.phiDot;
    this.phiDot += acc * dt;
    this.phi += this.phiDot * dt;

    if (this.km >= USA_KM) { this.km = USA_KM; this.state = 'arrive'; return 'arrive'; }
    if (Math.abs(this.phi) > 1.05) { this.state = 'fall'; return 'fall'; }
    if (this.v < 0.35) { this.state = 'sink'; return 'sink'; }
    return null;
  }
}

// 着水時のスピード損失
export function splashSpeed(vel) {
  const h = Math.hypot(vel[0], vel[2]);
  const vy = Math.abs(Math.min(0, vel[1]));
  const angle = Math.atan2(vy, h);
  // 浅い角度ほどロスが少ない
  const keep = Math.max(0.72, 0.98 - angle * 0.35);
  return h * keep;
}

export function rankTitle(km, flyout) {
  if (flyout) return '場外ホームラン賞';
  if (km >= USA_KM) return '太平洋横断王 🇺🇸';
  if (km >= 6250) return 'アロハ・スライダー 🌺';
  if (km >= 4150) return 'ミッドウェーの風';
  if (km >= 3900) return '日付変更線ブレイカー';
  if (km >= 2000) return '黒潮サーファー';
  if (km >= 1000) return '小笠原クルーザー';
  if (km >= 300) return '湘南ローカル';
  return 'ちゃぷちゃぷビギナー';
}
