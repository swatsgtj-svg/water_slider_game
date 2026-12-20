// ランキング：Supabase が設定されていればオンライン、なければこの端末だけ
import { LEADERBOARD } from './config.js';

const URL_ = (LEADERBOARD.supabaseUrl || '').replace(/\/+$/, '');
const KEY = LEADERBOARD.supabaseAnonKey || '';
export const isOnline = !!(URL_ && KEY);

const LOCAL_KEY = 'pacificSlider.ranking.';
const NAME_KEY = 'pacificSlider.playerName';
const TOP_N = 10;

export function getPlayerName() {
  try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; }
}
export function setPlayerName(n) {
  try { localStorage.setItem(NAME_KEY, n); } catch { /* 保存できなくても続行 */ }
}

// 名前の整形（前後の空白・制御文字を取り、12文字まで）
export function cleanName(raw) {
  return [...String(raw || '').replace(/[\u0000-\u001f\u007f]/g, '').trim()].slice(0, 12).join('');
}

function headers(extra = {}) {
  return { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...extra };
}

async function fetchWithTimeout(url, opts = {}, ms = 8000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}

// ---- ローカル保存（未設定時・オフライン時） ----
function localList(course) {
  try { return JSON.parse(localStorage.getItem(LOCAL_KEY + course) || '[]'); } catch { return []; }
}
function localSave(course, list) {
  try { localStorage.setItem(LOCAL_KEY + course, JSON.stringify(list)); } catch { /* noop */ }
}
const byScore = (a, b) => b.km - a.km || String(a.created_at).localeCompare(String(b.created_at));

// 上位を取得 → { rows: [{name, km, created_at}], online: bool, error?: string }
export async function fetchTop(course, limit = TOP_N) {
  if (isOnline) {
    try {
      const q = `${URL_}/rest/v1/scores?select=name,km,created_at&course=eq.${encodeURIComponent(course)}&order=km.desc,created_at.asc&limit=${limit}`;
      const res = await fetchWithTimeout(q, { headers: headers() });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { rows: await res.json(), online: true };
    } catch (e) {
      return { rows: localList(course).sort(byScore).slice(0, limit), online: false, error: String(e.message || e) };
    }
  }
  return { rows: localList(course).sort(byScore).slice(0, limit), online: false };
}

// 記録を登録 → { rank, total, online, error? }
export async function submitScore({ name, course, km, waves = 0, startJudge = '' }) {
  name = cleanName(name);
  km = Math.round(km);
  if (!name || !(km > 0)) return { error: '名前と記録が必要です' };
  const created_at = new Date().toISOString();
  if (isOnline) {
    try {
      const res = await fetchWithTimeout(`${URL_}/rest/v1/scores`, {
        method: 'POST',
        headers: headers({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ name, course, km, waves, start_judge: String(startJudge).slice(0, 16) }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // 自分より上の人数 + 1 = 順位
      const above = await countWhere(`course=eq.${encodeURIComponent(course)}&km=gt.${km}`);
      const total = await countWhere(`course=eq.${encodeURIComponent(course)}`);
      return { rank: above + 1, total, online: true };
    } catch (e) {
      // 送れなかったときは端末に残しておく
      const r = submitLocal(name, course, km, created_at);
      return { ...r, online: false, error: String(e.message || e) };
    }
  }
  return { ...submitLocal(name, course, km, created_at), online: false };
}

function submitLocal(name, course, km, created_at) {
  const list = localList(course);
  list.push({ name, km, created_at });
  list.sort(byScore);
  localSave(course, list.slice(0, 50));
  const rank = list.findIndex((r) => r.created_at === created_at && r.name === name) + 1;
  return { rank, total: list.length };
}

async function countWhere(filter) {
  const res = await fetchWithTimeout(`${URL_}/rest/v1/scores?select=id&${filter}&limit=1`, {
    headers: headers({ Prefer: 'count=exact' }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const cr = res.headers.get('content-range') || '';
  const n = parseInt(cr.split('/')[1], 10);
  return Number.isFinite(n) ? n : 0;
}
