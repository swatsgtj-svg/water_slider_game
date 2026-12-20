// 太平洋のミニマップ（ざっくり正距円筒図法）
import { ROUTE } from './physics.js';

const LON0 = 118, LON1 = 250, LAT0 = 12, LAT1 = 52;

// かなり簡略化した海岸線 (経度は東経で 0-360)
const ASIA = [[118, 52], [140, 52], [141, 46], [135, 43], [131, 43], [129, 41], [129.5, 37], [126.5, 34.5], [126, 37], [124.5, 38], [121, 40], [122, 37], [119.5, 35], [122, 31], [121.5, 28], [119.5, 25.5], [118, 24], [118, 52]];
const KOREA_JAPAN = [
  [[141.5, 45.4], [145.5, 43.4], [143.5, 42], [141, 41.6], [140, 42.5], [141.5, 45.4]], // 北海道
  [[141.5, 41.2], [142, 39], [140.8, 35.8], [139.8, 35], [138.5, 34.6], [136.8, 34.3], [135, 33.5], [133, 34.2], [131, 34], [131, 34.6], [133, 35.6], [136, 36], [137.5, 37], [139.5, 38.2], [140, 40], [141.5, 41.2]], // 本州
  [[131, 33.9], [132, 32.8], [131.2, 31.2], [130.2, 31.3], [129.7, 33.2], [131, 33.9]], // 九州
  [[132.6, 34], [134.6, 34.2], [134.2, 33.2], [133, 32.8], [132.6, 34]], // 四国
];
const NAMERICA = [[250, 52], [232, 52], [235.5, 49], [236, 46], [235.8, 42], [236.3, 40], [237.6, 38], [239.2, 36], [239.4, 34.5], [241.8, 34], [242.8, 32.5], [243.5, 31], [244.2, 29.5], [245.5, 28], [247.3, 26], [249, 24], [250, 23], [250, 52]];
const BAJA = [[245.5, 31.5], [244.5, 28], [246, 25.5], [250, 23], [250, 31.5]];
const HAWAII = [[199.8, 22.1], [201.8, 21.5], [203, 21.1], [204.5, 20.8], [204.5, 19.6]];
const ALEUTIANS = [[172, 52.5], [178, 51.6], [183, 51.8], [188, 52.4], [193, 53]];

function proj(lon, lat, w, h) {
  return [(lon - LON0) / (LON1 - LON0) * w, (LAT1 - lat) / (LAT1 - LAT0) * h];
}

// km からルート上の経度・緯度を求める
export function routeLonLat(km) {
  for (let i = 0; i < ROUTE.length - 1; i++) {
    const a = ROUTE[i], b = ROUTE[i + 1];
    if (km <= b.km) {
      const t = Math.max(0, (km - a.km) / (b.km - a.km));
      return [a.lon + (b.lon - a.lon) * t, a.lat + (b.lat - a.lat) * t];
    }
  }
  const l = ROUTE[ROUTE.length - 1];
  return [l.lon, l.lat];
}

export function drawMap(canvas, km, opts = {}) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  // 海
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#0d4f8b'); g.addColorStop(1, '#1679b8');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

  // 経線・緯線
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
  for (let lon = 120; lon <= 250; lon += 10) { const [x] = proj(lon, 0, w, h); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
  for (let lat = 20; lat <= 50; lat += 10) { const [, y] = proj(0, lat, w, h); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  // 日付変更線
  {
    const [x] = proj(180, 0, w, h);
    ctx.setLineDash([4, 4]); ctx.strokeStyle = 'rgba(255,230,80,0.55)';
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); ctx.setLineDash([]);
  }

  const poly = (pts, fill) => {
    ctx.beginPath();
    pts.forEach(([lo, la], i) => { const [x, y] = proj(lo, la, w, h); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  };
  poly(ASIA, '#6fae5a');
  KOREA_JAPAN.forEach((p) => poly(p, '#8fd16f'));
  poly(NAMERICA, '#c9b27a');
  poly(BAJA, '#c9b27a');
  ctx.fillStyle = '#8fd16f';
  for (const [lo, la] of HAWAII) { const [x, y] = proj(lo, la, w, h); ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, w / 260), 0, Math.PI * 2); ctx.fill(); }
  for (const [lo, la] of ALEUTIANS) { const [x, y] = proj(lo, la, w, h); ctx.beginPath(); ctx.arc(x, y, 1.2, 0, Math.PI * 2); ctx.fill(); }

  // ルート（点線）
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.setLineDash([3, 4]); ctx.lineWidth = Math.max(1, w / 300);
  ctx.beginPath();
  ROUTE.forEach((r, i) => { const [x, y] = proj(r.lon, r.lat, w, h); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
  ctx.stroke(); ctx.setLineDash([]);

  // 進んだ分
  ctx.strokeStyle = '#ffdd33'; ctx.lineWidth = Math.max(2, w / 140);
  ctx.beginPath();
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const [lo, la] = routeLonLat(km * i / steps);
    const [x, y] = proj(lo, la, w, h);
    i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  }
  ctx.stroke();

  // 目印
  ctx.font = `bold ${Math.max(9, Math.round(w / 34))}px sans-serif`;
  for (const r of ROUTE) {
    if (opts.labels === false) break;
    if (r.km === 0 || r.name === '日付変更線' || r.name.startsWith('伊豆')) continue;
    const [x, y] = proj(r.lon, r.lat, w, h);
    ctx.fillStyle = km >= r.km ? '#ffdd33' : 'rgba(255,255,255,0.8)';
    ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
    const label = r.name.replace('アメリカ・', '').replace('・オアフ島', '');
    ctx.fillText(label, Math.min(x + 5, w - ctx.measureText(label).width - 2), y - 5);
  }
  // スタート
  {
    const [x, y] = proj(ROUTE[0].lon, ROUTE[0].lat, w, h);
    ctx.fillStyle = '#ff4d4d'; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
  }

  // 現在地
  const [lo, la] = routeLonLat(km);
  const [px, py] = proj(lo, la, w, h);
  const pulse = 1 + 0.3 * Math.sin(performance.now() / 150);
  ctx.fillStyle = '#ff3b3b'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(px, py, Math.max(4, w / 70) * pulse, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}
