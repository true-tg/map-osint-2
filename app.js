import {airfields, cities, planes, weapons} from './airfields.js';

const $ = id => document.getElementById(id);
const stage = $('stage'), overlay = $('overlay'), say = t => $('status').textContent = t;
const CREDIT = 'Картографічні дані: © учасники OpenStreetMap, ліцензія ODbL | Векторні тайли й стиль мапи: © OpenMapTiles (CC BY 4.0), хостинг OpenFreeMap | Межі областей, районів і громад: © OCHA HDX (CC BY-IGO); межі Києва, Коцюбинського і Славутича: © учасники OpenStreetMap (ODbL) | Шрифти: Exo 2, IBM Plex Mono, Noto Sans (SIL Open Font License 1.1) | Рельєф: Mapzen Terrain Tiles';
const PRESETS = {'16:9':[1280,2560,1440], '4:5':[720,2160,2700], '9:16':[720,2160,3840]}; // базова ширина, PNG
const blank = () => ({title:'Масована атака на Україну', sub:'', date:'', clean:'off', pip:false, strikes:[], targets:[], preset:'16:9', marks:{}, custom:[], routes:[], legend:'', logo:'', logoAlpha:.8, logoScale:1, view:{center:[41,52], zoom:3.8}});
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
  const c = k.getContext('2d'); c.strokeStyle = '#7a2626'; c.lineWidth = 1.5;
  c.beginPath(); for (const o of [-10, 0, 10]) { c.moveTo(o, 10); c.lineTo(o+10, 0); } c.stroke();
  return c.getImageData(0, 0, 10, 10);
}
function setFront(data) {
  if (map.getSource('front')) return map.getSource('front').setData(data);
  map.addImage('hatch', hatch());
  map.addSource('front', {type:'geojson', data});
  map.addLayer({id:'front-fill', type:'fill', source:'front', paint:{'fill-color':'rgba(165,38,38,0.22)'}}, 'regions');
  map.addLayer({id:'front-hatch', type:'fill', source:'front', paint:{'fill-pattern':'hatch'}}, 'regions');
  map.addLayer({id:'front-line', type:'line', source:'front', paint:{'line-color':'#b83232', 'line-width':1.5}});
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
function legendRows() {
  const row = (name, n) => {
    const w = Object.values(weapons).find(w => w.key.test(name)), p = Object.keys(planes).find(t => name.includes(t));
    return {n, name, shape:w?.shape || planes[p], color:w?.color || '#fff'};
  };
  if (S.legend.trim()) return S.legend.trim().split('\n').map(l => { const m = l.match(/^(\d+)\s*[×xх]?\s*(.*)$/); return m ? row(m[2], m[1]) : row(l, ''); });
  const sum = {};
  [...S.strikes.map(x => [x.type, x.count]), ...S.routes.map(x => [x.type, x.count])].forEach(([t, n]) => sum[t] = (sum[t] || 0) + n);
  return Object.entries(sum).map(([t, n]) => row(t, n));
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
  if (s.pts.length < 2) return;
  const path = smooth(s.pts.map(p => map.project(p))), last = path.length-1, w = weapons[s.type];
  const heading = i => { const a = path[Math.max(0, i-1)], b = path[Math.min(last, i+1)]; return Math.atan2(b.y-a.y, b.x-a.x); };
  c.strokeStyle = w.color; c.lineCap = 'butt';
  for (let k = 0; k < s.spread; k++) {
    const off = (k - (s.spread-1)/2) * 7*u;
    const pts = path.map((p, i) => { const d = off * Math.sin(Math.PI*i/last), h = heading(i); return {x:p.x - Math.sin(h)*d, y:p.y + Math.cos(h)*d}; });
    c.lineWidth = (active ? w.width+2 : w.width) * u;
    for (let i = 0; i < last; i++) {
      c.globalAlpha = .08 + .92*i/last;
      c.beginPath(); c.moveTo(pts[i].x, pts[i].y); c.lineTo(pts[i+1].x, pts[i+1].y); c.stroke();
    }
  }
  c.globalAlpha = 1; c.lineCap = 'round';
  const i = Math.round(last*.15), h = heading(i), n = Math.min(s.count, 8);
  for (let k = 0; k < n; k++) {
    const d = (k - (n-1)/2) * 14*u;
    shape(c, w.shape, '#fff', path[i].x - Math.sin(h)*d, path[i].y + Math.cos(h)*d, 18*u, h + Math.PI/2);
  }
  if (s.label && !mute) {
    c.font = `600 ${11*u}px "IBM Plex Mono"`;
    const x = path[0].x, y = path[0].y, width = c.measureText(s.label).width + 14*u;
    c.fillStyle = 'rgba(20,23,27,.85)'; c.fillRect(x, y+6*u, width, 20*u);
    c.fillStyle = w.color; c.fillRect(x, y+6*u, 2*u, 20*u);
    text(c, s.label, x+8*u, y+20*u, c.font, '#fff');
  }
}
function drawTarget(c, t, u, active) {
  const {x, y} = map.project(t.pos), R = t.radius*u, a = .25 + t.power*.065;
  for (const [k, rgb, al] of [[1, '200,30,30', .6], [.6, '255,90,30', .75], [.25, '255,200,120', 1]]) {
    const g = c.createRadialGradient(x, y, 0, x, y, R*k);
    g.addColorStop(0, `rgba(${rgb},${a*al})`); g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g; c.beginPath(); c.arc(x, y, R*k, 0, 7); c.fill();
  }
  if (active) { c.strokeStyle = '#fff8'; c.lineWidth = u; c.beginPath(); c.arc(x, y, R, 0, 7); c.stroke(); }
  text(c, t.name, x + 6*u, y - 4*u, `800 ${t.size*u}px "Exo 2"`, '#fff');
}
function pipRect(W, H) {
  const story = S.preset === '9:16', w = W*.32, h = w*.58;
  return {x:W*(story ? .94 : .95) - w, y:H*(story ? .8 : .95) - h, w, h};
}
function drawPip(c, W, H, u, exporting) {
  const r = pipRect(W, H);
  if (exporting) c.drawImage(pip.getCanvas(), r.x, r.y, r.w, r.h);
  c.save(); c.beginPath(); c.rect(r.x, r.y, r.w, r.h); c.clip();
  const at = (lon, lat) => { const p = pip.project([lon, lat]); return {x:p.x + r.x, y:p.y + r.y}; };
  for (const f of airfields.filter(f => f.group === 'Стратегічна')) {
    const p = at(f.lon, f.lat);
    c.fillStyle = '#e53935'; c.fillRect(p.x-3*u, p.y-3*u, 6*u, 6*u);
    text(c, f.name, p.x+5*u, p.y+3*u, `500 ${9*u}px "Noto Sans"`, '#fff');
  }
  for (const route of S.routes) {
    const a = find(route.from), b = find(route.to);
    if (a?.group !== 'Стратегічна' || !b) continue;
    const p = at(a.lon, a.lat), q = at(b.lon, b.lat), h = Math.atan2(q.y-p.y, q.x-p.x);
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

  const rows = legendRows();
  if (rows.length && !mute) {
    const w = 290*u, h = (rows.length*34 + 16)*u, yy = cardBottom - h;
    c.save(); c.beginPath(); c.roundRect(mx, yy, w, h, 8*u); c.clip();
    c.filter = `blur(${6*u*ratio}px)`; c.drawImage(map.getCanvas(), 0, 0, W, H); c.filter = 'none';
    c.fillStyle = 'rgba(20,23,27,0.78)'; c.fillRect(mx, yy, w, h); c.restore();
    c.strokeStyle = 'rgba(255,255,255,0.12)'; c.lineWidth = u; c.beginPath(); c.roundRect(mx, yy, w, h, 8*u); c.stroke();
    rows.forEach((r, i) => {
      const ry = yy + (25 + i*34)*u;
      if (r.shape) shape(c, r.shape, r.color, mx + 24*u, ry, 28*u);
      text(c, String(r.n), mx + 46*u, ry + 6*u, `600 ${18*u}px "IBM Plex Mono"`, r.color);
      text(c, r.name, mx + 92*u, ry + 4*u, `500 ${10*u}px "Noto Sans"`, '#fff');
    });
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
    S.targets.forEach((t, i) => drawTarget(c, t, u, !exporting && i === ti));
    S.routes.forEach(r => drawRoute(c, r, u));
    S.strikes.forEach((x, i) => drawStrike(c, x, u, !exporting && i === si));
    points().forEach(p => drawPoint(c, p, u, time));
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
  const pos = [e.lngLat.lng, e.lngLat.lat];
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
  if (near[0] < 14) pick(near[1]);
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
const fields = ['title','sub','date','clean','preset','legend','logoAlpha','logoScale'];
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
addEventListener('keydown', e => { if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.target.matches('input,textarea,select')) toggle(); });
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
addEventListener('keydown', e => { if (!draft) return; if (e.key === 'Enter') { e.preventDefault(); finish(); } if (e.key === 'Escape') draft = null; });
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
  const bounds = [[28, 42], [136, 70]];
  if (!pip) {
    const style = structuredClone(map.getStyle());
    style.layers = style.layers.filter(l => ['bg','water','countries'].includes(l.id));
    style.sources = {omt:style.sources.omt}; delete style.sprite;
    style.layers.forEach(l => delete l.layout);
    pip = new maplibregl.Map({container:box, style, bounds, interactive:false, attributionControl:false, preserveDrawingBuffer:true, maxCanvasSize:[4096,4096]});
  } else { pip.resize(); pip.fitBounds(bounds, {animate:false}); }
}
const clean = $('clean').oninput;
$('clean').oninput = () => { clean(); layoutPip(); };
$('pipOn').onchange = e => { S.pip = e.target.checked; if (map.isStyleLoaded() || pip) layoutPip(); else map.once('idle', layoutPip); };
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-go]').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('[data-tab]').forEach(x => x.hidden = x.dataset.tab !== b.dataset.go);
});
map.once('load', () => {
  layoutPip();
  loadFront(async () => { const r = await fetch('./frontline.geojson'); if (!r.ok) throw r; return r.json(); }, true);
});

// завантажити потрібні накреслення з кирилицею для canvas
['800 20px "Exo 2"','700 16px "Exo 2"','400 12px "Noto Sans"','500 12px "IBM Plex Mono"','600 12px "IBM Plex Mono"']
  .forEach(f => document.fonts.load(f, 'Аі×1'));
apply(S);
requestAnimationFrame(frame);
