// The map's screens drawn as the website's 3D devices, front-on (like the home page's "any screen" tile):
// phones and tablets stand up facing you, laptops stand open with their keyboard in front. Toon light in 3 hard
// bands + an ink outline. Each device's face sits exactly on its 2D map tile, so tapping and dragging line up.
// render3d(tiles, w, h, opts) draws into a shared offscreen WebGL canvas: { canvas, anchors } (anchors = where to put names).
// From the heap2 design (owner, 29 Nov). What a drawing made is let go before the next one is built.
import * as THREE from './scenes/vendor/three.module.js';

const INK = '#382A2B', PAPER = '#F6F3F2', BODY = '#ECE6E4', SCREEN = '#2E2324', DECK = '#DCD3D1', KEYS = '#E4DEDC';
const U = 100;                      // map pixels per world unit
const TILT = THREE.MathUtils.degToRad(15);   // looking down a touch, so thickness and the laptop keyboard show

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setClearColor(0, 0);
const bands = (() => { const t = new THREE.DataTexture(new Uint8Array([120, 195, 255]), 3, 1, THREE.RedFormat); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; })();
const toon = (c) => new THREE.MeshToonMaterial({ color: c, gradientMap: bands });
const inkMat = (w) => new THREE.ShaderMaterial({ uniforms: { c: { value: new THREE.Color(INK) }, w: { value: w } }, side: THREE.BackSide,
  vertexShader: 'uniform float w; void main(){ vec4 clip = projectionMatrix*modelViewMatrix*vec4(position+normal*w,1.); clip.z += .0004*clip.w; gl_Position = clip; }',
  fragmentShader: 'uniform vec3 c; void main(){ gl_FragColor = vec4(c,1.); }' });

// a rounded box with smooth normals (for a clean outline all round)
function rbox(w, h, d, r) {
  r = Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3);
  const g = new THREE.BoxGeometry(w, h, d, 5, 5, 3), p = g.attributes.position, v = new THREE.Vector3(), hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r;
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const c = new THREE.Vector3(THREE.MathUtils.clamp(v.x, -hx, hx), THREE.MathUtils.clamp(v.y, -hy, hy), THREE.MathUtils.clamp(v.z, -hz, hz));
    v.sub(c); if (v.lengthSq() > 0) v.normalize().multiplyScalar(r); v.add(c); p.setXYZ(i, v.x, v.y, v.z); }
  g.computeVertexNormals(); const n = g.attributes.normal, key = (i) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`, sum = new Map();
  for (let i = 0; i < p.count; i++) { const k = key(i), s = sum.get(k) || [0, 0, 0]; s[0] += n.getX(i); s[1] += n.getY(i); s[2] += n.getZ(i); sum.set(k, s); }
  for (let i = 0; i < p.count; i++) { const s = sum.get(key(i)), l = Math.hypot(...s) || 1; n.setXYZ(i, s[0] / l, s[1] / l, s[2] / l); }
  return g;
}
function inked(geo, color, w) { const m = new THREE.Mesh(geo, toon(color)); m.add(new THREE.Mesh(geo, inkMat(w))); return m; }

// a screen's picture: dark (grey when lit), the heap a on mine; drawn at the size it shows, at 3x for sharpness
let A = null;   // the heap a's Path2D, handed in by the page (which redraws the maps once it has loaded)
function screenTex(pw, ph, t) {
  const s = 3, c = document.createElement('canvas'); c.width = Math.max(8, Math.round(pw * s)); c.height = Math.max(8, Math.round(ph * s));
  const g = c.getContext('2d'); g.scale(s, s); g.fillStyle = t.lit ? '#8C7B7C' : SCREEN; g.fillRect(0, 0, pw, ph);
  if (t.mine && A) { const z = Math.min(pw, ph) * 0.5, k = z / 164; g.save(); g.translate(pw / 2 - z / 2, ph / 2 - z / 2); g.scale(k, k); g.fillStyle = PAPER; g.fill(A, 'evenodd'); g.restore(); }
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4; return tx;
}

let scene = null, camera = null, sig = '', feet = [];
// let go of the last drawing's meshes, materials and screen pictures before building the next (they live on the GPU)
function dispose() {
  if (!scene) return;
  scene.traverse((o) => { o.geometry?.dispose(); const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : []; for (const m of ms) { m.map?.dispose(); m.dispose(); } });
  scene = null;
}
function build(tiles, W, H) {
  scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#b3a6a7', 1.45));
  const key = new THREE.DirectionalLight('#ffffff', 2.0); key.position.set(-4, 6, 9); scene.add(key);
  const shadowMat = new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: 0.12, depthWrite: false });
  feet = [];
  tiles.forEach((t, i) => {
    // the face of the device is the tile; y goes up in the 3D world. Each device gets its own depth so none cut into
    // each other, and the one being dragged (lit) comes to the front. Only a hair of depth, so the face still lands
    // on its tile (Qodo on #195: further forward, the perspective grew it past where taps are tested)
    const w = t.w / U, h = t.h / U, cx = (t.x + t.w / 2) / U, cy = -(t.y + t.h / 2) / U, s = Math.min(w, h), ink = Math.max(0.01, s * 0.02);
    const z0 = (t.lit || t.front ? 0.02 : 0) + i * 0.004;
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(w, h), shadowMat); shadow.position.set(cx + s * 0.08, cy - s * 0.04, z0 - 0.35); scene.add(shadow);
    if (t.kind === 'laptop') {
      // like the home page tile: the lid leans back from a hinge at the tile's bottom edge, the base comes forward
      const lt = Math.max(0.03, s * 0.035), LEAN = 0.2, g = new THREE.Group(); g.position.set(cx, cy - h / 2, z0); scene.add(g);
      const lid = new THREE.Group(); lid.rotation.x = -LEAN; g.add(lid);
      const lb = inked(rbox(w, h, lt, Math.min(0.06, s * 0.05)), BODY, ink); lb.position.set(0, h / 2, -lt / 2); lid.add(lb);
      const bz = s * 0.05, scr = new THREE.Mesh(new THREE.PlaneGeometry(w - bz * 2, h - bz * 2), new THREE.MeshBasicMaterial({ map: screenTex(t.w - bz * 2 * U, t.h - bz * 2 * U, t) })); scr.position.set(0, h / 2, 0.002); lid.add(scr);
      const bw = w * 1.02, bh = Math.max(0.04, s * 0.05), bd = h * 0.78, base = inked(rbox(bw, bh, bd, Math.min(0.04, s * 0.04)), BODY, ink); base.position.set(0, -bh / 2, bd / 2 - lt * 0.3); g.add(base);
      const deck = new THREE.Mesh(new THREE.PlaneGeometry(bw * 0.84, bd * 0.38), new THREE.MeshBasicMaterial({ color: DECK })); deck.rotation.x = -Math.PI / 2; deck.position.set(0, 0.003, bd * 0.3); g.add(deck);
      const pad = new THREE.Mesh(new THREE.PlaneGeometry(bw * 0.32, bd * 0.24), new THREE.MeshBasicMaterial({ color: KEYS })); pad.rotation.x = -Math.PI / 2; pad.position.set(0, 0.003, bd * 0.72); g.add(pad);
      feet.push([cx, cy - h / 2 - bh, w * 1.02, z0 + bd]);
    } else {
      // phone or tablet standing up, facing you
      const th = Math.max(0.05, s * (t.kind === 'phone' ? 0.12 : 0.08)), r = Math.min(th / 2 - 0.002, s * (t.kind === 'phone' ? 0.15 : 0.08));
      const g = new THREE.Group(); g.position.set(cx, cy, z0 - th / 2); scene.add(g);
      g.add(inked(rbox(w, h, th, r), BODY, ink));
      const bz = s * (t.kind === 'phone' ? 0.075 : 0.055), scr = new THREE.Mesh(new THREE.PlaneGeometry(w - bz * 2, h - bz * 2), new THREE.MeshBasicMaterial({ map: screenTex(t.w - bz * 2 * U, t.h - bz * 2 * U, t) }));
      scr.position.z = th / 2 + 0.002; g.add(scr);
      feet.push([cx, cy - h / 2, w, z0]);
    }
  });
  // a perspective camera held above the middle and looking straight ahead (lens shifted), like the home page tile:
  // you see the tops of keyboards from above, and faces on the z = 0 plane still land on their map tiles
  const D = Math.max(W, H) / U * 2.4, yo = Math.max(W, H) / U * 0.52, fullH = H / U + 2 * yo, fov = 2 * Math.atan(fullH / 2 / D) * 180 / Math.PI;
  camera = new THREE.PerspectiveCamera(fov, W / (H + 2 * yo * U), 0.1, 200);
  camera.position.set(W / 2 / U, -H / 2 / U + yo, D); camera.lookAt(W / 2 / U, -H / 2 / U + yo, 0);
  camera.setViewOffset(W, H + 2 * yo * U, 0, 2 * yo * U, W, H);
}
// tiles: [{ x, y, w, h, kind, mine, lit, joined }] in map pixels
export function render3d(tiles, W, H, { dpr = 1, a = null } = {}) {
  A = a;
  if (renderer.getContext().isContextLost()) throw new Error('WebGL context lost');   // the page then draws in 2D
  const next = JSON.stringify([W, H, tiles.map((t) => [Math.round(t.x), Math.round(t.y), Math.round(t.w), Math.round(t.h), t.kind, t.mine, t.lit, t.front]), !!A]);
  if (next !== sig) { sig = next; dispose(); build(tiles, W, H); }
  renderer.setPixelRatio(Math.max(2, dpr)); renderer.setSize(W, H, false); renderer.render(scene, camera);
  const anchors = feet.map(([x, y, w, z]) => { const p = new THREE.Vector3(x, y, z).project(camera), q = new THREE.Vector3(x - w / 2, y, z).project(camera), r = new THREE.Vector3(x + w / 2, y, z).project(camera);
    return { x: (p.x + 1) / 2 * W, y: (1 - p.y) / 2 * H, w: Math.abs(r.x - q.x) / 2 * W }; });
  return { canvas: renderer.domElement, anchors };
}
