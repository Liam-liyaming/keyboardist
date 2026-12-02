/*
 * 键盘手 · 弦
 *
 * 一条一直在呼吸的弦，被击键拨动。
 *   * 物理：一维波动方程（相邻点耦合 + 回正力 + 阻尼），两端固定
 *   * 静止态：极低频正弦漂移，亮度压到几乎看不见
 *   * 击键：在对应横坐标注入横向速度，波向两侧传播、在边缘反射
 *   * 能量池：连续击键抬高整体张力与亮度，停手后缓慢泄压
 */

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const hintEl = document.getElementById('hint');

const params = new URLSearchParams(location.search);
const SHOT = params.has('shot') ? parseFloat(params.get('shot')) : null;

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
  return [
    a[0] + (b[0] - a[0]) * f,
    a[1] + (b[1] - a[1]) * f,
    a[2] + (b[2] - a[2]) * f,
  ];
}

/* ---------------- 弦 ---------------- */
const N = 220;              // 采样点
let W = 0, H = 0, DPR = 1;
let baseY = 0;              // 静止高度
let y = new Float32Array(N);    // 位移（向上为正）
let v = new Float32Array(N);    // 速度
let energy = 0;
let afterglows = [];                 // 能量池 0..1
let lastPluck = -99;
let t = 0;

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  baseY = H - Math.max(84, H * 0.14);
}

/* ---------------- 击键 ---------------- */
// macOS 键位横坐标（简化：a–z / 数字 / 空格）
const KEY_X = {};
'asdfghjkl'.split('').forEach((k, i) => KEY_X[k] = 0.06 + i * 0.10);
'qwertyuiop'.split('').forEach((k, i) => KEY_X[k] = 0.08 + i * 0.095);
'zxcvbnm'.split('').forEach((k, i) => KEY_X[k] = 0.10 + i * 0.12);
KEY_X[' '] = 0.5;

function pluck(at, strength) {
  const i = Math.max(2, Math.min(N - 3, Math.round(at * (N - 1))));
  const s = strength * 1.0;
  v[i] += s * 110;
  v[i - 1] += s * 48;
  v[i + 1] += s * 48;
  v[i - 2] += s * 6;
  v[i + 2] += s * 6;
  lastPluck = t;
  afterglows.push({ x: at, born: t, strength: Math.min(1, strength) });
  if (afterglows.length > 24) afterglows.shift();
  energy = Math.min(1, energy + 0.16 * strength);
}

/* ---------------- 物理步进 ---------------- */
function step(dt) {
  t += dt;

  const idle = t - lastPluck;
  energy *= Math.pow(0.55, dt);          // 能量自然衰减
  if (idle < 0.6) energy = Math.max(energy, 0.35);

  // 静止时的呼吸：极低幅度的行波，让弦"活着"
  const breath = idle > 2.5 ? 1 : Math.max(0, 1 - (2.5 - idle) / 2.5);
  const ambient = (0.06 + 0.10 * energy) * (idle > 30 ? 0.35 : 1);

  const tension = 0.86;
  const restore = 0.0022;
  const damping = 0.006;

  for (let i = 1; i < N - 1; i++) {
    const lap = y[i - 1] + y[i + 1] - 2 * y[i];
    v[i] += (lap * tension - y[i] * restore) * dt * 60;
    v[i] *= 1 - damping * dt * 60;
    // 呼吸：沿 x 缓慢推进的低频波
    v[i] += Math.sin(t * 0.55 - i * 0.045) * ambient * dt * 60 * 0.35 * breath;
    y[i] += v[i] * dt;
  }
  y[0] = 0; y[N - 1] = 0;
  v[0] = 0; v[N - 1] = 0;
}

/* ---------------- 渲染 ---------------- */
const bloom = document.createElement('canvas');
const bctx = bloom.getContext('2d');

function path(ctx2, ampScale) {
  ctx2.beginPath();
  for (let i = 0; i < N; i++) {
    const x = (i / (N - 1)) * W;
    const yy = baseY - y[i] * ampScale;
    if (i === 0) ctx2.moveTo(x, yy);
    else {
      const px = ((i - 1) / (N - 1)) * W;
      const py = baseY - y[i - 1] * ampScale;
      ctx2.quadraticCurveTo(px, py, (x + px) / 2, (yy + py) / 2);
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

  afterglows = afterglows.filter(a => t - a.born < 0.9);

  // 背景：极淡的底部环境光
  const wash = ctx.createLinearGradient(0, baseY - 200, 0, H);
  wash.addColorStop(0, 'rgba(12,16,26,0)');
  wash.addColorStop(1, `rgba(20,28,46,${0.35 + 0.25 * energy})`);
  ctx.fillStyle = wash;
  ctx.fillRect(0, baseY - 200, W, H - baseY + 200);

  const amp = 1;
  const lit = 0.25 + 0.75 * energy;

  // ⓪ 击弦点余晖：一道向上的柔光柱，快速衰减
  ctx.globalCompositeOperation = 'lighter';
  for (const a of afterglows) {
    const age = t - a.born;
    const f = Math.pow(1 - Math.min(1, age / 0.9), 2.2);
    const alpha = 0.34 * f * a.strength;
    if (alpha < 0.004) continue;

    const x = a.x * W;
    const [r, g, b] = paletteAt(a.x);

    // 椭圆形的柔光柱：横向窄、纵向长，没有硬边
    ctx.save();
    ctx.translate(x, baseY);
    ctx.scale(1, 5.2);
    const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, 46);
    rg.addColorStop(0.00, `rgba(255,255,255,${alpha})`);
    rg.addColorStop(0.28, `rgba(${r|0},${g|0},${b|0},${alpha * 0.6})`);
    rg.addColorStop(1.00, `rgba(${r|0},${g|0},${b|0},0)`);
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(0, 0, 46, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ① bloom：低分辨率 + 模糊，负责"光的体积"
  const bw = Math.max(64, Math.round(W * 0.3));
  const bh = Math.max(64, Math.round(H * 0.3));
  if (bloom.width !== bw || bloom.height !== bh) {
    bloom.width = bw; bloom.height = bh;
  }
  bctx.setTransform(1, 0, 0, 1, 0, 0);
  bctx.clearRect(0, 0, bw, bh);
  bctx.setTransform(bw / W, 0, 0, bh / H, 0, 0);
  bctx.globalCompositeOperation = 'source-over';
  bctx.lineCap = 'round';
  bctx.filter = 'blur(18px)';
  bctx.lineWidth = 14;
  bctx.strokeStyle = makeGradient(bctx, 0.42 * lit);
  path(bctx, amp);
  bctx.stroke();
  bctx.filter = 'blur(7px)';
  bctx.lineWidth = 6;
  bctx.strokeStyle = makeGradient(bctx, 0.75 * lit);
  path(bctx, amp);
  bctx.stroke();
  bctx.filter = 'none';

  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(bloom, 0, 0, W, H);

  // ② 主笔画：柔和的彩色光带
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.filter = 'blur(1.5px)';
  ctx.lineWidth = 3.4;
  ctx.strokeStyle = makeGradient(ctx, 0.5 * lit);
  path(ctx, amp);
  ctx.stroke();
  ctx.filter = 'none';

  // ③ 芯：极细的白热，只有波峰处最亮
  ctx.lineWidth = 1.05;
  ctx.strokeStyle = makeGradient(ctx, 0.55 + 0.35 * lit);
  path(ctx, amp);
  ctx.stroke();

  // ④ 波峰高光：每个明显的峰点补一个小亮点
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 2; i < N - 2; i++) {
    const h = Math.abs(y[i]);
    if (h < 6) continue;
    if (!(h > Math.abs(y[i - 1]) && h >= Math.abs(y[i + 1]))) continue;
    const x = (i / (N - 1)) * W;
    const yy = baseY - y[i];
    const [r, g, b] = paletteAt(i / (N - 1));
    const a = Math.min(0.5, h / 140);
    const rg = ctx.createRadialGradient(x, yy, 0, x, yy, 10 + h * 0.25);
    rg.addColorStop(0, `rgba(255,255,255,${a * 0.9})`);
    rg.addColorStop(0.35, `rgba(${r|0},${g|0},${b|0},${a * 0.55})`);
    rg.addColorStop(1, `rgba(${r|0},${g|0},${b|0},0)`);
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(x, yy, 10 + h * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.globalCompositeOperation = 'source-over';
}

/* ---------------- 主循环 ---------------- */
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
  const state = idle < 0.8 ? '活跃' : idle < 3 ? '平息' : idle > 30 ? '静止' : '呼吸';
  statusEl.textContent = `${state}   e=${energy.toFixed(2)}`;

  requestAnimationFrame(frame);
}

/* ---------------- 输入 ---------------- */
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const x = KEY_X[e.key.toLowerCase()];
  const at = x !== undefined ? x : 0.5 + (Math.random() - 0.5) * 0.6;
  pluck(at, 0.7 + Math.random() * 0.3);
  hintEl.style.opacity = '0';
  if (e.key === ' ') e.preventDefault();
});

/* ---------------- 截图模式（给自动化用） ---------------- */
if (SHOT !== null) {
  resize();
  const script = [
    [0.15, 0.35, 0.9], [0.32, 0.42, 0.8], [0.40, 0.48, 1.0],
    [0.62, 0.30, 0.7], [0.70, 0.38, 0.9], [0.78, 0.44, 1.0],
    [0.86, 0.50, 0.85], [1.10, 0.26, 0.6], [1.22, 0.62, 0.95],
  ];
  let si = 0;
  const total = 2.4;
  for (let time = 0; time <= SHOT + 1e-9; time += FIXED) {
    while (si < script.length && script[si][0] <= time) {
      pluck(script[si][1], script[si][2]);
      si++;
    }
    step(FIXED);
  }
  render();
  document.getElementById('dump').textContent = canvas.toDataURL('image/png');
  document.title = 'shot';
} else {
  resize();
  window.addEventListener('resize', resize);
  requestAnimationFrame((n) => { last = n; frame(n); });
}
