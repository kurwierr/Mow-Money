'use strict';
// co-op: a guest opens an invite link and never touches their own save
const params = new URLSearchParams(location.search), GUEST = params.has('join');
let store = {getItem(k) { return this[k] ?? null; }, setItem(k, v) { this[k] = v; }, removeItem(k) { delete this[k]; }};
if (!GUEST) try { store = window.localStorage; } catch (e) { console.warn('Storage blocked', e); }
const net = {conn:null, target:null, other:null, out:[], tick() {}, mowFriend() {}, buy() {}}; // filled in by coop.js

// difficulty: each one has its own field size, prices and save
let mode = null;
try { mode = GUEST ? params.get('mode') : store.getItem('mowmoney-mode'); } catch (e) { console.warn('Storage blocked', e); }
const EASY = mode === 'easy';

// upgrade levels 0..8 of the one mower
const LEVEL = {width:[24,40,64,104,168,264,420,600,800], speed:[90,115,140,165,190,220,260,280,300], blades:[1,1.2,1.5,2,2.5,3,4,5,6]};
const cost = list => list.map(v => +(v * (EASY ? 0.203 : 1.22)).toPrecision(2));
const TIER = [200,1800,1e4,5.5e4,2.3e5,8.5e5,3e6,7.5e6];
const PRICE = {width:cost(TIER.map(v => v*.45)), speed:cost(TIER.map(v => v*.25)), blades:cost(TIER.map(v => v*.3)),
  bots:cost([1500,8000,4e4,1.8e5,6e5,2e6,5e6,1.2e7])};
const mower = () => ({w:LEVEL.width[state.width], speed:LEVEL.speed[state.speed], y:LEVEL.blades[state.blades]});
const CELL = 8, N = 64, SIZE = CELL * N, BASE = .1, PREFIX = EASY ? 'mowmoney.easy.' : 'mowmoney.';
const HALF = EASY ? 20 : 85, TOTAL = (2*HALF)**2 * N*N, EDGE = HALF*SIZE; // field: 1.3 km (easy) or 5.4 km (hard) across
const $ = id => document.getElementById(id);
const canvas = $('game');
let ctx = canvas.getContext('2d', {alpha:false});
const fmt = n => Math.floor(n).toLocaleString('en-US');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- saving ---------- */
const state = {money:0, cells:0, x:0, y:0, a:-Math.PI/2, time:0, won:0, width:0, speed:0, blades:0, bots:0,
  earned:0, spent:0, dist:0, botCells:0, best:0, muted:0, ach:[]};
try {
  const s = JSON.parse(store.getItem(PREFIX + 'state'));
  if (s) {
    for (const k in state) if (Array.isArray(state[k]) ? Array.isArray(s[k]) : Number.isFinite(s[k])) state[k] = s[k];
    if (s.cur !== undefined && s.width === undefined) state.width = state.speed = state.blades = clamp(s.cur, 0, 8); // old save
  }
} catch (e) { console.warn('Could not load save', e); }
const chunks = new Map();
let resetting = false, warned = false, frame = 0;

function storeChunk(key, c) {
  let data = '1';
  if (c.count < N * N) { // run-length encoding
    let v = 0, n = 0;
    data = '~';
    for (const bit of c.bits) {
      if (bit !== v) { data += String.fromCharCode(n + 32); v = bit; n = 0; }
      n++;
    }
    data += String.fromCharCode(n + 32);
  }
  store.setItem(PREFIX + 'c.' + key, data);
  c.dirty = false;
}
function save() {
  if (resetting) return;
  try {
    store.setItem(PREFIX + 'state', JSON.stringify(state));
    for (const [key, c] of chunks) if (c.dirty) storeChunk(key, c);
  } catch (e) {
    if (!warned) toast('Cannot save: browser storage is full or blocked.');
    warned = true;
  }
}

/* ---------- procedural field ---------- */
function decode(d) {
  const bits = new Uint8Array(N * N);
  if (d === '1') bits.fill(1);
  else if (d) for (let k = 1, p = 0; k < d.length; k++) {
    const n = d.charCodeAt(k) - 32;
    if (k % 2 === 0) bits.fill(1, p, p + n);
    p += n;
  }
  return bits;
}
function hash(x, y) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  let u = x - i, v = y - j;
  u *= u * (3 - 2 * u); v *= v * (3 - 2 * v);
  const a = hash(i, j), b = hash(i+1, j), c = hash(i, j+1), d = hash(i+1, j+1);
  return a + (b-a)*u + (c-a)*v + (a-b-c+d)*u*v;
}
// ready-made colour strings: no string building while painting
const palette = (n, f) => Array.from({length:n}, (_, i) => f(i));
const hsl = (h, s, l) => `hsl(${h} ${s}% ${l}%)`;
const GRASS = palette(128, i => hsl(84 + (i >> 4)*4.3, 27, 33 + i % 16));
const BLADE = palette(128, i => hsl(84 + (i >> 4)*4.3, 30, 42 + i % 16));
const SOIL = palette(11, i => hsl(30, 24, 39 + i));
function paintCell(c, i) {
  const lx = i % N, ly = i / N | 0, gx = c.cx*N + lx, gy = c.cy*N + ly;
  const x = lx * CELL, y = ly * CELL, r = hash(gx, gy), g = c.g;
  if (c.bits[i]) {
    g.fillStyle = SOIL[noise(gx/11, gy/11)*7 + r*3 | 0];
    g.fillRect(x, y, CELL, CELL);
    if (r > .92) { g.fillStyle = '#a28a69'; g.fillRect(x+2, y+3, 2, 2); }
    if (r < .06) { g.fillStyle = '#7d8a4d'; g.fillRect(x+4, y+2, 1, 3); }
  } else {
    const k = (noise(gx/47, gy/47)*8 | 0)*16 + (noise(gx/17, gy/17)*11 + r*4 | 0);
    g.fillStyle = GRASS[k];
    g.fillRect(x, y, CELL, CELL);
    if (r > .45) { g.fillStyle = BLADE[k]; g.fillRect(x + (r*31 | 0)%6, y+1, 1, 5); }
    if (r > .996) { g.fillStyle = '#d8d4b4'; g.fillRect(x+3, y+3, 3, 3); }
  }
}
const spare = []; // canvases of unloaded sectors, reused to avoid stutter from memory cleanup
function getChunk(cx, cy) {
  const key = cx + ',' + cy;
  let c = chunks.get(key);
  if (!c) {
    let bits = new Uint8Array(N * N), count = 0;
    try { bits = decode(store.getItem(PREFIX + 'c.' + key)); }
    catch (e) { console.warn('Damaged sector', key, e); }
    for (let i = 0; i < N * N; i++) count += bits[i];
    c = {cx, cy, bits, count, canvas:null, g:null, id:(cy+HALF)*2*HALF + cx+HALF, dirty:false, used:frame};
    chunks.set(key, c);
  }
  c.used = frame;
  return c;
}
function paint(c) {
  if (c.canvas) return c.canvas;
  let cv = spare.pop();
  if (!cv) { cv = document.createElement('canvas'); cv.width = cv.height = SIZE; }
  c.canvas = cv; c.g = cv.getContext('2d', {alpha:false});
  for (let i = 0; i < N * N; i++) paintCell(c, i);
  return cv;
}
function evict(limit) {
  if (chunks.size <= limit) return;
  const old = [...chunks].sort((a, b) => a[1].used - b[1].used);
  for (const [key, c] of old.slice(0, chunks.size - limit)) {
    try { if (c.dirty) storeChunk(key, c); chunks.delete(key); hit = null; if (c.canvas && spare.length < 8) spare.push(c.canvas); }
    catch (e) { save(); }
  }
}

/* ---------- mowing ---------- */
const bits = [], floats = [];
let gained = 0, hit = null; // hit: last sector touched, skips a lookup per sample
function reward(c, i) {
  c.bits[i] = 1; c.count++;
  if (c.canvas) paintCell(c, i);
  counts[c.id] = c.count;
  if (net.conn) net.out.push(c.id*N*N + i);
  const value = BASE * mower().y * cheat.income;
  state.earned += value;
  if (botTurn) state.botCells++;
  state.money += value; state.cells++; gained += value;
}
function cut(wx, wy) {
  if (wx < -EDGE || wy < -EDGE || wx >= EDGE || wy >= EDGE) return;
  const ix = Math.floor(wx / CELL), iy = Math.floor(wy / CELL);
  const cx = Math.floor(ix / N), cy = Math.floor(iy / N);
  if (!hit || hit.cx !== cx || hit.cy !== cy) hit = getChunk(cx, cy);
  const c = hit, i = (iy - cy*N)*N + ix - cx*N;
  if (c.bits[i]) return;
  reward(c, i);
  // a sector that is 95% done finishes itself, so there is no hunting for single blades
  if (c.count >= N*N*.95) for (let k = 0; k < N*N; k++) if (!c.bits[k]) reward(c, k);
  c.dirty = c.changed = true;
  if (bits.length < 160 && Math.random() < .25)
    bits.push({x:wx, y:wy, vx:Math.random()*60-30, vy:Math.random()*60-30, life:.5});
}
const size = () => ({bw:24 + state.width*6, len:32 + state.width*7});
const ahead = () => size().len/2 + 8;
function mow(x0, y0, a0, x1, y1, a1) {
  const m = mower(), d = ahead();
  const da = Math.atan2(Math.sin(a1-a0), Math.cos(a1-a0));
  const steps = Math.max(1, Math.ceil((Math.hypot(x1-x0, y1-y0) + Math.abs(da)*(m.w/2 + d)) / 4));
  const across = Math.ceil((m.w - 4) / 5);
  for (let s = 1; s <= steps; s++) {
    const t = s / steps, a = a0 + da*t, co = Math.cos(a), si = Math.sin(a);
    const px = x0 + (x1-x0)*t + co*d, py = y0 + (y1-y0)*t + si*d;
    for (let k = 0; k <= across; k++) {
      const o = -m.w/2 + 2 + k*(m.w - 4)/across;
      cut(px - si*o, py + co*o);
    }
  }
}

/* ---------- sound (synthesised, no files) ---------- */
let ac, engine, engineGain, cutGain;
function audio() {
  if (ac) { ac.resume(); return; }
  const A = window.AudioContext || window.webkitAudioContext;
  if (!A) return;
  ac = new A();
  const chain = (src, type, freq) => {
    const f = ac.createBiquadFilter(), g = ac.createGain();
    f.type = type; f.frequency.value = freq; g.gain.value = 0;
    src.connect(f).connect(g).connect(ac.destination); src.start();
    return g;
  };
  engine = ac.createOscillator(); engine.type = 'sawtooth';
  engineGain = chain(engine, 'lowpass', 240);
  const noise = ac.createBufferSource(), buf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
  buf.getChannelData(0).forEach((_, i, d) => d[i] = Math.random()*2 - 1);
  noise.buffer = buf; noise.loop = true;
  cutGain = chain(noise, 'bandpass', 2600);
}
function sound() {
  if (!ac) return;
  const on = !state.muted && !paused && !shopOpen, t = ac.currentTime;
  engine.frequency.setTargetAtTime(46 + speed*.14, t, .1);
  engineGain.gain.setTargetAtTime(on ? (speed > 3 ? .06 : .025) : 0, t, .1);
  cutGain.gain.setTargetAtTime(on && speed > 3 && (gained > 0 || GUEST) ? .045 : 0, t, .08);
}
function beep(notes) {
  if (!ac || state.muted) return;
  notes.forEach((freq, i) => {
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i*.09;
    o.type = 'triangle'; o.frequency.value = freq;
    g.gain.setValueAtTime(.14, t); g.gain.exponentialRampToValueAtTime(.001, t + .3);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .3);
  });
}

/* ---------- map ---------- */
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2800);
}
const counts = new Uint16Array((2*HALF)**2);
const base = document.createElement('canvas');
base.width = base.height = 2*HALF;
const bg = base.getContext('2d'), mini = $('map').getContext('2d');
bg.fillStyle = '#56713f'; bg.fillRect(0, 0, 2*HALF, 2*HALF);
function paintMap(cx, cy, count) {
  counts[(cy+HALF)*2*HALF + cx+HALF] = count;
  bg.fillStyle = '#56713f'; bg.fillRect(cx+HALF, cy+HALF, 1, 1);
  bg.globalAlpha = count / (N*N);
  bg.fillStyle = '#c59c6b'; bg.fillRect(cx+HALF, cy+HALF, 1, 1);
  bg.globalAlpha = 1;
}
try {
  for (const k of Object.keys(store).filter(k => k.startsWith(PREFIX + 'c.'))) {
    const [cx, cy] = k.slice(PREFIX.length + 2).split(',').map(Number);
    const d = store.getItem(k);
    paintMap(cx, cy, d === '1' ? N*N : decode(d).reduce((a, b) => a + b, 0));
  }
} catch (e) { console.warn('Could not build the map', e); }
function drawMap() {
  for (const c of chunks.values()) if (c.changed) { paintMap(c.cx, c.cy, c.count); c.changed = false; }
  mini.imageSmoothingEnabled = false;
  mini.drawImage(base, 0, 0, 224, 224);
  const dot = (p, r, color) => { mini.fillStyle = color; mini.beginPath(); mini.arc((p.x/EDGE + 1)*112, (p.y/EDGE + 1)*112, r, 0, 7); mini.fill(); };
  for (const b of bots) dot(b, 2.5, '#7fd6d0');
  if (net.other) dot(net.other, 4, '#ffcf5a');
  dot(state, 4, '#fff');
}

/* ---------- bots ---------- */
const bots = [];
let botTurn = false;
const botStats = () => ({w:clamp(mower().w*.15, 16, 160), v:mower().speed*.7});
const sectorX = i => (i % (2*HALF) - HALF + .5)*SIZE, sectorY = i => (Math.floor(i / (2*HALF)) - HALF + .5)*SIZE;
// is any player within r sectors of sector i?
const near = (i, r) => (net.target ? [state, net.target] : [state])
  .some(p => Math.abs(sectorX(i) - p.x) < r*SIZE && Math.abs(sectorY(i) - p.y) < r*SIZE);
function claim(b) { // each bot works its own part of the field, away from the players
  const taken = new Set(bots.map(o => o.sector)), a = bots.indexOf(b)*Math.PI/4;
  const hx = Math.cos(a)*EDGE*.6, hy = Math.sin(a)*EDGE*.6;
  let best = -1, dist = Infinity;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] >= N*N || taken.has(i)) continue;
    let d = Math.hypot(sectorX(i) - hx, sectorY(i) - hy);
    if (d < dist && near(i, 4)) d += 1e7; // only when nothing else is left
    if (d < dist) { dist = d; best = i; }
  }
  b.sector = best; b.lane = 0; b.dir = 1; b.cutting = false; b.safe = best >= 0 && !near(best, 4);
  b.sx = sectorX(best) - SIZE/2; b.sy = sectorY(best) - SIZE/2;
  if (best >= 0) { b.x = b.sx; b.y = b.sy + 8; }
}
function updateBots(dt) {
  while (bots.length < state.bots) {
    const b = {x:state.x + Math.random()*300 - 150, y:state.y + Math.random()*300 - 150, a:0, sector:-1};
    bots.push(b); claim(b);
  }
  const {w, v} = botStats();
  botTurn = true;
  for (const b of bots) {
    if (b.sector < 0 || counts[b.sector] >= N*N || (b.safe && near(b.sector, 2))) claim(b);
    if (b.sector < 0) continue;
    const step = w*.9, ly = b.sy + Math.min(SIZE - w/2, w/2 + b.lane*step);
    const tx = b.sx + ((b.dir > 0) === b.cutting ? SIZE : 0);
    const dx = tx - b.x, dy = ly - b.y, d = Math.hypot(dx, dy), move = Math.min(d, (b.cutting ? v : Math.max(v*3, 320))*dt);
    const x0 = b.x;
    if (d > 0) { b.x += dx/d*move; b.y += dy/d*move; b.a = Math.atan2(dy, dx); }
    if (b.cutting)
      for (let x = Math.floor(Math.min(x0, b.x)/CELL); x <= Math.floor(Math.max(x0, b.x)/CELL); x++)
        for (let y = Math.floor((ly - w/2)/CELL); y <= Math.floor((ly + w/2 - 1)/CELL); y++) cut(x*CELL + 4, y*CELL + 4);
    if (d - move < .5) {
      if (b.cutting) { b.dir = -b.dir; if (++b.lane*step >= SIZE) b.lane = 0; }
      b.cutting = !b.cutting;
    }
  }
  botTurn = false;
}

/* ---------- achievements and statistics ---------- */
const percent = () => Math.min(100, state.cells / TOTAL * 100);
const clock = () => `${state.time/3600 | 0}h ${state.time/60%60 | 0}m`;
const ACH = [
  ['First cut', 'Mow your first tile', () => state.cells > 0],
  ['Pocket money', 'Earn $1,000', () => state.earned >= 1e3],
  ['Big business', 'Earn $100,000', () => state.earned >= 1e5],
  ['Grass tycoon', EASY ? 'Earn $1,000,000' : 'Earn $10,000,000', () => state.earned >= (EASY ? 1e6 : 1e7)],
  ['Tinkerer', 'Buy your first upgrade', () => state.width + state.speed + state.blades > 0],
  ['Wide load', 'Max out the cutting deck', () => state.width === 8],
  ['Fully tuned', 'Max out all mower upgrades', () => state.width + state.speed + state.blades === 24],
  ['Helping hand', 'Buy a bot', () => state.bots > 0],
  ['Robot army', EASY ? 'Own 6 bots' : 'Own 8 bots', () => state.bots >= (EASY ? 6 : 8)],
  ['Road trip', 'Drive 10 km', () => state.dist >= 1e4],
  ['Dedicated', EASY ? 'Play for 30 minutes' : 'Play for 1 hour', () => state.time >= (EASY ? 1800 : 3600)],
  ['1 percent', 'Mow 1% of the field', () => percent() >= 1],
  ['Quarter done', 'Mow 25% of the field', () => percent() >= 25],
  ['Halfway', 'Mow 50% of the field', () => percent() >= 50],
  ['The last blade', 'Mow the whole field', () => state.cells >= TOTAL]
];
function renderCareer() {
  const rows = [['Difficulty', EASY ? 'Easy' : 'Hard'], ['Money earned', '$' + fmt(state.earned)], ['Money spent', '$' + fmt(state.spent)], ['Best income', '$' + fmt(state.best) + '/s'],
    ['Area mown', fmt(state.cells*.25) + ' m\u00b2'], ['Mown by bots', fmt(state.botCells*.25) + ' m\u00b2'],
    ['Distance driven', (state.dist/1000).toFixed(2) + ' km'], ['Play time', clock()], ['Bots', state.bots + ' / 8']];
  $('stats').innerHTML = rows.map(([a, b]) => `<div class="stat"><span class="muted">${a}</span><b>${b}</b></div>`).join('');
  $('achTitle').textContent = `Achievements ${state.ach.length} / ${ACH.length}`;
  $('achs').innerHTML = ACH.map(([n, d]) => `<div class="stat${state.ach.includes(n) ? ' got' : ' locked'}"><b>${n}</b><span class="muted">${d}</span></div>`).join('');
}

/* ---------- shop and HUD ---------- */
const UPGRADES = {width:['Cutting deck', v => `${(v/16).toFixed(1)} m wide`], speed:['Engine', v => `${(v/16).toFixed(1)} m/s`],
  blades:['Blades', v => `\u00d7${v} income`], bots:['Mowing bot', v => `${v} of 8 working`]};
const level = (k, i) => k === 'bots' ? i : LEVEL[k][i];
function preview(cv) {
  const {bw, len} = size(), front = ahead(), main = ctx, w = Math.max(mower().w, bw + 16);
  const k = Math.min(2.4, (cv.width-10)/w, (cv.height-10)/(front + len/2 + 24));
  ctx = cv.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.setTransform(k, 0, 0, k, cv.width/2, cv.height/2);
  drawMachine(0, (front + 15 - len/2)/2, -Math.PI/2, 0, false);
  ctx = main;
}
function renderShop() {
  $('shopMoney').textContent = '$' + fmt(state.money);
  $('list').innerHTML = Object.entries(UPGRADES).map(([k, [name, text]]) => {
    const i = state[k], max = i >= 8;
    return `<div class="card"><b>${name}</b><span class="muted">Level ${i} / 8</span><div class="bar"><i style="width:${i*12.5}%"></i></div>
      <span>${text(level(k, i))}${max ? '' : ' \u2192 ' + text(level(k, i+1))}</span>
      <button data-u="${k}" ${max || state.money < PRICE[k][i] ? 'disabled' : ''}>${max ? 'Maxed' : 'Buy for $' + fmt(PRICE[k][i])}</button></div>`;
  }).join('');
  preview($('shopPreview'));
}
$('list').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const k = b.dataset.u, price = PRICE[k][state[k]];
  if (GUEST) return net.buy(k);
  if (state.money < price) return;
  state.money -= price; state.spent += price; state[k]++;
  beep([660, 990, 1320]);
  save(); renderShop(); hud();
});
let rate = 0, iconFor = '';
function hud() {
  const pct = percent();
  $('money').textContent = '$' + fmt(state.money);
  $('rate').textContent = `+$${fmt(rate)} per second`;
  $('pct').textContent = (Math.floor(pct*100)/100).toFixed(2) + '%';
  $('fieldFill').style.width = pct + '%';
  $('area').textContent = fmt(state.cells*.25) + ' m\u00b2';
  $('time').textContent = clock();
  state.best = Math.max(state.best, rate);
  if (iconFor !== state.width + '-' + state.blades) { iconFor = state.width + '-' + state.blades; preview($('icon')); }
  const next = Object.keys(UPGRADES).filter(k => state[k] < 8).sort((a, b) => PRICE[a][state[a]] - PRICE[b][state[b]])[0];
  const price = next ? PRICE[next][state[next]] : 0;
  $('next').textContent = !next ? 'Everything is maxed out'
    : state.money >= price ? `${UPGRADES[next][0]} ready: press Tab` : `Next: ${UPGRADES[next][0]}, $${fmt(price)}`;
  $('nextFill').style.width = (next ? clamp(state.money/price*100, 0, 100) : 100) + '%';
  drawMap();
  for (const [name,, done] of ACH) if (!state.ach.includes(name) && done()) {
    state.ach.push(name);
    toast('Achievement: ' + name); beep([523, 659, 784, 1047]);
  }
  if (!state.won && state.cells >= TOTAL) {
    state.won = 1;
    setOverlay(false, true);
    $('pauseTitle').textContent = 'Field complete!';
    $('pauseText').textContent = `You mowed all of it in ${clock()}.`;
  }
}

/* ---------- trainer ---------- */
const cheat = {speed:1, income:1};
$('trainer').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const type = b.dataset.cheat;
  b.blur();
  if (type === 'cash') state.money += 1e4;
  if (type === 'rich') state.money += 1e7;
  if (type === 'unlock') state.width = state.speed = state.blades = state.bots = 8;
  if (type === 'speed') { cheat.speed = cheat.speed === 1 ? 3 : 1; b.textContent = `Speed: \u00d7${cheat.speed}`; }
  if (type === 'income') { cheat.income = cheat.income === 1 ? 10 : 1; b.textContent = `Income: \u00d7${cheat.income}`; }
  if (type === 'home') state.x = state.y = 0;
  if (type === 'mow') {
    for (let y = -640; y <= 640; y += CELL)
      for (let x = -640; x <= 640; x += CELL)
        if (x*x + y*y <= 640*640) cut(state.x + x, state.y + y);
  }
  save(); hud();
  if (shopOpen) renderShop();
});

/* ---------- controls ---------- */
const keys = new Set();
let shopOpen = false, paused = false;
function setOverlay(shop, pause, career = false) {
  shopOpen = shop; paused = pause || career;
  $('career').hidden = !career;
  $('modes').hidden = true;
  if (career) renderCareer();
  keys.clear();
  $('shop').hidden = !shop; $('pause').hidden = !pause;
  $('reset').textContent = 'Reset progress';
  $('pauseTitle').textContent = 'Paused';
  $('pauseText').textContent = 'Your progress saves automatically.';
  if (document.activeElement) document.activeElement.blur();
  if (shop) renderShop();
  save();
}
addEventListener('pointerdown', audio);
addEventListener('keydown', e => {
  audio();
  if (!$('modes').hidden) { if (e.code === 'Escape' && mode) setOverlay(false, true); return; }
  if (e.code === 'Tab') { e.preventDefault(); if (!e.repeat && !paused) setOverlay(!shopOpen, false); }
  else if (e.code === 'Escape') { if (!e.repeat) setOverlay(false, !shopOpen && !paused); }
  else if (e.code === 'Backquote') { e.preventDefault(); if (!e.repeat && !GUEST) $('trainer').hidden = !$('trainer').hidden; }
  else if (e.code === 'KeyC') { if (!e.repeat && !shopOpen) setOverlay(false, false, $('career').hidden); }
  else if (e.code === 'KeyN') { if (!e.repeat) { state.muted = state.muted ? 0 : 1; toast(state.muted ? 'Sound off' : 'Sound on'); } }
  else if (e.code === 'KeyM') { if (!e.repeat) $('map').classList.toggle('big'); }
  else if (!shopOpen && !paused) keys.add(e.code);
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => { keys.clear(); save(); });
addEventListener('pagehide', save);
document.addEventListener('visibilitychange', () => { if (document.hidden) { save(); if (ac) ac.suspend(); } else if (ac) ac.resume(); });
$('closeCareer').onclick = () => setOverlay(false, false);
$('closeShop').onclick = () => setOverlay(false, false);
$('resume').onclick = () => setOverlay(false, false);
$('reset').onclick = e => {
  if (e.target.textContent === 'Reset progress') { e.target.textContent = 'Click again to erase everything'; return; }
  resetting = true;
  Object.keys(store).filter(k => k === PREFIX + 'state' || k.startsWith(PREFIX + 'c.')).forEach(k => store.removeItem(k));
  location.reload();
};

/* ---------- difficulty ---------- */
function showModes() {
  setOverlay(false, false);
  paused = true;
  $('modes').hidden = false;
}
$('modes').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b) return;
  const pick = b.dataset.mode;
  save();
  try { store.setItem('mowmoney-mode', pick); }
  catch (err) { toast('Cannot save the choice: browser storage is full or blocked.'); return; }
  mode = pick;
  if ((pick === 'easy') !== EASY) location.reload();
  else setOverlay(false, false);
});
$('difficulty').onclick = showModes;
$('fieldLabel').textContent = `Field mown (${EASY ? 'Easy' : 'Hard'})`;

/* ---------- game loop ---------- */
let W, H, zoom = 1, speed = 0, travel = 0, last = performance.now(), saveT = 0, hudT = 0, floatT = 0, floatSum = 0;
function resize() { W = canvas.width = innerWidth; H = canvas.height = innerHeight; }
addEventListener('resize', resize); resize();

function update(dt) {
  const m = mower();
  const dx = (keys.has('KeyD') || keys.has('ArrowRight')) - (keys.has('KeyA') || keys.has('ArrowLeft'));
  const dy = (keys.has('KeyS') || keys.has('ArrowDown')) - (keys.has('KeyW') || keys.has('ArrowUp'));
  const x0 = state.x, y0 = state.y, a0 = state.a;
  let want = 0;
  if (dx || dy) {
    const diff = Math.atan2(Math.sin(Math.atan2(dy, dx) - a0), Math.cos(Math.atan2(dy, dx) - a0));
    const turn = (7 - state.width*.5) * dt;
    state.a += clamp(diff, -turn, turn);
    want = m.speed * cheat.speed * Math.max(0, Math.cos(diff));
  }
  speed += (want - speed) * Math.min(1, dt*9);
  state.x += Math.cos(state.a)*speed*dt;
  state.y += Math.sin(state.a)*speed*dt;
  state.x = clamp(state.x, -EDGE, EDGE); state.y = clamp(state.y, -EDGE, EDGE);
  state.time += dt;
  travel += speed*dt;
  state.dist += speed*dt/16;
  gained = 0;
  if (!GUEST) {
  if (speed > 3 || a0 !== state.a) mow(x0, y0, a0, state.x, state.y, state.a);
  updateBots(dt);
  net.mowFriend();
  }
  if (!GUEST) rate += (gained/dt - rate) * Math.min(1, dt*1.5);
  floatSum += gained; floatT += dt;
  if (floatT > .7) {
    if (floatSum >= 1) floats.push({x:state.x, y:state.y - 20, text:`+$${fmt(floatSum)}`, life:1});
    if (floatSum >= 1 || !gained) floatSum = 0;
    floatT = 0;
  }
  for (const list of [bits, floats])
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      p.life -= dt; p.x += (p.vx || 0)*dt; p.y += (p.vy || -30)*dt;
      if (p.life <= 0) list.splice(i, 1);
    }
}
function box(x, y, w, h, color) { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); }
function rr(x, y, w, h, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill(); }
function circle(x, y, r, color) { ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); }
function shade(y, h, light, mid, dark) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, dark); g.addColorStop(.3, light); g.addColorStop(.6, mid); g.addColorStop(1, dark);
  return g;
}
function disc(x, y, r, a) {
  circle(x, y, r, '#2d302b'); circle(x, y, r*.82, '#555a50');
  ctx.strokeStyle = state.blades > 5 ? '#ecd47e' : '#e1e4da'; ctx.lineWidth = Math.max(1.5, r*.18); ctx.lineCap = 'round';
  ctx.beginPath();
  for (let q = 0; q < 3; q++) { ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a + q*2.094)*r*.78, y + Math.sin(a + q*2.094)*r*.78); }
  ctx.stroke(); circle(x, y, r*.22, '#c9493a');
}
function wheel(x, y, l, w, roll) {
  rr(x, y, l, w, w*.35, '#1d1f1c');
  ctx.fillStyle = '#474b43';
  for (let i = roll % 5; i < l - 2; i += 5) ctx.fillRect(x + i, y + 1, 2, w - 2);
}
function drawMachine(x, y, a, t, moving) {
  const m = mower(), {bw, len} = size(), front = ahead(), half = len/2;
  ctx.save();
  ctx.translate(x, y); ctx.rotate(a);
  rr(-half + 3, -bw/2 + 6, len, bw, 8, '#0004');
  // arms and cutting deck with hazard stripes
  for (const s of [-1, 1]) rr(0, s*bw*.28 - 2, front, 4, 2, '#33362f');
  const n = Math.max(1, Math.round(m.w/28)), step = m.w/n, r = Math.min(13, step/2);
  rr(front - r - 2, -m.w/2 - 2, 2*r + 4, m.w + 4, 7, '#8f3a30');
  ctx.fillStyle = '#e3c878';
  for (let q = -m.w/2 + 4; q < m.w/2 - 5; q += 14) ctx.fillRect(front - r - 1, q, 3, 7);
  for (let k = 0; k < n; k++) disc(front + 1, -m.w/2 + step*(k + .5), r, t*(moving ? 18 : 5) + k*1.3);
  // wheels: big rear, small front
  const roll = state.dist*16;
  for (const s of [-1, 1]) {
    wheel(-half - 3, s*bw/2 - (s > 0 ? 6 : 4), len*.42, 10, roll);
    wheel(half - len*.26, s*bw/2 - (s > 0 ? 5 : 3), len*.24, 8, roll);
  }
  const bob = moving ? Math.sin(t*38)*.5 : 0, by = -bw*.36 + bob, h = bw*.72;
  rr(-half, by, len, h, 7, shade(by, h, '#e0705c', '#bd4b3b', '#83322a'));
  rr(len*.08, by + h*.14, len*.38, h*.72, 5, shade(by, h, '#f3ead0', '#ddd1ae', '#a99d7c')); // hood
  ctx.fillStyle = '#4a4d45';
  for (let i = 0; i < 4; i++) ctx.fillRect(len*.15 + i*len*.06, by + h*.26, 2, h*.48);
  for (const s of [.2, .8]) circle(half - 2, by + h*s, 2.4, '#ffeeb0'); // headlights
  rr(-half*.62, by + h*.18, len*.3, h*.64, 6, '#2f322d'); // seat
  const head = bw*.15;
  rr(-half*.45, -head*1.5 + bob, head*1.6, head*3, head, '#4f6f8a'); // driver
  circle(-half*.2, bob, head, '#d9b26a'); circle(-half*.2, bob, head*.55, '#b98f4d');
  ctx.strokeStyle = '#222'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(len*.04, bob, bw*.13, 0, 7); ctx.stroke();
  for (let i = 0; i <= state.speed/3; i++) circle(-half + 4 + i*6, by + 4, 2.6, '#22241f'); // exhausts
  ctx.restore();
}
function drawBot(b, t) {
  const {w} = botStats(), r = Math.max(9, Math.min(24, w*.3));
  ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.a);
  rr(r*.5, -w/2, 6, w, 3, '#3b3f38');
  for (const s of [-1, 1]) rr(-r*.7, s*r - 3, r*1.4, 6, 3, '#1d1f1c');
  circle(0, 0, r, '#4f8a86'); circle(0, 0, r*.65, '#8fc0ba');
  disc(r*.9, 0, r*.5, t*20);
  circle(-r*.35, 0, 2.5, Math.sin(t*6 + b.sx) > 0 ? '#ffe27a' : '#6d5c2a');
  ctx.restore();
}
function draw(t, dt) {
  const target = clamp(1.7 - mower().w/450, .7, 1.6) * clamp(Math.min(W, H)/800, .6, 1.4);
  zoom += (target - zoom) * Math.min(1, dt*3);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#35452d'; ctx.fillRect(0, 0, W, H);
  ctx.translate(Math.round(W/2 - state.x*zoom), Math.round(H/2 - state.y*zoom));
  ctx.scale(zoom, zoom);
  const x0 = Math.floor((state.x - W/2/zoom)/SIZE), x1 = Math.floor((state.x + W/2/zoom)/SIZE);
  const y0 = Math.floor((state.y - H/2/zoom)/SIZE), y1 = Math.floor((state.y + H/2/zoom)/SIZE);
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++)
      if (x >= -HALF && x < HALF && y >= -HALF && y < HALF) ctx.drawImage(paint(getChunk(x, y)), x*SIZE, y*SIZE, SIZE + 1/zoom, SIZE + 1/zoom);
  ctx.strokeStyle = '#8b7355'; ctx.lineWidth = 10; ctx.strokeRect(-EDGE-5, -EDGE-5, 2*EDGE+10, 2*EDGE+10);
  for (const p of bits) box(p.x, p.y, 4, 2, '#a9bd73');
  for (const b of bots) drawBot(b, t);
  if (net.other) {
    const o = net.other;
    drawMachine(o.x, o.y, o.a, t, o.moving);
    ctx.fillStyle = '#fff'; ctx.fillText(GUEST ? 'Host' : 'Friend', o.x, o.y - size().bw);
  }
  drawMachine(state.x, state.y, state.a, t, speed > 3);
  ctx.fillStyle = '#f3f0dc'; ctx.textAlign = 'center'; ctx.font = 'bold 15px "Trebuchet MS", sans-serif';
  for (const f of floats) { ctx.globalAlpha = Math.min(1, f.life*2); ctx.fillText(f.text, f.x, f.y); }
  ctx.globalAlpha = 1;
  prefetch(x0, x1, y0, y1);
  evict(Math.max(64, (x1-x0+3)*(y1-y0+3)*1.5 | 0) + 24);
}
// prepare sectors just outside the screen, at most one per frame
function prefetch(x0, x1, y0, y1) {
  let budget = 1;
  for (let y = Math.max(-HALF, y0-1); y <= Math.min(HALF-1, y1+1); y++)
    for (let x = Math.max(-HALF, x0-1); x <= Math.min(HALF-1, x1+1); x++) {
      const c = chunks.get(x + ',' + y);
      if (c) c.used = frame;
      if (budget && !(c && c.canvas)) { paint(getChunk(x, y)); budget--; }
    }
}
function loop(now) {
  const dt = clamp((now - last)/1000, .001, .05);
  last = now; frame++;
  if (net.conn || (!shopOpen && !paused)) { // co-op never freezes the shared field
    update(dt);
    saveT += dt; hudT += dt;
    if (saveT > 4) { save(); saveT = 0; }
    if (hudT > .1) { hud(); hudT = 0; }
  }
  net.tick(dt);
  sound();
  draw(now/1000, dt);
  requestAnimationFrame(loop);
}
if (!mode) showModes();
hud();
requestAnimationFrame(loop);
