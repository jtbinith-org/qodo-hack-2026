// heap look for the Day 1 renderer: 3 hard toon light bands + boiling ink outline,
// recoloured to the heap palette (charcoal ink on soft white). Photos are the only colour.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

export const INK = '#382A2B', PAPER = '#F6F3F2', MID = '#8C7B7C', BODY = '#ECE6E4', SCREEN_OFF = '#2E2324';
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const ease = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
export const easeOutBack = (x) => { x = clamp01(x); const c = 1.9; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; };
export const spring = (t, freq, damp) => (t < 0 ? 0 : Math.exp(-damp * t) * Math.sin(freq * t));
export const lerp = THREE.MathUtils.lerp;
export function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

// ---- stage: renderer, camera, light, floor that only shows shadows ----
export function stage({ W, H, fov = 30 }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(W, H); renderer.setPixelRatio(1); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.localClippingEnabled = true;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(PAPER);
  const camera = new THREE.PerspectiveCamera(fov, W / H, 0.1, 100);
  scene.add(new THREE.HemisphereLight('#ffffff', '#a8999a', 1.45));
  const key = new THREE.DirectionalLight('#ffffff', 2.1); key.position.set(-4, 8, 6); key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7 }); key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 6; scene.add(key);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.ShadowMaterial({ color: INK, opacity: 0.2 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);
  return { renderer, scene, camera, key, ground };
}

// ---- toon + ink ----
const NOISE = `float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }`;
function bands(levels) { const t = new THREE.DataTexture(new Uint8Array(levels), levels.length, 1, THREE.RedFormat); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; }
const BANDS = bands([110, 190, 255]);
export const CLIP = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.03)];   // hides anything that has fallen below the floor
export const toon = (c) => new THREE.MeshToonMaterial({ color: c, gradientMap: BANDS, clippingPlanes: CLIP });
export const outlines = [];
export function outline(geo, width = 0.022, boil = 1) {
  const flat = new THREE.BufferGeometry(); flat.setAttribute('position', geo.attributes.position.clone()); if (geo.index) flat.setIndex(geo.index.clone());
  const hull = mergeVertices(flat, 1e-4); hull.computeVertexNormals();
  const m = new THREE.ShaderMaterial({ uniforms: { c: { value: new THREE.Color(INK) }, w: { value: width }, t: { value: 0 }, boil: { value: boil }, floorY: { value: -0.03 } }, side: THREE.BackSide,
    vertexShader: NOISE + `uniform float w,t,boil; varying float wy; void main(){ float st = floor(t*8.); float j = boil*(hash(position.xy*7.+st)-.5)*.55;
      vec4 wp = modelMatrix*vec4(position+normal*(w*(1.+j)),1.); wy = wp.y;
      vec4 clip = projectionMatrix*viewMatrix*wp;
      vec2 sn = (projectionMatrix*vec4(normalize(normalMatrix*normal),0.)).xy; float l = length(sn);
      if (l > 1e-5) clip.xy += sn/l*vec2(projectionMatrix[0][0]/projectionMatrix[1][1],1.)*.004*(1.+j)*clip.w;
      clip.z += .0003*clip.w; gl_Position = clip; }`,
    fragmentShader: `uniform vec3 c; uniform float floorY; varying float wy; void main(){ if (wy < floorY) discard; gl_FragColor = vec4(c,1.); }` });
  outlines.push(m); return new THREE.Mesh(hull, m);
}
export function rbox(w, h, d, r = 0.06, seg = 6) {
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg), p = g.attributes.position, v = new THREE.Vector3(), hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const c = new THREE.Vector3(THREE.MathUtils.clamp(v.x, -hx, hx), THREE.MathUtils.clamp(v.y, -hy, hy), THREE.MathUtils.clamp(v.z, -hz, hz)); v.sub(c).normalize().multiplyScalar(r).add(c); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals(); return g;
}
export function inked(geo, mat, width) { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; m.add(outline(geo, width)); return m; }
export function tickOutlines(t) { outlines.forEach((m) => (m.uniforms.t.value = t)); }

// ---- heap glyphs (metaball SVG exports: polylines on a 164 box) → THREE.Shape ----
export async function glyphShape(url) {
  const txt = await (await fetch(url)).text(); const d = [...txt.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).join(' ');
  const subs = d.split('M').filter((s) => s.trim()).map((s) => { const n = s.replace(/[LZz]/g, ' ').trim().split(/[\s,]+/).map(Number); const pts = [];
    for (let i = 0; i + 1 < n.length; i += 2) pts.push(new THREE.Vector2((n[i] - 82) / 82, -(n[i + 1] - 82) / 82)); return pts; });
  subs.sort((a, b) => Math.abs(THREE.ShapeUtils.area(b)) - Math.abs(THREE.ShapeUtils.area(a)));
  const fix = (pts, cw) => (THREE.ShapeUtils.isClockWise(pts) === cw ? pts : pts.slice().reverse());
  const shape = new THREE.Shape(fix(subs[0], false)); subs.slice(1).forEach((h) => shape.holes.push(new THREE.Path(fix(h, true))));
  return shape;
}

// ---- flat-colour photos (the only colour in the scene) ----
const P = {
  bonfire: (g, w, h) => { g.fillStyle = '#1F2A44'; g.fillRect(0, 0, w, h); g.fillStyle = '#F6F3F2'; const r = rand(4); for (let i = 0; i < 26; i++) { g.beginPath(); g.arc(r() * w, r() * h * 0.55, 1.5 + r() * 2.5, 0, 7); g.fill(); }
    g.fillStyle = '#2B2320'; g.fillRect(0, h * 0.74, w, h); const cx = w / 2, by = h * 0.8;
    [['#D9472B', 0.34, 0.42], ['#F28C28', 0.26, 0.33], ['#FFC93C', 0.15, 0.2]].forEach(([c, ww, hh]) => { g.fillStyle = c; g.beginPath(); g.moveTo(cx - w * ww, by); g.quadraticCurveTo(cx - w * ww * 0.3, by - h * hh * 0.6, cx, by - h * hh); g.quadraticCurveTo(cx + w * ww * 0.3, by - h * hh * 0.6, cx + w * ww, by); g.fill(); });
    g.fillStyle = '#6B4A3A'; g.save(); g.translate(cx, by + 8); g.rotate(0.25); g.fillRect(-w * 0.32, -9, w * 0.64, 18); g.rotate(-0.5); g.fillRect(-w * 0.32, -9, w * 0.64, 18); g.restore(); },
  beach: (g, w, h) => { g.fillStyle = '#9ED8F0'; g.fillRect(0, 0, w, h); g.fillStyle = '#FFD166'; g.beginPath(); g.arc(w * 0.72, h * 0.24, w * 0.13, 0, 7); g.fill();
    g.fillStyle = '#2E86AB'; g.fillRect(0, h * 0.5, w, h * 0.2); g.fillStyle = '#F2D8A7'; g.beginPath(); g.moveTo(0, h * 0.66); g.quadraticCurveTo(w * 0.5, h * 0.6, w, h * 0.7); g.lineTo(w, h); g.lineTo(0, h); g.fill();
    g.fillStyle = '#E63946'; g.beginPath(); g.moveTo(w * 0.22, h * 0.62); g.arc(w * 0.22, h * 0.62, w * 0.17, Math.PI, 0); g.fill(); g.fillStyle = '#382A2B'; g.fillRect(w * 0.215, h * 0.62, 4, h * 0.14); },
  cake: (g, w, h) => { g.fillStyle = '#F7C6D0'; g.fillRect(0, 0, w, h); g.fillStyle = '#FFF6E8'; g.fillRect(w * 0.18, h * 0.5, w * 0.64, h * 0.3); g.fillStyle = '#E76F51'; g.fillRect(w * 0.18, h * 0.6, w * 0.64, h * 0.06);
    g.fillStyle = '#FFFFFF'; g.fillRect(w * 0.1, h * 0.8, w * 0.8, h * 0.03); for (let i = 0; i < 4; i++) { const x = w * (0.3 + i * 0.13); g.fillStyle = '#4D9DE0'; g.fillRect(x - 4, h * 0.38, 8, h * 0.12); g.fillStyle = '#FFC93C'; g.beginPath(); g.ellipse(x, h * 0.34, 7, 13, 0, 0, 7); g.fill(); } },
  dog: (g, w, h) => { g.fillStyle = '#A8D5BA'; g.fillRect(0, 0, w, h); const cx = w / 2, cy = h * 0.55;
    g.fillStyle = '#8B5A2B'; g.beginPath(); g.ellipse(cx - w * 0.25, cy - h * 0.06, w * 0.1, h * 0.17, 0.3, 0, 7); g.fill(); g.beginPath(); g.ellipse(cx + w * 0.25, cy - h * 0.06, w * 0.1, h * 0.17, -0.3, 0, 7); g.fill();
    g.fillStyle = '#D9A066'; g.beginPath(); g.ellipse(cx, cy, w * 0.24, h * 0.2, 0, 0, 7); g.fill(); g.fillStyle = '#F6E7D2'; g.beginPath(); g.ellipse(cx, cy + h * 0.08, w * 0.12, h * 0.09, 0, 0, 7); g.fill();
    g.fillStyle = '#382A2B'; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * w * 0.09, cy - h * 0.04, w * 0.025, 0, 7); g.fill(); } g.beginPath(); g.ellipse(cx, cy + h * 0.05, w * 0.045, h * 0.025, 0, 0, 7); g.fill(); },
  hills: (g, w, h) => { g.fillStyle = '#FBD38D'; g.fillRect(0, 0, w, h); g.fillStyle = '#F6F3F2'; g.beginPath(); g.arc(w * 0.3, h * 0.3, w * 0.1, 0, 7); g.fill();
    g.fillStyle = '#6A994E'; g.beginPath(); g.moveTo(0, h * 0.62); g.quadraticCurveTo(w * 0.35, h * 0.42, w * 0.7, h * 0.6); g.quadraticCurveTo(w * 0.9, h * 0.68, w, h * 0.58); g.lineTo(w, h); g.lineTo(0, h); g.fill();
    g.fillStyle = '#386641'; g.beginPath(); g.moveTo(0, h * 0.8); g.quadraticCurveTo(w * 0.6, h * 0.62, w, h * 0.78); g.lineTo(w, h); g.lineTo(0, h); g.fill(); },
  city: (g, w, h) => { g.fillStyle = '#263238'; g.fillRect(0, 0, w, h); g.fillStyle = '#F6F3F2'; g.beginPath(); g.arc(w * 0.78, h * 0.16, w * 0.07, 0, 7); g.fill(); const r = rand(9);
    for (let x = 0; x < w; x += w * 0.17) { const bh = h * (0.3 + r() * 0.35); g.fillStyle = '#37474F'; g.fillRect(x, h - bh, w * 0.15, bh); g.fillStyle = '#FFC93C'; for (let yy = h - bh + 14; yy < h - 10; yy += 26) for (let xx = x + 8; xx < x + w * 0.15 - 8; xx += 18) if (r() > 0.45) g.fillRect(xx, yy, 8, 10); } },
  flowers: (g, w, h) => { g.fillStyle = '#FFF1D6'; g.fillRect(0, 0, w, h); const r = rand(3);
    for (let i = 0; i < 7; i++) { const x = w * (0.12 + r() * 0.76), y = h * (0.25 + r() * 0.6), s = w * (0.06 + r() * 0.05); g.fillStyle = '#4F772D'; g.fillRect(x - 2, y, 4, h - y); g.fillStyle = ['#FF6F91', '#FF9671', '#C34A36', '#F9F871'][i % 4];
      for (let k = 0; k < 5; k++) { g.beginPath(); g.arc(x + Math.cos(k * 1.257) * s, y + Math.sin(k * 1.257) * s, s * 0.75, 0, 7); g.fill(); } g.fillStyle = '#382A2B'; g.beginPath(); g.arc(x, y, s * 0.45, 0, 7); g.fill(); } },
  snow: (g, w, h) => { g.fillStyle = '#CFE8F3'; g.fillRect(0, 0, w, h); g.fillStyle = '#FFFFFF'; g.fillRect(0, h * 0.75, w, h); const cx = w / 2;
    g.beginPath(); g.arc(cx, h * 0.66, w * 0.18, 0, 7); g.fill(); g.beginPath(); g.arc(cx, h * 0.42, w * 0.12, 0, 7); g.fill(); g.fillStyle = '#382A2B'; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * w * 0.04, h * 0.4, 4, 0, 7); g.fill(); }
    g.fillStyle = '#F28C28'; g.beginPath(); g.moveTo(cx, h * 0.43); g.lineTo(cx + w * 0.1, h * 0.45); g.lineTo(cx, h * 0.46); g.fill(); g.fillStyle = '#D62828'; g.fillRect(cx - w * 0.13, h * 0.5, w * 0.26, h * 0.035);
    const r = rand(5); g.fillStyle = '#FFFFFF'; for (let i = 0; i < 30; i++) { g.beginPath(); g.arc(r() * w, r() * h * 0.75, 2 + r() * 3, 0, 7); g.fill(); } },
};
export const PHOTO_NAMES = Object.keys(P);
export const PHOTOS = Object.fromEntries(PHOTO_NAMES.map((k) => { const c = document.createElement('canvas'); c.width = 480; c.height = 640; P[k](c.getContext('2d'), 480, 640); return [k, c]; }));

// draw a photo cover-fit into a rect, with slow band slices that stay inside the photo (heap glitch rule)
export function drawPhoto(g, img, x, y, w, h, glitch = 0, seed = 1) {
  const s = Math.max(w / img.width, h / img.height), sw = w / s, sh = h / s, sx = (img.width - sw) / 2, sy = (img.height - sh) / 2;
  g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  if (glitch > 0) { const r = rand(seed); const n = 3;
    for (let i = 0; i < n; i++) { const by = y + r() * h * 0.9, bh = h * (0.04 + r() * 0.08), off = (r() - 0.5) * w * 0.35 * glitch;
      const sy2 = sy + ((by - y) / h) * sh, sh2 = (bh / h) * sh; g.drawImage(img, sx, sy2, sw, sh2, x + off, by, w, bh); } }
  g.restore();
}
export function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

// ---- devices: a body with a screen whose canvas you draw into ----
const SPEC = { phone: [0.9, 1.85, 0.13, 0.12], tablet: [1.55, 2.15, 0.11, 0.1], laptop: [2.6, 1.65, 0.09, 0.06] };
export function screenTex(wu, hu, px = 300) { const c = document.createElement('canvas'); c.width = Math.round(wu * px); c.height = Math.round(hu * px); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return { c, g: c.getContext('2d'), t }; }
export function slab(kind) { // phone or tablet: lies in xy, screen faces +z
  const [w, h, d, r] = SPEC[kind]; const g = new THREE.Group();
  g.add(inked(rbox(w, h, d, Math.min(r, d / 2 - 0.005)), toon(BODY)));
  const bz = kind === 'phone' ? 0.05 : 0.08, sw = w - bz * 2, sh = h - bz * 2, S = screenTex(sw, sh);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: S.t, clippingPlanes: CLIP })); scr.position.z = d / 2 + 0.002; g.add(scr);
  return { group: g, S, size: [w, h, d], kind, screen: scr, ssize: [sw, sh] };
}
export function laptop(open = 0.26) { // base in xz on y=0; lid hinged at the back, tilted back by `open` rad
  const [w, h, d] = SPEC.laptop, depth = 1.75, g = new THREE.Group();
  const base = inked(rbox(w, 0.1, depth, 0.045), toon(BODY)); base.position.y = 0.05; g.add(base);
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.86, depth * 0.42), new THREE.MeshBasicMaterial({ color: '#DCD3D1', clippingPlanes: CLIP })); deck.rotation.x = -Math.PI / 2; deck.position.set(0, 0.101, -0.12); g.add(deck);
  const pad = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.3, depth * 0.24), new THREE.MeshBasicMaterial({ color: '#E3DBD9', clippingPlanes: CLIP })); pad.rotation.x = -Math.PI / 2; pad.position.set(0, 0.101, 0.6); g.add(pad);
  const lidG = new THREE.Group(); lidG.position.set(0, 0.1, -depth / 2 + 0.03); lidG.rotation.x = -open; g.add(lidG);
  const lid = inked(rbox(w, h, d, 0.04), toon(BODY)); lid.position.set(0, h / 2, -d / 2); lidG.add(lid);
  const sw = w - 0.16, sh = h - 0.16, S = screenTex(sw, sh); const scr = new THREE.Mesh(new THREE.PlaneGeometry(sw, sh), new THREE.MeshBasicMaterial({ map: S.t, clippingPlanes: CLIP })); scr.position.set(0, h / 2, 0.002); lidG.add(scr);
  return { group: g, S, size: [w, h, d], depth, open, kind: 'laptop', lid: lidG, screen: scr };
}
