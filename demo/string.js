/*
 * 键盘手 · 弦
 *
 * 一条绷紧的弦。物理用一维波动方程：
 *     aᵢ = tension·(yᵢ₋₁ + yᵢ₊₁ - 2yᵢ) - restore·yᵢ - damping·vᵢ
 *
 * 四个参数决定"手感"：
 *   tension  张力 —— 决定波速：越大跑得越快
 *   restore  回正 —— 把弦拉回直线的力：越大越"绷紧"，越不会残留弯曲
 *   damping  阻尼 —— 能量的消耗：越大停得越快
 *   breath   呼吸 —— 静止时的微动态幅度
 *
 * 目标状态：拨完 1.2 秒内回到"直的、微微呼吸"的初始态。
 */

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const hintEl = document.getElementById('hint');
const panelEl = document.getElementById('panel');

const params = new URLSearchParams(location.search);
const SHOT = params.has('shot') ? parseFloat(params.get('shot')) : null;

/* ---------------- 可调参数 ---------------- */
const P = {
  tension:    1.05,   // 张力（波速）
  restore:    0.070,  // 回正（绷紧程度）
  damping:    0.052,  // 阻尼（衰减速度）
  pluck:      520,    // 单键注入强度
  ampGain:    2.4,    // 位移的视觉放大（物理不变，看起来更明显）
  kick:       26,     // 整弦下压幅度（px）
  flash:      1.00,   // 击中闪光强度
  flashLife:  0.22,   // 闪光时长（秒）
  breath:     0.10,   // 静止呼吸幅度
  breathRate: 0.55,   // 呼吸速度
  lit:        1.00,   // 整体亮度
  bloom:      1.00,   // 辉光强度
  afterglow:  0.65,   // 余晖时长（秒）
  rise:       0.14,   // 弦距底边（占屏高比例）
};

const SCHEMA = [
  ['tension',    '张力',       0.30, 2.00, 0.01],
  ['restore',    '回正（绷紧）', 0.001, 0.040, 0.001],
  ['damping',    '阻尼',       0.005, 0.120, 0.001],
  ['pluck',      '拨动强度',    40,   900,   1],
  ['ampGain',    '幅度放大',    1.0,  8.0,   0.1],
  ['kick',       '整弦下压',    0,    70,    1],
  ['flash',      '击中闪光',    0,    2.0,   0.01],
  ['flashLife',  '闪光时长',    0.06, 0.60,  0.01],
  ['breath',     '呼吸幅度',    0,    0.40,  0.01],
  ['breathRate', '呼吸速度',    0.05, 2.00,  0.01],
  ['lit',        '亮度',       0.20, 2.00,  0.01],
  ['bloom',      '辉光',       0.00, 2.00,  0.01],
  ['afterglow',  '余晖时长',    0.10, 2.00,  0.01],
  ['rise',       '弦高',       0.05, 0.35,  0.005],
];

/* ---------------- 调色板（Aurora） ---------------- */
const PALETTE = [
  [ 80, 140, 255],
  [160, 110, 255],
  [255, 110, 180],
  [255, 190, 140],
];

function paletteAt(u) {
  const x = Math.max(0, Math.min(1, u)) * (PALETTE.length - 1);
  const i = Math.min(PALETTE.length - 2, Math.floor(x));
  const f = x - i;
  const a = PALETTE[i], b = PALETTE[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/* ---------------- 弦 ---------------- */
const N = 220;
let W = 0, H = 0, DPR = 1;
let baseY = 0;
const y = new Float32Array(N);
const v = new Float32Array(N);
let energy = 0;
let t = 0;
let lastPluck = -99;
let afterglows = [];
let flashes = [];
let kickY = 0, kickV = 0;

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  baseY = H - Math.max(70, H * P.rise);
}

/* ---------------- 击键 ---------------- */
const KEY_X = {};
'asdfghjkl'.split('').forEach((k, i) => KEY_X[k] = 0.06 + i * 0.10);
'qwertyuiop'.split('').forEach((k, i) => KEY_X[k] = 0.08 + i * 0.095);
'zxcvbnm'.split('').forEach((k, i) => KEY_X[k] = 0.10 + i * 0.12);
KEY_X[' '] = 0.5;

function pluck(at, strength) {
  const i = Math.max(2, Math.min(N - 3, Math.round(at * (N - 1))));
  const s = strength * P.pluck;   // px/s
  const sigma = 2.6;
  for (let k = -7; k <= 7; k++) {
    const j = i + k;
    if (j <= 0 || j >= N - 1) continue;
    v[j] += s * Math.exp(-(k * k) / (2 * sigma * sigma));
  }

  lastPluck = t;
  energy = Math.min(1, energy + 0.16 * strength);
  afterglows.push({ x: at, born: t, strength: Math.min(1, strength) });
  flashes.push({ x: at, born: t, strength: Math.min(1, strength) });
  if (flashes.length > 16) flashes.shift();
  kickV -= P.kick * strength;
  if (afterglows.length > 24) afterglows.shift();
}

/* ---------------- 物理 ---------------- */
function step(dt) {
  t += dt;
  energy *= Math.pow(0.5, dt);

  const tension = P.tension;
  const restore = P.restore;
  const damping = P.damping;

  for (let i = 1; i < N - 1; i++) {
    const lap = y[i - 1] + y[i + 1] - 2 * y[i];
    v[i] += (lap * tension - y[i] * restore) * dt * 60;
    v[i] *= 1 - damping * dt * 60;
    y[i] += v[i] * dt;

    // 完全静止时归零，避免长时间累积出静态弯曲
    if (Math.abs(y[i]) < 0.02 && Math.abs(v[i]) < 0.06) { y[i] = 0; v[i] = 0; }
  }
  y[0] = 0; y[N - 1] = 0;
  v[0] = 0; v[N - 1] = 0;

  // 整弦被按下去再弹回：一个独立的弹簧，和行波无关
  kickV += (-kickY * 420 - kickV * 16) * dt;
  kickY += kickV * dt;
}

/* ---------------- 渲染 ---------------- */
const bloom = document.createElement('canvas');
const bctx = bloom.getContext('2d');

function breathAt(i) {
  return Math.sin(t * P.breathRate - i * 0.045) * P.breath * 18;
}

function path(c2, ampScale) {
  c2.beginPath();
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * W;
    const yy = baseY + kickY - (y[i] * ampScale + breathAt(i));
    if (i === 0) c2.moveTo(x, yy);
    else {
      const px = ((i - 1) / (N - 1)) * W;
      const py = baseY + kickY - (y[i - 1] * ampScale + breathAt(i - 1));
      c2.quadraticCurveTo(px, py, (x + px) / 2, (yy + py) / 2);
    }
  }
}

function makeGradient(g, alpha) {
  const grad = g.createLinearGradient(0, 0, W, 0);
  for (let k = 0; k <= 4; k++) {
    const [r, gg, b] = paletteAt(k / 4);
    grad.addColorStop(k / 4, `rgba(${r|0},${gg|0},${b|0},${alpha})`);
  }
  return grad;
}

function render() {
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#080a0f';
  ctx.fillRect(0, 0, W, H);

  afterglows = afterglows.filter(a => t - a.born < P.afterglow);
  flashes = flashes.filter(a => t - a.born < P.flashLife);

  const wash = ctx.createLinearGradient(0, baseY - 190, 0, H);
  wash.addColorStop(0, 'rgba(10,13,20,0)');
  wash.addColorStop(1, `rgba(18,26,44,${0.30 + 0.22 * energy})`);
  ctx.fillStyle = wash;
  ctx.fillRect(0, baseY - 190, W, H - baseY + 190);

  const lit = (0.30 + 0.70 * energy) * P.lit;

  // ⓪ 击中闪光：按下即亮，生命周期极短
  for (const a of flashes) {
    const age = t - a.born;
    const f = Math.pow(1 - age / P.flashLife, 2.4);
    const alpha = 0.9 * f * a.strength * P.flash;
    if (alpha < 0.004) continue;
    const x = a.x * W;
    const [r, g, b] = paletteAt(a.x);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, baseY + kickY);
    ctx.clip();
    ctx.translate(x, baseY + kickY);
    ctx.scale(1, 12);
    const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, 17);
    rg.addColorStop(0.00, `rgba(255,255,255,${alpha})`);
    rg.addColorStop(0.30, `rgba(${r|0},${g|0},${b|0},${alpha * 0.65})`);
    rg.addColorStop(1.00, `rgba(${r|0},${g|0},${b|0},0)`);
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ⓪' 击弦余晖：椭圆柔光，纵向拉长，无硬边
  ctx.globalCompositeOperation = 'lighter';
  for (const a of afterglows) {
    const age = t - a.born;
    const f = Math.pow(1 - Math.min(1, age / P.afterglow), 2.2);
    const alpha = 0.30 * f * a.strength * P.bloom;
    if (alpha < 0.004) continue;
    const x = a.x * W;
    const [r, g, b] = paletteAt(a.x);
    ctx.save();
    ctx.translate(x, baseY);
    ctx.scale(1, 6.0);
    const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, 50);
    rg.addColorStop(0.00, `rgba(255,255,255,${alpha})`);
    rg.addColorStop(0.25, `rgba(${r|0},${g|0},${b|0},${alpha * 0.55})`);
    rg.addColorStop(1.00, `rgba(${r|0},${g|0},${b|0},0)`);
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(0, 0, 50, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ① bloom
  if (P.bloom > 0.01) {
    const bw = Math.max(64, Math.round(W * 0.3));
    const bh = Math.max(64, Math.round(H * 0.3));
    if (bloom.width !== bw || bloom.height !== bh) { bloom.width = bw; bloom.height = bh; }
    bctx.setTransform(1, 0, 0, 1, 0, 0);
    bctx.clearRect(0, 0, bw, bh);
    bctx.setTransform(bw / W, 0, 0, bh / H, 0, 0);
    bctx.globalCompositeOperation = 'source-over';
    bctx.lineCap = 'round';
    bctx.filter = 'blur(18px)';
    bctx.lineWidth = 13;
    bctx.strokeStyle = makeGradient(bctx, 0.40 * lit * P.bloom);
    path(bctx, P.ampGain); bctx.stroke();
    bctx.filter = 'blur(7px)';
    bctx.lineWidth = 5;
    bctx.strokeStyle = makeGradient(bctx, 0.70 * lit * P.bloom);
    path(bctx, P.ampGain); bctx.stroke();
    bctx.filter = 'none';

    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(bloom, 0, 0, W, H);
  }

  // ② 主笔画
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.filter = 'blur(1.4px)';
  ctx.lineWidth = 3.2;
  ctx.strokeStyle = makeGradient(ctx, 0.45 * lit);
  path(ctx, P.ampGain); ctx.stroke();
  ctx.filter = 'none';

  // ③ 芯
  ctx.lineWidth = 1.05;
  ctx.strokeStyle = makeGradient(ctx, 0.55 + 0.30 * lit);
  path(ctx, P.ampGain); ctx.stroke();

  // ④ 波峰高光
  for (let i = 2; i < N - 2; i++) {
    const h = Math.abs(y[i]);
    if (h < 9) continue;
    if (!(h > Math.abs(y[i - 1]) && h >= Math.abs(y[i + 1]))) continue;
    const x = (i / (N - 1)) * W;
    const yy = baseY + kickY - (y[i] * P.ampGain + breathAt(i));
    const [r, g, b] = paletteAt(i / (N - 1));
    const a = Math.min(0.45, h / 160) * P.bloom;
    const rad = 8 + h * 0.22;
    const rg = ctx.createRadialGradient(x, yy, 0, x, yy, rad);
    rg.addColorStop(0, `rgba(255,255,255,${a})`);
    rg.addColorStop(0.4, `rgba(${r|0},${g|0},${b|0},${a * 0.5})`);
    rg.addColorStop(1, `rgba(${r|0},${g|0},${b|0},0)`);
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(x, yy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'source-over';
}

/* ---------------- 面板 ---------------- */
const inputs = {};

function buildPanel() {
  if (!panelEl) return;
  panelEl.innerHTML = '';
  for (const [key, label, min, max, stepv] of SCHEMA) {
    const row = document.createElement('div');
    row.className = 'row';

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = label;

    const input = document.createElement('input');
    input.type = 'range';
    input.min = min; input.max = max; input.step = stepv;
    input.value = P[key];

    const val = document.createElement('span');
    val.className = 'val';
    val.textContent = Number(P[key]).toFixed(stepv < 0.01 ? 3 : 2);

    input.addEventListener('input', () => {
      P[key] = parseFloat(input.value);
      val.textContent = Number(P[key]).toFixed(stepv < 0.01 ? 3 : 2);
      if (key === 'rise') resize();
    });

    row.append(name, input, val);
    panelEl.append(row);
    inputs[key] = { input, val };
  }
  const reset = document.createElement('button');
  reset.textContent = '恢复默认';
  reset.onclick = () => { Object.assign(P, DEFAULTS); buildPanel(); resize(); };
  panelEl.append(reset);
}

const DEFAULTS = { ...P };

/* ---------------- 循环 ---------------- */
let last = performance.now();
let acc = 0;
const FIXED = 1 / 120;

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  acc += dt;
  while (acc >= FIXED) { step(FIXED); acc -= FIXED; }
  render();

  const idle = t - lastPluck;
  const state = idle < 0.9 ? '拨动' : idle < 2.0 ? '回正' : '呼吸';
  const maxAmp = Math.max(...Array.from(y, Math.abs));
  statusEl.textContent = `${state}   e=${energy.toFixed(2)}   振幅=${maxAmp.toFixed(1)}px`;
  requestAnimationFrame(frame);
}

/* ---------------- 输入 ---------------- */
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const x = KEY_X[e.key.toLowerCase()];
  const at = x !== undefined ? x : 0.5 + (Math.random() - 0.5) * 0.55;
  pluck(at, 0.72 + Math.random() * 0.28);
  hintEl.style.opacity = '0';
  if (e.key === ' ') e.preventDefault();
});

/* ---------------- 截图模式 ---------------- */
if (SHOT !== null) {
  resize();
  const script = params.has('single') ? [[0.05, 0.5, 1.0]] : [
    [0.15, 0.35, 0.9], [0.32, 0.42, 0.8], [0.40, 0.48, 1.0],
    [0.62, 0.30, 0.7], [0.70, 0.38, 0.9], [0.78, 0.44, 1.0],
    [0.86, 0.50, 0.85], [1.10, 0.26, 0.6], [1.22, 0.62, 0.95],
  ];
  let si = 0;
  for (let time = 0; time <= SHOT + 1e-9; time += FIXED) {
    while (si < script.length && script[si][0] <= time) { pluck(script[si][1], script[si][2]); si++; }
    step(FIXED);
  }
  render();
  document.getElementById('dump').textContent = canvas.toDataURL('image/png');
} else {
  resize();
  buildPanel();
  window.addEventListener('resize', resize);
  requestAnimationFrame((n) => { last = n; frame(n); });
}
