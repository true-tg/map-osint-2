import {airfields, cities, planes, weapons} from './airfields.js';

const $ = id => document.getElementById(id);
const stage = $('stage'), overlay = $('overlay'), say = t => $('status').textContent = t;
const CREDIT = 'Картографічні дані: © учасники OpenStreetMap, ліцензія ODbL | Векторні тайли й стиль мапи: © OpenMapTiles (CC BY 4.0), хостинг OpenFreeMap | Межі областей, районів і громад: © OCHA HDX (CC BY-IGO); межі Києва, Коцюбинського і Славутича: © учасники OpenStreetMap (ODbL) | Шрифти: Exo 2, IBM Plex Mono, Noto Sans (SIL Open Font License 1.1) | Рельєф: Mapzen Terrain Tiles';
const PRESETS = {'16:9':[1280,2560,1440], '4:5':[720,2160,2700], '9:16':[720,2160,3840]}; // базова ширина, PNG
const blank = () => ({title:'Масована атака на Україну', sub:'', date:'', clean:'off', pip:false, pipMode:'eu', strikes:[], targets:[], preset:'16:9', marks:{}, custom:[], routes:[], legend:'', logo:'', logoAlpha:.8, logoScale:1, view:{center:[41,52], zoom:3.8}});
let S = blank(), selected = null, adding = false, logoImg = null, front = null;

const points = () => [...airfields, ...S.custom];
const find = id => points().find(p => p.id === id);
const mark = id => S.marks[id] ||= {state:'off', event:''};

/* ---------- карта ---------- */
const line = (id, level, color, width) => ({id, type:'line', source:'omt', 'source-layer':'boundary',
  filter:['all', ['==',['get','admin_level'],level], ['!=',['get','maritime'],1], ['!=',['get','disputed'],1], ['!',['has','claimed_by']]],
  paint:{'line-color':color, 'line-width':width}});
const map = new maplibregl.Map({container:'map', ...S.view, preserveDrawingBuffer:true, attributionControl:false, maxCanvasSize:[4096,4096],
  style:{version:8, sources:{
    omt:{type:'vector', url:'https://tiles.openfreemap.org/planet'},
    dem:{type:'raster-dem', tiles:['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding:'terrarium', tileSize:256, maxzoom:12}
  }, layers:[
    {id:'bg', type:'background', paint:{'background-color':'#121519'}},
    {id:'hill', type:'hillshade', source:'dem', paint:{'hillshade-exaggeration':.25, 'hillshade-shadow-color':'#000', 'hillshade-highlight-color':'#343a41', 'hillshade-accent-color':'#121519'}},
    {id:'water', type:'fill', source:'omt', 'source-layer':'water', paint:{'fill-color':'#0a0d12'}},
    {id:'rivers', type:'line', source:'omt', 'source-layer':'waterway', paint:{'line-color':'#0a0d12', 'line-width':1}},
    line('regions', 4, '#262b33', .9), line('countries', 2, '#525862', 1.4)
  ]}});

function hatch() {
  const k = document.createElement('canvas'); k.width = k.height = 10;
  const c = k.getContext('2d'); c.strokeStyle = 'rgba(255,255,255,0.08)'; c.lineWidth = 1.5;
  c.beginPath(); for (const o of [-10, 0, 10]) { c.moveTo(o, 10); c.lineTo(o+10, 0); } c.stroke();
  return c.getImageData(0, 0, 10, 10);
}
function setFront(data) {
  front = data;
  if (map.getSource('front')) return map.getSource('front').setData(data);
  map.addImage('hatch', hatch());
  map.addSource('front', {type:'geojson', data});
  map.addLayer({id:'front-fill', type:'fill', source:'front', paint:{'fill-color':'rgba(255,255,255,0.03)'}}, 'regions');
  map.addLayer({id:'front-hatch', type:'fill', source:'front', paint:{'fill-pattern':'hatch'}}, 'regions');
  map.addLayer({id:'front-line', type:'line', source:'front', paint:{'line-color':'#7a3b3b', 'line-width':1.2}});
}

/* ---------- Google Terrain: тільки на екрані, у PNG не потрапляє ---------- */
const OSM_LAYERS = ['hill','water','rivers','regions','countries'];
let gOn = false, gAuth = '';
function showGoogle(on) {
  OSM_LAYERS.forEach(id => map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible'));
  if (map.getLayer('google')) map.setLayoutProperty('google', 'visibility', on ? 'visible' : 'none');
  $('gattr').hidden = !on;
}
async function googleCredit() {
  if (!gOn) return;
  const b = map.getBounds(), clamp = (v, m) => Math.max(-m, Math.min(m, v));
  const q = `zoom=${Math.round(map.getZoom())}&north=${clamp(b.getNorth(),85)}&south=${clamp(b.getSouth(),85)}&east=${clamp(b.getEast(),180)}&west=${clamp(b.getWest(),180)}`;
  try {
    const r = await fetch(`https://tile.googleapis.com/tile/v1/viewport?${gAuth}&${q}`);
    if (!r.ok) throw r;
    $('gcopy').textContent = (await r.json()).copyright;
  } catch { $('gcopy').textContent = ''; say('Не вдалося отримати атрибуцію Google.'); }
}
map.on('moveend', googleCredit);
$('base').onchange = async e => {
  gOn = false;
  if (e.target.value === 'google') {
    try {
      if (!map.getSource('google')) {
        const key = encodeURIComponent($('gkey').value.trim());
        if (!key) throw new Error('введіть API-ключ');
        const r = await fetch(`https://tile.googleapis.com/v1/createSession?key=${key}`, {method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({mapType:'terrain', language:'uk', region:'UA', layerTypes:['layerRoadmap']})});
        if (!r.ok) throw new Error('Google відповів ' + r.status);
        gAuth = `session=${(await r.json()).session}&key=${key}`;
        map.addSource('google', {type:'raster', tileSize:256, tiles:[`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?${gAuth}`]});
        map.addLayer({id:'google', type:'raster', source:'google'}, 'hill');
      }
      gOn = true; say('Google Terrain увімкнено. PNG буде на OpenFreeMap.');
    } catch (err) { e.target.value = 'osm'; say('Google Terrain: ' + err.message); }
  }
  showGoogle(gOn); googleCredit();
};

/* ---------- малювання ---------- */
let mute = false;
function text(c, str, x, y, font, color) {
  if (mute) return;
  c.font = font; c.fillStyle = color;
  c.shadowColor = '#000'; c.shadowBlur = 5; c.fillText(str, x, y); c.shadowBlur = 0;
}
function plane(c, type, x, y, size, angle = 0) {
  c.save(); c.translate(x, y); c.rotate(angle); c.scale(size/100, size/100);
  c.fillStyle = '#fff'; c.fill(new Path2D(planes[type])); c.restore();
}
function wrap(c, str, width) {
  const out = [''];
  for (const w of str.split(' ')) {
    const t = (out.at(-1) + ' ' + w).trim();
    if (c.measureText(t).width > width && out.at(-1)) out.push(w); else out[out.length-1] = t;
  }
  return out;
}
const CARRIERS = [[/х-101|х-555/i,'Ту-160, Ту-95МС'], [/калібр/i,'Кораблі та підводні човни'], [/х-22|х-32/i,'Ту-22М3'], [/х-59|х-69/i,'Тактична авіація'],
  [/іскандер|9м723|kn-23/i,'ОТРК «Іскандер-М»'], [/48н6|с-300|с-400/i,'ЗРК С-300 / С-400'], [/кинджал|х-47/i,'МіГ-31К'], [/циркон|онікс/i,'Берегові комплекси']];
const AUTO = [['Ударні БпЛА','Shahed та реактивні'], ['Крилаті ракети','Х-101, «Калібр», Х-59, Х-22'], ['Балістичні ракети','9М723, KN-23, 48Н6'], ['Аеробалістичні','«Кинджал», «Циркон», «Онікс»']];
function legendRows() {
  const row = (name, n, note) => {
    const w = Object.values(weapons).find(w => w.key.test(name)), p = Object.keys(planes).find(t => name.includes(t));
    return {n, name, note:note ?? CARRIERS.find(x => x[0].test(name))?.[1] ?? '', shape:w?.shape || planes[p], color:w?.color || '#fff'};
  };
  if (S.legend.trim()) return S.legend.trim().split('\n').map(l => {
    if (l.includes('|')) { const [n, name = '', note] = l.split('|').map(x => x.trim()); return row(name, n, note || undefined); }
    const m = l.match(/^(\d+\+?)\s*[×xх]?\s*(.*)$/); return m ? row(m[2], m[1]) : row(l, '');
  });
  const sum = {};
  [...S.strikes, ...S.routes].forEach(x => sum[x.type] = (sum[x.type] || 0) + x.count);
  return Object.entries(sum).map(([t, n]) => {
    const i = Object.keys(weapons).indexOf(t);
    return i < 0 ? row(t, n, 'Авіація') : {n, name:AUTO[i][0], note:AUTO[i][1], shape:weapons[t].shape, color:weapons[t].color};
  });
}
function shape(c, d, color, x, y, size, angle = 0) {
  c.save(); c.translate(x, y); c.rotate(angle); c.scale(size/100, size/100);
  c.fillStyle = color; c.fill(new Path2D(d)); c.restore();
}
// Catmull-Rom крізь точки маршруту
function smooth(p) {
  const out = [];
  for (let i = 0; i < p.length-1; i++) {
    const a = p[i-1] || p[i], b = p[i], d = p[i+1], e = p[i+2] || d;
    for (let j = 0; j < 24; j++) {
      const t = j/24, f = k => .5*(2*b[k] + (d[k]-a[k])*t + (2*a[k]-5*b[k]+4*d[k]-e[k])*t*t + (3*b[k]-a[k]-3*d[k]+e[k])*t*t*t);
      out.push({x:f('x'), y:f('y')});
    }
  }
  return [...out, p.at(-1)];
}
function drawStrike(c, s, u, active) {
  const w = weapons[s.type];
  if (!w || s.pts.length < 2) return;
  const path = smooth(s.pts.map(p => map.project(p))), last = path.length-1, tip = Math.round(last*.88);
  const heading = (p, i) => { const a = p[Math.max(0, i-1)], b = p[Math.min(last, i+1)]; return Math.atan2(b.y-a.y, b.x-a.x); };
  c.strokeStyle = w.color; c.lineCap = 'butt';
  for (let k = 0; k < s.spread; k++) {
    const f = k - (s.spread-1)/2;
    // віяло: спільний старт, дуга посередині, різні кінцеві точки біля цілі
    const ray = path.map((p, i) => { const t = i/last, d = f*u*(14*Math.sin(Math.PI*t) + 9*t), h = heading(path, i); return {x:p.x - Math.sin(h)*d, y:p.y + Math.cos(h)*d}; });
    c.lineWidth = (active ? w.width+1.5 : w.width) * u;
    for (let i = 0; i < last; i++) {
      c.globalAlpha = .05 + .95*Math.min(1, i/tip);
      c.beginPath(); c.moveTo(ray[i].x, ray[i].y); c.lineTo(ray[i+1].x, ray[i+1].y); c.stroke();
    }
    c.globalAlpha = 1;
    shape(c, w.shape, '#fff', ray[tip].x, ray[tip].y, 20*u, heading(ray, tip) + Math.PI/2);
  }
  c.lineCap = 'round';
}
const boxes = new Map();
function drawBadge(c, s, u) {
  if (!s.label || mute || !weapons[s.type]) return;
  const color = weapons[s.type].color, lines = s.label.split(/\n|\s*\|\s*/).filter(Boolean).slice(0, 2);
  const p = map.project(s.pts[0]), [ox, oy] = s.labelOffset || [24, -28], dx = ox*u, dy = oy*u;
  c.font = `600 ${11*u}px "IBM Plex Mono"`;
  const w = Math.max(...lines.map(l => c.measureText(l).width)) + 17*u, h = (lines.length*15 + 9)*u;
  const x = p.x + dx - (dx < 0 ? w : 0), y = p.y + dy - h/2, knee = Math.min(Math.abs(dx), Math.abs(dy));
  c.strokeStyle = '#fff'; c.lineWidth = u;
  c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x + Math.sign(dx)*knee, p.y + Math.sign(dy)*knee); c.lineTo(p.x+dx, p.y+dy); c.stroke();
  c.fillStyle = '#fff'; c.beginPath(); c.arc(p.x, p.y, 3*u, 0, 7); c.fill();
  c.fillStyle = 'rgba(15,18,22,0.88)'; c.fillRect(x, y, w, h);
  c.fillStyle = color; c.fillRect(x, y, 3*u, h);
  lines.forEach((l, i) => text(c, l, x+10*u, y + (16 + i*15)*u, `600 ${11*u}px "IBM Plex Mono"`, i ? color : '#fff'));
  boxes.set(s, {x, y, w, h});
}
function handles() {
  const s = S.strikes[si];
  if (!s || draft) return {nodes:[], mids:[]};
  const nodes = s.pts.map(p => map.project(p));
  return {s, nodes, mids:nodes.slice(1).map((q, i) => ({x:(q.x+nodes[i].x)/2, y:(q.y+nodes[i].y)/2}))};
}
function drawHandles(c, u) {
  const {s, nodes, mids} = handles();
  const dot = (p, r, fill) => { c.fillStyle = fill; c.beginPath(); c.arc(p.x, p.y, r*u, 0, 7); c.fill(); };
  mids.forEach(p => { dot(p, 4, '#ffffff66'); text(c, '+', p.x-3*u, p.y+3*u, `700 ${9*u}px sans-serif`, '#fff'); });
  nodes.forEach(p => { dot(p, 6, '#fff'); c.strokeStyle = weapons[s.type].color; c.lineWidth = 2*u; c.stroke(); });
}
function drawTarget(c, t, u, active, time) {
  const {x, y} = map.project(t.pos), core = (14 + 8*(t.power-1)/9)*u;
  const ring = Math.max(core + 4*u, t.radius*u) + Math.sin(time/300)*2*u;
  const g = c.createRadialGradient(x, y, 0, x, y, core);
  g.addColorStop(0, '#ff453a'); g.addColorStop(1, 'rgba(200,30,30,0.5)');
  c.fillStyle = g; c.beginPath(); c.arc(x, y, core, 0, 7); c.fill();
  c.strokeStyle = active ? '#fff' : 'rgba(255,90,79,0.65)'; c.lineWidth = 1.5*u;
  c.beginPath(); c.arc(x, y, ring, 0, 7); c.stroke();
  text(c, t.name, x + ring + 3*u, y - 3*u, `800 ${t.size*u}px "Exo 2"`, '#fff');
}
function pipRect(W, H) {
  const story = S.preset === '9:16', w = W*.32, h = w*.58;
  return {x:W*(story ? .94 : .95) - w, y:H*(story ? .8 : .95) - h, w, h};
}
const PIP_EXTRA = ['dyagilevo','savasleyka','mozdok','shaykovka'];
function drawPip(c, W, H, u, exporting) {
  const r = pipRect(W, H);
  if (exporting) c.drawImage(pip.getCanvas(), r.x, r.y, r.w, r.h);
  c.save(); c.beginPath(); c.rect(r.x+u, r.y+u, r.w-2*u, r.h-2*u); c.clip();
  const at = f => { const p = pip.project([f.lon, f.lat]); return {x:p.x + r.x, y:p.y + r.y}; };
  const shown = airfields.filter(f => f.group === 'Стратегічна' || PIP_EXTRA.includes(f.id) || S.marks[f.id]?.state === 'active');
  for (const f of shown) {
    const p = at(f);
    c.fillStyle = '#e53935'; c.fillRect(p.x-3*u, p.y-3*u, 6*u, 6*u);
    c.font = `500 ${9*u}px "Noto Sans"`;
    const w = c.measureText(f.name).width;
    text(c, f.name, p.x + 5*u + w > r.x + r.w - 3*u ? p.x - 5*u - w : p.x + 5*u, p.y + 3*u, c.font, '#fff');
  }
  for (const route of S.routes) {
    const a = shown.find(f => f.id === route.from), b = find(route.to);
    if (!a || !b) continue;
    const p = at(a), q = at(b), h = Math.atan2(q.y-p.y, q.x-p.x);
    c.strokeStyle = '#ff8a80'; c.lineWidth = 1.5*u; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y);
    for (const d of [-.5, .5]) { c.moveTo(q.x, q.y); c.lineTo(q.x - 8*u*Math.cos(h+d), q.y - 8*u*Math.sin(h+d)); }
    c.stroke();
  }
  c.restore();
  c.strokeStyle = '#4a5058'; c.lineWidth = u; c.strokeRect(r.x, r.y, r.w, r.h);
}

function drawRoute(c, r, u) {
  const a = find(r.from), b = find(r.to);
  if (!a || !b) return;
  const p = map.project([a.lon, a.lat]), q = map.project([b.lon, b.lat]);
  const m = {x:(p.x+q.x)/2 - (q.y-p.y)*r.bend, y:(p.y+q.y)/2 + (q.x-p.x)*r.bend};
  const g = c.createLinearGradient(p.x, p.y, q.x, q.y);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(.65, '#fff'); g.addColorStop(1, '#ff6a3d');
  c.strokeStyle = g; c.lineWidth = 2.5*u;
  c.beginPath(); c.moveTo(p.x, p.y); c.quadraticCurveTo(m.x, m.y, q.x, q.y); c.stroke();
  const t = .6, k = 1-t;
  const x = k*k*p.x + 2*k*t*m.x + t*t*q.x, y = k*k*p.y + 2*k*t*m.y + t*t*q.y;
  const angle = Math.atan2(k*(m.y-p.y) + t*(q.y-m.y), k*(m.x-p.x) + t*(q.x-m.x)) + Math.PI/2;
  plane(c, r.type, x, y, 38*u, angle);
  text(c, `${r.count} × ${r.type}`, x + 22*u, y - 14*u, `600 ${12*u}px "IBM Plex Mono"`, '#fff');
}
function drawPoint(c, p, u, time) {
  const {state, event} = S.marks[p.id] || {state:'off'};
  if (state === 'off' && $('onlyActive').checked) return;
  const {x, y} = map.project([p.lon, p.lat]);
  const dot = (r, fill) => { c.fillStyle = fill; c.beginPath(); c.arc(x, y, r*u, 0, 7); c.fill(); };
  if (state === 'off') return dot(2.5, '#697079aa');
  const g = c.createRadialGradient(x, y, 0, x, y, 24*u);
  g.addColorStop(0, '#ffb066cc'); g.addColorStop(1, '#ff6a3d00');
  c.fillStyle = g; c.fillRect(x-24*u, y-24*u, 48*u, 48*u);
  dot(5, '#fff3e6');
  if (state === 'target') {
    const f = (time % 1600) / 1600;
    c.strokeStyle = `rgba(255,90,79,${1-f})`; c.lineWidth = 2*u;
    c.beginPath(); c.arc(x, y, (7 + 22*f)*u, 0, 7); c.stroke();
  }
  text(c, p.name, x+12*u, y-2*u, `700 ${16*u}px "Exo 2"`, '#fff');
  text(c, p.types, x+12*u, y+13*u, `400 ${12*u}px "Noto Sans"`, '#c3c8ce');
  if (event) text(c, event, x+12*u, y+28*u, `500 ${12*u}px "IBM Plex Mono"`, '#ff5a4f');
}
function drawHud(c, W, H, u, ratio, exporting) {
  const story = S.preset === '9:16';
  const mx = W*(story ? .06 : .05), top = H*(story ? .14 : .05), bottom = H*(story ? .8 : .95);
  c.textBaseline = 'alphabetic';
  let y = top + 34*u;
  c.font = `800 ${34*u}px "Exo 2"`;
  for (const l of wrap(c, S.title, Math.min(W - 2*mx, 700*u))) { text(c, l, mx, y, c.font, '#fff'); y += 39*u; }
  if (S.sub) text(c, S.sub, mx, y - 10*u, `400 ${15*u}px "Noto Sans"`, '#c3c8ce');

  if (S.date) text(c, S.date, mx, y + 12*u, `600 ${14*u}px "IBM Plex Mono"`, '#ff5a4f');

  c.font = `400 ${8*u}px "Noto Sans"`;
  const credit = wrap(c, CREDIT, Math.min(W - 2*mx, (S.pip ? 380 : 560)*u));
  let cy = bottom - (credit.length-1)*11*u;
  const cardBottom = cy - 16*u;
  if (exporting || !gOn) credit.forEach((l, i) => text(c, l, mx, cy + i*11*u, `400 ${8*u}px "Noto Sans"`, '#9aa1a9'));

  const rows = legendRows(), keys = [front && 'tot', S.targets.length && 'city'].filter(Boolean);
  if (!mute) {
    let ry = cardBottom - (rows.length*40 + keys.length*18 + 8)*u;
    for (const r of rows) {
      c.textAlign = 'right';
      text(c, String(r.n), mx + 62*u, ry + 28*u, `800 ${28*u}px "Exo 2"`, r.color);
      c.textAlign = 'left';
      text(c, '→', mx + 68*u, ry + 24*u, `400 ${14*u}px "Noto Sans"`, '#9aa1a9');
      if (r.shape) shape(c, r.shape, '#fff', mx + 100*u, ry + 19*u, 30*u);
      text(c, r.name, mx + 122*u, ry + 17*u, `700 ${13*u}px "Noto Sans"`, '#fff');
      text(c, r.note, mx + 122*u, ry + 31*u, `400 ${11*u}px "Noto Sans"`, '#9aa1a9');
      ry += 40*u;
    }
    for (const k of keys) {
      ry += 18*u;
      if (k === 'tot') {
        c.strokeStyle = '#9aa1a9'; c.lineWidth = u; c.strokeRect(mx, ry-9*u, 10*u, 10*u);
        c.beginPath(); c.moveTo(mx, ry+u); c.lineTo(mx+10*u, ry-9*u); c.stroke();
      } else { c.fillStyle = '#ff453a'; c.beginPath(); c.arc(mx+5*u, ry-4*u, 5*u, 0, 7); c.fill(); }
      text(c, k === 'tot' ? 'Тимчасово окупована територія' : 'Атаковані міста', mx+18*u, ry, `400 ${11*u}px "Noto Sans"`, '#c3c8ce');
    }
  }
  const lw = 130*u*S.logoScale;
  if (logoImg) {
    const lh = lw * logoImg.height / logoImg.width;
    c.globalAlpha = S.logoAlpha; c.drawImage(logoImg, W-mx-lw, (S.pip ? pipRect(W, H).y - 8*u : bottom) - lh, lw, lh); c.globalAlpha = 1;
  } else if (!exporting && !S.pip && !mute) {
    c.strokeStyle = '#ffffff40'; c.setLineDash([4,4]); c.strokeRect(W-mx-100*u, bottom-40*u, 100*u, 40*u); c.setLineDash([]);
    text(c, 'Логотип', W-mx-72*u, bottom-16*u, `400 ${11*u}px "Noto Sans"`, '#9aa1a9');
  }
}
function render(c, ratio, exporting, time = 500) {
  const W = stage.clientWidth, H = stage.clientHeight, u = W / PRESETS[S.preset][0];
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.lineCap = 'round';
  const base = S.clean === 'base';
  boxes.clear();
  mute = S.clean === 'notext';
  c.save();
  if (S.pip && !base) { const r = pipRect(W, H); c.beginPath(); c.rect(0, 0, W, H); c.rect(r.x, r.y, r.w, r.h); c.clip('evenodd'); }
  for (const [name, lat, lon] of gOn && !exporting ? [] : cities) {
    if (mute || (!base && S.targets.some(t => t.name === name))) continue;
    const {x, y} = map.project([lon, lat]);
    text(c, name, x + 4*u, y + 4*u, `400 ${11*u}px "Noto Sans"`, '#9aa1a9');
    c.fillStyle = '#9aa1a9'; c.fillRect(x-1, y-1, 2, 2);
  }
  if (!base) {
    S.targets.forEach((t, i) => drawTarget(c, t, u, !exporting && i === ti, time));
    S.routes.forEach(r => drawRoute(c, r, u));
    S.strikes.forEach((x, i) => drawStrike(c, x, u, !exporting && i === si));
    points().forEach(p => drawPoint(c, p, u, time));
    S.strikes.forEach(x => drawBadge(c, x, u));
    if (!exporting) drawHandles(c, u);
    if (draft && !exporting) draft.forEach(p => { const q = map.project(p); c.fillStyle = '#fff'; c.fillRect(q.x-3, q.y-3, 6, 6); });
    if (draft?.length > 1 && !exporting) drawStrike(c, {...form(), pts:draft, label:''}, u);
  }
  c.restore();
  if (!base && S.pip && pip) drawPip(c, W, H, u, exporting);
  if (!base) drawHud(c, W, H, u, ratio, exporting);
  mute = false;
}
function frame(time) {
  const d = devicePixelRatio, w = Math.round(stage.clientWidth*d), h = Math.round(stage.clientHeight*d);
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  const c = overlay.getContext('2d');
  c.setTransform(1,0,0,1,0,0); c.clearRect(0, 0, w, h);
  render(c, d, false, time);
  requestAnimationFrame(frame);
}

/* ---------- інтерфейс ---------- */
function el(tag, label, onclick) {
  const e = document.createElement(tag); e.textContent = label; if (onclick) e.onclick = onclick; return e;
}
function refresh() {
  if (pip && S.pip && S.pipMode === 'auto') layoutPip();
  $('list').replaceChildren(...points().map(p => {
    const b = el('button', `${p.name} · ${p.group}`, () => pick(p.id));
    b.dataset.s = mark(p.id).state; return b;
  }));
  for (const id of ['from','to']) {
    const old = $(id).value;
    $(id).replaceChildren(...points().map(p => new Option((id === 'from' ? 'Звідки: ' : 'Куди: ') + p.name, p.id)));
    if (find(old)) $(id).value = old;
  }
  $('routes').replaceChildren(...S.routes.map((r, i) =>
    el('button', `✕ ${find(r.from)?.name} → ${find(r.to)?.name}, ${r.count} × ${r.type}`, () => { S.routes.splice(i, 1); refresh(); })));
  const p = find(selected);
  $('editor').hidden = !p;
  if (p) {
    $('edName').textContent = p.name; $('edState').value = mark(p.id).state;
    $('edTypes').value = p.types; $('edEvent').value = mark(p.id).event;
    $('edTypes').disabled = !p.custom; $('edDelete').hidden = !p.custom;
  }
}
// клік перемикає: неактивний → зліт → ціль → неактивний
function pick(id) {
  const m = mark(id), next = {off:'active', active:'target', target:'off'};
  m.state = next[m.state]; selected = id; refresh();
}
map.on('click', e => {
  if (swallow) { swallow = false; return; }
  const pos = [e.lngLat.lng, e.lngLat.lat], alt = e.originalEvent.altKey;
  if (alt) { const i = cityAt(e.point); if (i >= 0) return cityTarget(i); }
  if (draft) return draft.push(pos);
  if (aiming) {
    const name = prompt('Назва цілі', 'Ціль');
    if (name) addTarget(name, pos);
    aiming = false; $('pickTarget').classList.remove('on'); return;
  }
  if (adding) {
    const name = prompt('Назва точки', 'Пусковий рубіж');
    if (name) {
      const p = {id:'c' + Date.now(), name, lat:e.lngLat.lat, lon:e.lngLat.lng, group:'Власна точка', types:'', custom:true};
      S.custom.push(p); pick(p.id);
    }
    adding = false; $('addPoint').classList.remove('on'); return;
  }
  const near = points().map(p => { const q = map.project([p.lon, p.lat]); return [Math.hypot(q.x-e.point.x, q.y-e.point.y), p.id]; })
    .sort((a, b) => a[0]-b[0])[0];
  if (near[0] < 14) return pick(near[1]);
  const i = cityAt(e.point);
  if (i >= 0) cityTarget(i);
});

function setPreset() {
  const [a, b] = S.preset.split(':');
  stage.style.setProperty('--ar', a/b);
  stage.classList.toggle('story', S.preset === '9:16');
}
function setLogo() {
  logoImg = null;
  if (S.logo) { const i = new Image(); i.onload = () => logoImg = i; i.src = S.logo; }
}
const fields = ['title','sub','date','clean','pipMode','preset','legend','logoAlpha','logoScale'];
fields.forEach(k => $(k).oninput = () => { S[k] = k.startsWith('logo') ? +$(k).value : $(k).value; if (k === 'preset') { setPreset(); layoutPip(); } });
function apply(data) {
  S = {...blank(), ...data}; selected = null; draft = null; si = ti = -1;
  fields.forEach(k => $(k).value = S[k]);
  setPreset(); setLogo(); map.jumpTo(S.view); refresh(); lists(); $('pipOn').checked = S.pip; layoutPip();
}
const snapshot = () => JSON.stringify({...S, view:{center:map.getCenter().toArray(), zoom:map.getZoom()}});

$('showSafe').onchange = e => $('safe').hidden = !e.target.checked;
$('onlyActive').onchange = refresh;
$('addPoint').onclick = e => { adding = !adding; e.target.classList.toggle('on', adding); };
$('edState').onchange = e => { mark(selected).state = e.target.value; refresh(); };
$('edEvent').oninput = e => mark(selected).event = e.target.value;
$('edTypes').oninput = e => find(selected).types = e.target.value;
$('edDelete').onclick = () => {
  S.custom = S.custom.filter(p => p.id !== selected);
  S.routes = S.routes.filter(r => r.from !== selected && r.to !== selected);
  delete S.marks[selected]; selected = null; refresh();
};
$('plane').replaceChildren(...Object.keys(planes).map(t => new Option(t)));
$('addRoute').onclick = () => {
  const from = $('from').value, to = $('to').value;
  if (from === to) return say('Оберіть дві різні точки.');
  S.routes.push({from, to, type:$('plane').value, count:Math.max(1, +$('count').value || 1), bend:+$('bend').value});
  if (mark(from).state === 'off') mark(from).state = 'active';
  if (mark(to).state === 'off') mark(to).state = 'target';
  refresh();
};
$('logo').onchange = e => {
  const r = new FileReader();
  r.onload = () => { S.logo = r.result; setLogo(); };
  if (e.target.files[0]) r.readAsDataURL(e.target.files[0]);
};
async function loadFront(get, quiet) {
  try { const data = await get(); const apply = () => setFront(data); map.loaded() ? apply() : map.once('idle', apply); say('Шар фронту завантажено.'); }
  catch { if (!quiet) say('Не вдалося прочитати GeoJSON. Перевірте файл, URL і дозвіл CORS.'); }
}
$('geoFile').onchange = e => loadFront(async () => JSON.parse(await e.target.files[0].text()));
$('geoUrl').onchange = e => loadFront(async () => { const r = await fetch(e.target.value); if (!r.ok) throw r; return r.json(); });

$('save').onclick = () => {
  try { localStorage.setItem('airmap', snapshot()); say('Збережено в браузері.'); }
  catch { say('Браузер не дав зберегти. Завантажте JSON.'); }
};
$('load').onclick = () => {
  const s = localStorage.getItem('airmap');
  s ? apply(JSON.parse(s)) : say('Збереженого проєкту ще немає.');
};
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('download').onclick = () => download(new Blob([snapshot()], {type:'application/json'}), 'airmap.json');
$('open').onchange = async e => {
  try { apply(JSON.parse(await e.target.files[0].text())); say('Проєкт відкрито.'); }
  catch { say('Це не файл проєкту JSON.'); }
  e.target.value = '';
};
$('png').onclick = async () => {
  let [, W, H] = PRESETS[S.preset];
  if (S.preset === '16:9') { W = +$('res').value; H = W*9/16; }
  const ratio = W / stage.clientWidth;
  $('png').disabled = true; say('Готую PNG…');
  try {
    await document.fonts.ready;
    if (gOn) showGoogle(false);
    map.setPixelRatio(ratio);
    if (S.pip) { pip.setPixelRatio(ratio); await new Promise(done => { pip.once('idle', done); pip.triggerRepaint(); setTimeout(done, 15000); }); }
    await new Promise(done => { map.once('idle', done); map.triggerRepaint(); setTimeout(done, 15000); });
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const c = out.getContext('2d');
    c.drawImage(map.getCanvas(), 0, 0, W, H);
    render(c, ratio, true);
    const blob = await new Promise(done => out.toBlob(done, 'image/png'));
    download(blob, `airmap-${S.preset.replace(':','x')}.png`); say(`PNG ${W}×${H} збережено.`);
  } catch (err) { say('Помилка експорту: ' + err.message); }
  map.setPixelRatio(devicePixelRatio); pip?.setPixelRatio(devicePixelRatio); showGoogle(gOn); $('png').disabled = false;
};
const toggle = () => document.body.classList.toggle('clean');
$('toggle').onclick = toggle;
new ResizeObserver(() => { map.resize(); layoutPip(); }).observe(stage);

/* ---------- удари, цілі, мінікарта ---------- */
let draft = null, si = -1, ti = -1, aiming = false, pip = null;
const form = () => ({type:$('weapon').value, count:Math.max(1, +$('units').value || 1), spread:+$('spread').value, label:$('badge').value.trim()});
function lists() {
  $('strikes').replaceChildren(...S.strikes.map((x, i) => {
    const b = el('button', `${x.count} × ${x.type}`, () => {
      si = si === i ? -1 : i;
      if (si === i) { $('weapon').value = x.type; $('units').value = x.count; $('spread').value = x.spread; $('badge').value = x.label; }
      lists();
    });
    b.classList.toggle('on', i === si); return b;
  }));
  $('targets').replaceChildren(...S.targets.map((t, i) => {
    const b = el('button', t.name, () => { ti = i; for (const k of ['power','radius','size']) $(k).value = t[k]; lists(); });
    b.classList.toggle('on', i === ti); return b;
  }));
}
function addTarget(name, pos) {
  S.targets.push({name, pos, power:+$('power').value, radius:+$('radius').value, size:+$('size').value});
  ti = S.targets.length-1; lists();
}
$('weapon').replaceChildren(...Object.keys(weapons).map(t => new Option(t)));
for (const id of ['weapon','units','spread','badge']) $(id).oninput = () => { if (si >= 0) { Object.assign(S.strikes[si], form()); lists(); } };
// вибраний маршрут: «Почати» перемальовує його точки
$('draw').onclick = () => { draft = []; say('Клікайте: пуск, повороти, ціль. Потім Enter.'); };
function finish() {
  if (!draft || draft.length < 2) return say('Потрібні щонайменше пуск і ціль.');
  if (si >= 0) S.strikes[si].pts = draft; else S.strikes.push({...form(), pts:draft});
  draft = null; si = -1; lists(); say('Маршрут додано.');
}
$('finish').onclick = finish;
$('undo').onclick = () => draft?.pop();
$('delStrike').onclick = () => { if (si >= 0) S.strikes.splice(si, 1); si = -1; lists(); };
$('city').replaceChildren(...cities.map((x, i) => [x[0], i]).slice().sort((a, b) => a[0].localeCompare(b[0], 'uk')).map(([n, i]) => new Option(n, i)));
$('addCity').onclick = () => { const [name, lat, lon] = cities[$('city').value]; addTarget(name, [lon, lat]); };
$('pickTarget').onclick = e => { aiming = !aiming; e.target.classList.toggle('on', aiming); };
for (const k of ['power','radius','size']) $(k).oninput = () => {
  if (k === 'power') $('size').value = 12 + 2*$('power').value;
  const t = S.targets[ti]; if (t) { t[k] = +$(k).value; t.size = +$('size').value; }
};
$('delTarget').onclick = () => { if (ti >= 0) S.targets.splice(ti, 1); ti = -1; lists(); };

function layoutPip() {
  const box = $('pip'); box.hidden = !S.pip || S.clean === 'base';
  if (!S.pip) return;
  const W = stage.clientWidth, H = stage.clientHeight, r = pipRect(W, H);
  Object.assign(box.style, {left:r.x+'px', top:r.y+'px', width:r.w+'px', height:r.h+'px'});
  let bounds = S.pipMode === 'all' ? [[28, 42], [138, 71]] : [[28, 43], [52, 70]], fit = {padding:4};
  if (S.pipMode === 'auto') {
    const used = airfields.filter(f => S.marks[f.id]?.state === 'active' || S.routes.some(x => x.from === f.id || x.to === f.id));
    if (used.length) {
      const b = new maplibregl.LngLatBounds(); used.forEach(f => b.extend([f.lon, f.lat]));
      bounds = b; fit = {padding:Math.min(36, r.h/5), maxZoom:4};
    }
  }
  if (!pip) {
    const style = structuredClone(map.getStyle());
    style.layers = style.layers.filter(l => ['bg','water','countries'].includes(l.id));
    style.sources = {omt:style.sources.omt}; delete style.sprite;
    style.layers.forEach(l => delete l.layout);
    pip = new maplibregl.Map({container:box, style, bounds, fitBoundsOptions:fit, interactive:false, attributionControl:false, preserveDrawingBuffer:true, maxCanvasSize:[4096,4096]});
  } else { pip.resize(); pip.fitBounds(bounds, {...fit, animate:false}); }
}
for (const id of ['clean','pipMode']) { const set = $(id).oninput; $(id).oninput = () => { set(); layoutPip(); }; }
$('pipOn').onchange = e => { S.pip = e.target.checked; if (map.isStyleLoaded() || pip) layoutPip(); else map.once('idle', layoutPip); };
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-go]').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('[data-tab]').forEach(x => x.hidden = x.dataset.tab !== b.dataset.go);
});
map.once('load', () => {
  layoutPip();
  loadFront(async () => { const r = await fetch('./frontline.geojson'); if (!r.ok) throw r; return r.json(); }, true);
});

/* ---------- перетягування, кліки по містах, клавіші ---------- */
let drag = null, swallow = false;
function cityAt(p) {
  return cities.findIndex(([, lat, lon]) => { const q = map.project([lon, lat]); return Math.hypot(p.x - q.x - Math.max(0, Math.min(30, p.x - q.x)), p.y - q.y) <= 18; });
}
function cityTarget(i) {
  const [name, lat, lon] = cities[i], found = S.targets.findIndex(t => t.name === name);
  if (found < 0) addTarget(name, [lon, lat]);
  else { ti = found; for (const k of ['power','radius','size']) $(k).value = S.targets[ti][k]; lists(); }
  document.querySelector('[data-go="target"]').click();
}
function hitAt(p) {
  const {s, nodes, mids} = handles(), near = q => Math.hypot(p.x-q.x, p.y-q.y) < 9;
  let i = nodes.findIndex(near);
  if (i >= 0) return {s, node:i};
  i = mids.findIndex(near);
  if (i >= 0) return {s, mid:i};
  for (const [r, b] of [...boxes].reverse()) if (p.x >= b.x && p.x <= b.x+b.w && p.y >= b.y && p.y <= b.y+b.h) {
    const q = map.project(r.pts[0]), [x, y] = r.labelOffset || [24, -28], u = stage.clientWidth / PRESETS[S.preset][0];
    return {s:r, badge:true, from:{x:p.x, y:p.y, ox:x, oy:y, u}, q};
  }
}
function down(e) {
  swallow = false;
  if (draft || e.originalEvent.button > 0 || e.originalEvent.altKey) return;
  const h = hitAt(e.point);
  if (!h) return;
  e.preventDefault(); map.dragPan.disable(); swallow = true;
  if (h.mid !== undefined) { h.node = h.mid+1; h.s.pts.splice(h.node, 0, map.unproject(handles().mids[h.mid]).toArray()); }
  drag = h;
}
function move(e) {
  if (!drag) { map.getCanvas().style.cursor = hitAt(e.point) ? 'grab' : ''; return; }
  map.getCanvas().style.cursor = 'grabbing';
  if (drag.badge) { const f = drag.from; drag.s.labelOffset = [f.ox + (e.point.x-f.x)/f.u, f.oy + (e.point.y-f.y)/f.u]; }
  else drag.s.pts[drag.node] = e.lngLat.toArray();
}
map.on('mousedown', down); map.on('touchstart', down); map.on('mousemove', move); map.on('touchmove', move);
for (const t of ['mouseup','touchend','touchcancel']) addEventListener(t, () => { if (drag) map.dragPan.enable(); drag = null; });
map.on('contextmenu', e => {
  const h = hitAt(e.point);
  if (h?.node !== undefined && h.s.pts.length > 2) h.s.pts.splice(h.node, 1);
});
addEventListener('keydown', e => {
  if ($('ai').open || e.ctrlKey || e.metaKey || e.target.matches('input,textarea,select')) return;
  const tab = ['1','2','3','4'].indexOf(e.key);
  if (tab >= 0) document.querySelectorAll('[data-go]')[tab].click();
  else if (e.code === 'KeyH') toggle();
  else if (draft && (e.key === 'Enter' || e.code === 'Space')) { e.preventDefault(); document.activeElement.blur(); finish(); }
  else if (e.key === 'Escape') { draft = null; si = ti = -1; lists(); }
});

/* ---------- імпорт сценарію від ШІ ---------- */
const aiPrompt = () => `Перетвори наведені нижче зведення Повітряних Сил ЗСУ на JSON для карти-інфографіки. Поверни лише JSON без пояснень.
{"title":"...","date":"...","strikes":[{"type":"...","count":4,"spread":1,"label":"ПУ ОТРК «Іскандер-М»\\nБР 9М723 ×4","airfieldId":null,"pts":[[lon,lat],[lon,lat]]}],"targets":[{"name":"Київ","mentions":2,"pos":[lon,lat]}]}
Правила:
- Використовуй лише те, що є в тексті. Не вигадуй кількості, засоби чи цілі.
- type: точно один із: ${Object.keys(weapons).map(x => `"${x}"`).join('; ')}.
- pts: [довгота, широта], 2-6 точок: район пуску, проміжні області, ціль. Траєкторії схематичні. Якщо напрямок не названо, не додавай маршрут і напиши кількість лише в title.
- spread: 1 для балістики та одиночних пусків, 3-6 для залпів крилатих ракет і хвиль БпЛА.
- airfieldId: тільки якщо аеродром названо в тексті, інакше null. Значення: ${airfields.map(f => `${f.id}=${f.name}`).join(', ')}.
- targets: лише названі в тексті міста; mentions: кількість згадок.
- Не включай позиції ППО та відомості про військові об'єкти України.
Зведення:
`;
const isPos = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 85;
const int = (v, lo, hi) => Math.max(lo, Math.min(hi, parseInt(v) || lo));
function importAiScenario(jsonText) {
  const t = jsonText.replace(/```(?:json)?/gi, '');
  const data = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  const list = v => Array.isArray(v) ? v.filter(Boolean) : [];
  const names = Object.keys(weapons), append = $('aiAppend').checked;
  const strikes = list(data.strikes).map(x => ({
    type:weapons[x.type] ? x.type : names.find(n => weapons[n].key.test(x.type)), count:int(x.count, 1, 9999), spread:int(x.spread, 1, 8),
    label:String(x.label || ''), pts:list(x.pts).filter(isPos), airfieldId:x.airfieldId
  })).filter(x => x.type && x.pts.length > 1);
  const targets = list(data.targets).map(x => {
    const city = cities.find(c => c[0] === x.name), pos = city ? [city[2], city[1]] : x.pos, power = int(3 + 2*int(x.mentions, 1, 9), 1, 10);
    return {name:String(x.name), pos, power, radius:20 + 2*power, size:12 + 2*power};
  }).filter(x => isPos(x.pos));
  if (!strikes.length && !targets.length) throw new Error('немає придатних ударів чи цілей');
  if (!append) { S.strikes = []; S.targets = []; S.legend = ''; }
  strikes.forEach((x, i) => {
    const a = -.8 + i*2*Math.PI/Math.max(5, strikes.length);
    x.labelOffset = [Math.round(70*Math.cos(a)), Math.round(55*Math.sin(a))];
    if (airfields.some(f => f.id === x.airfieldId)) mark(x.airfieldId).state = 'active';
    S.strikes.push(x);
  });
  for (const x of targets) { const old = S.targets.findIndex(o => o.name === x.name); old < 0 ? S.targets.push(x) : S.targets[old] = x; }
  for (const k of ['title','date']) if (data[k]) $(k).value = S[k] = String(data[k]);
  si = ti = -1; draft = null; refresh(); lists(); layoutPip();
  const skipped = list(data.strikes).length - strikes.length + list(data.targets).length - targets.length;
  return `Додано маршрутів: ${strikes.length}, цілей: ${targets.length}, пропущено записів: ${skipped}.`;
}
document.querySelectorAll('.ai-open').forEach(b => b.onclick = () => { $('aiStatus').textContent = ''; $('ai').showModal(); });
$('aiClose').onclick = () => $('ai').close();
$('aiCopy').onclick = async () => {
  try { await navigator.clipboard.writeText(aiPrompt()); $('aiStatus').textContent = 'Промт скопійовано. Вставте його в чат ШІ разом зі зведеннями.'; }
  catch { $('aiText').value = aiPrompt(); $('aiText').select(); $('aiStatus').textContent = 'Скопіюйте виділений текст вручну.'; }
};
$('aiApply').onclick = () => {
  try { $('aiStatus').textContent = importAiScenario($('aiText').value); }
  catch (err) { $('aiStatus').textContent = 'Не вдалося імпортувати: ' + err.message; }
};

// завантажити потрібні накреслення з кирилицею для canvas
['800 20px "Exo 2"','700 16px "Exo 2"','400 12px "Noto Sans"','500 12px "IBM Plex Mono"','600 12px "IBM Plex Mono"']
  .forEach(f => document.fonts.load(f, 'Аі×1'));
apply(S);
requestAnimationFrame(frame);
