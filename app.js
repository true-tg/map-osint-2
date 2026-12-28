import {airfields, cities, planes} from './airfields.js';

const $ = id => document.getElementById(id);
const stage = $('stage'), overlay = $('overlay'), say = t => $('status').textContent = t;
const CREDIT = 'Картографічні дані: © учасники OpenStreetMap, ліцензія ODbL | Векторні тайли й стиль мапи: © OpenMapTiles (CC BY 4.0), хостинг OpenFreeMap | Межі областей, районів і громад: © OCHA HDX (CC BY-IGO); межі Києва, Коцюбинського і Славутича: © учасники OpenStreetMap (ODbL) | Шрифти: Exo 2, IBM Plex Mono, Noto Sans (SIL Open Font License 1.1) | Рельєф: Mapzen Terrain Tiles';
const PRESETS = {'16:9':[1280,2560,1440], '4:5':[720,2160,2700], '9:16':[720,2160,3840]}; // базова ширина, PNG
const blank = () => ({title:'Активність стратегічної авіації РФ', sub:'', preset:'16:9', marks:{}, custom:[], routes:[], legend:'', logo:'', logoAlpha:.8, logoScale:1, view:{center:[41,52], zoom:3.8}});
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
    {id:'bg', type:'background', paint:{'background-color':'#14171a'}},
    {id:'hill', type:'hillshade', source:'dem', paint:{'hillshade-exaggeration':.25, 'hillshade-shadow-color':'#000', 'hillshade-highlight-color':'#343a41', 'hillshade-accent-color':'#14171a'}},
    {id:'water', type:'fill', source:'omt', 'source-layer':'water', paint:{'fill-color':'#0d1013'}},
    {id:'rivers', type:'line', source:'omt', 'source-layer':'waterway', paint:{'line-color':'#0d1013', 'line-width':1}},
    line('regions', 4, '#282c32', .8), line('countries', 2, '#4a5058', 1.2)
  ]}});

function setFront(data) {
  front = data;
  if (!map.getSource('front')) {
    map.addSource('front', {type:'geojson', data});
    map.addLayer({id:'front-fill', type:'fill', source:'front', paint:{'fill-color':'rgba(155,38,38,0.28)'}}, 'regions');
    map.addLayer({id:'front-line', type:'line', source:'front', paint:{'line-color':'#8c2d2d', 'line-width':1}});
  } else map.getSource('front').setData(data);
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
function text(c, str, x, y, font, color) {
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
  if (S.legend.trim()) return S.legend.trim().split('\n').map(label => ({label, type:Object.keys(planes).find(t => label.includes(t))}));
  const sum = {};
  S.routes.forEach(r => sum[r.type] = (sum[r.type] || 0) + r.count);
  return Object.entries(sum).map(([type, n]) => ({type, label:`${n} × ${type}`}));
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

  c.font = `400 ${8*u}px "Noto Sans"`;
  const credit = wrap(c, CREDIT, Math.min(W - 2*mx, 560*u));
  let cy = bottom - (credit.length-1)*11*u;
  const cardBottom = cy - 16*u;
  if (exporting || !gOn) credit.forEach((l, i) => text(c, l, mx, cy + i*11*u, `400 ${8*u}px "Noto Sans"`, '#9aa1a9'));

  const rows = legendRows();
  if (rows.length) {
    const w = 210*u, h = (rows.length*34 + 16)*u, yy = cardBottom - h;
    c.save(); c.beginPath(); c.roundRect(mx, yy, w, h, 8*u); c.clip();
    c.filter = `blur(${6*u*ratio}px)`; c.drawImage(map.getCanvas(), 0, 0, W, H); c.filter = 'none';
    c.fillStyle = 'rgba(20,23,27,0.78)'; c.fillRect(mx, yy, w, h); c.restore();
    c.strokeStyle = 'rgba(255,255,255,0.12)'; c.lineWidth = u; c.beginPath(); c.roundRect(mx, yy, w, h, 8*u); c.stroke();
    rows.forEach((r, i) => {
      const ry = yy + (25 + i*34)*u;
      if (r.type) plane(c, r.type, mx + 28*u, ry, 28*u);
      text(c, r.label, mx + 54*u, ry + 5*u, `600 ${14*u}px "IBM Plex Mono"`, '#fff');
    });
  }
  const lw = 130*u*S.logoScale;
  if (logoImg) {
    const lh = lw * logoImg.height / logoImg.width;
    c.globalAlpha = S.logoAlpha; c.drawImage(logoImg, W-mx-lw, bottom-lh, lw, lh); c.globalAlpha = 1;
  } else if (!exporting) {
    c.strokeStyle = '#ffffff40'; c.setLineDash([4,4]); c.strokeRect(W-mx-100*u, bottom-40*u, 100*u, 40*u); c.setLineDash([]);
    text(c, 'Логотип', W-mx-72*u, bottom-16*u, `400 ${11*u}px "Noto Sans"`, '#9aa1a9');
  }
}
function render(c, ratio, exporting, time = 500) {
  const W = stage.clientWidth, H = stage.clientHeight, u = W / PRESETS[S.preset][0];
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.lineCap = 'round';
  for (const [name, lat, lon] of gOn && !exporting ? [] : cities) {
    const {x, y} = map.project([lon, lat]);
    text(c, name, x + 4*u, y + 4*u, `400 ${11*u}px "Noto Sans"`, '#9aa1a9');
    c.fillStyle = '#9aa1a9'; c.fillRect(x-1, y-1, 2, 2);
  }
  S.routes.forEach(r => drawRoute(c, r, u));
  points().forEach(p => drawPoint(c, p, u, time));
  drawHud(c, W, H, u, ratio, exporting);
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
const fields = ['title','sub','preset','legend','logoAlpha','logoScale'];
fields.forEach(k => $(k).oninput = () => { S[k] = k.startsWith('logo') ? +$(k).value : $(k).value; if (k === 'preset') setPreset(); });
function apply(data) {
  S = {...blank(), ...data}; selected = null;
  fields.forEach(k => $(k).value = S[k]);
  setPreset(); setLogo(); map.jumpTo(S.view); refresh();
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
async function loadFront(get) {
  try { const data = await get(); const apply = () => setFront(data); map.loaded() ? apply() : map.once('idle', apply); say('Шар фронту завантажено.'); }
  catch { say('Не вдалося прочитати GeoJSON. Перевірте файл, URL і дозвіл CORS.'); }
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
  const [, W, H] = PRESETS[S.preset], ratio = W / stage.clientWidth;
  $('png').disabled = true; say('Готую PNG…');
  try {
    await document.fonts.ready;
    if (gOn) showGoogle(false);
    map.setPixelRatio(ratio);
    await new Promise(done => { map.once('idle', done); map.triggerRepaint(); setTimeout(done, 15000); });
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const c = out.getContext('2d');
    c.drawImage(map.getCanvas(), 0, 0, W, H);
    render(c, ratio, true);
    const blob = await new Promise(done => out.toBlob(done, 'image/png'));
    download(blob, `airmap-${S.preset.replace(':','x')}.png`); say(`PNG ${W}×${H} збережено.`);
  } catch (err) { say('Помилка експорту: ' + err.message); }
  map.setPixelRatio(devicePixelRatio); showGoogle(gOn); $('png').disabled = false;
};
const toggle = () => document.body.classList.toggle('clean');
$('toggle').onclick = toggle;
addEventListener('keydown', e => { if (e.code === 'KeyH' && !e.ctrlKey && !e.metaKey && !e.target.matches('input,textarea,select')) toggle(); });
new ResizeObserver(() => map.resize()).observe(stage);

// завантажити потрібні накреслення з кирилицею для canvas
['800 20px "Exo 2"','700 16px "Exo 2"','400 12px "Noto Sans"','500 12px "IBM Plex Mono"','600 12px "IBM Plex Mono"']
  .forEach(f => document.fonts.load(f, 'Аі×1'));
apply(S);
requestAnimationFrame(frame);
