import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

/** Seconds to wait before each new try of a failed download. */
const RETRY_WAITS = [1, 3, 8];

/** Run `fn`, trying again after each wait while it fails and is still wanted. */
async function withRetry(fn, wanted = () => true) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= RETRY_WAITS.length || !wanted()) throw e;
      await new Promise((r) => setTimeout(r, RETRY_WAITS[i] * 1000));
      if (!wanted()) throw e;
    }
  }
}

/**
 * TwinTrack — plays the modelled twin of the liquid handler (from the Animate
 * project) on the timeline's clock, in place of the depthproj point cloud.
 *
 * Reads `twin.json` (written by Animate/scripts/export_cd3.py):
 *   clips    [{ name, start, duration, frames, offset?, glb: { v1, v2 } }]  (app timeline seconds)
 *   addons   { chassis: { glb, hides }, panels: { glb, hides } }  static, added once
 *   placement{ rotationEuler, position, scale }  one group for every twin object
 *   looks, default_look, fps
 * Paths in the manifest are relative to it, so the folder can be served from any
 * host (VITE_TWIN_BASE_URL, main.js). The host must send CORS headers.
 *
 * Unlike the Timeline's clips, the twin never disappears between clips:
 *   - before the first clip it shows the first take's frame 0 (the parked machine);
 *   - after a clip's window it holds that take's last frame until the next clip.
 * Take time = playhead - start + offset, kept continuous (not snapped to whole
 * 30 fps frames) so the LINEAR keys interpolate at the display's refresh rate.
 *
 * Only the current and the next take are kept loaded; the rest are disposed.
 * A take that is not loaded yet keeps the previous one on screen until it is.
 * Failed downloads are retried (RETRY_WAITS) before they are reported.
 *
 * Materials: transmission (glass, clear plastic, acrylic) is replaced by plain
 * alpha blending, as the coffee table does, which avoids three.js's extra
 * transmission pass. Clear parts cast no shadow; everything else casts and
 * receives shadows.
 *
 * @param {import('three').Scene} scene
 * @param {string} manifestUrl e.g. './media/twin/twin.json'
 * @param {{ look?: string, chassis?: boolean, panels?: boolean, onStatus?: (msg:string)=>void }} [opts]
 */
export async function createTwinTrack(scene, manifestUrl, opts = {}) {
  const base = new URL(manifestUrl, document.baseURI);
  const man = await withRetry(async () => {
    const res = await fetch(base, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`twin manifest ${base}: HTTP ${res.status}`);
    return res.json();
  });
  const url = (rel) => new URL(rel, base).href;
  const status = opts.onStatus || (() => {});
  const clips = [...man.clips].sort((a, b) => a.start - b.start);
  const lookIds = man.looks.map((l) => l.id);

  let look = lookIds.includes(opts.look) ? opts.look : man.default_look;
  const addonOn = { chassis: opts.chassis ?? true, panels: opts.panels ?? false };
  let shadows = true;

  const root = new THREE.Group();
  root.name = 'twin';
  applyPlacement(root, man.placement);
  scene.add(root);

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder); // ready for a compressed export set later

  // ------------------------------------------------------------ materials
  function prepare(obj) {
    obj.traverse((o) => {
      if (!o.isMesh) return;
      let clear = false;
      for (const m of [].concat(o.material)) {
        if (!m.userData.twinPrepared) {
          m.userData.twinPrepared = true;
          if (m.transmission > 0) {
            const tr = m.transmission;
            m.transmission = 0;
            m.transparent = true;
            m.opacity = Math.max(0.15, 1 - 0.75 * tr);
            m.depthWrite = false;
            m.userData.clear = true;
            m.needsUpdate = true;
          } else if (m.transparent && m.opacity < 1) {
            m.userData.clear = true;
          }
        }
        clear = clear || !!m.userData.clear;
      }
      o.userData.clear = clear;
      o.castShadow = shadows && !clear;
      o.receiveShadow = true;
    });
  }

  function dispose(obj) {
    obj.traverse((o) => {
      o.geometry?.dispose();
      for (const m of [].concat(o.material || [])) {
        for (const v of Object.values(m)) if (v && v.isTexture) v.dispose();
        m.dispose();
      }
    });
  }

  // ---------------------------------------------------------------- takes
  /** .glb URL -> { scene, mixer, action, ready, disposed, promise } (a take placed twice shares one). */
  const takes = new Map();
  const keyFor = (c, l = look) => url(c.glb[l]);

  function load(key) {
    let T = takes.get(key);
    if (T) return T;
    T = { key, ready: false, disposed: false };
    T.promise = withRetry(() => loader.loadAsync(key), () => !T.disposed).then((g) => {
      if (T.disposed) { dispose(g.scene); return T; }
      prepare(g.scene);
      T.scene = g.scene;
      T.mixer = new THREE.AnimationMixer(g.scene);
      T.action = T.mixer.clipAction(g.animations[0]);
      T.action.play();
      T.ready = true;
      return T;
    }).catch((e) => {
      if (T.disposed) return; // no longer wanted; a newer load may own the key
      takes.delete(key);
      status(`Could not load ${key}: ${e.message || e}`);
      console.error('[Twin]', e);
    });
    takes.set(key, T);
    return T;
  }

  let curClip = null;
  let shown = null; // the take bundle on screen
  const want = new Set();

  function keepWindow() {
    const i = clips.indexOf(curClip);
    want.clear();
    for (const c of [clips[i], clips[i + 1]]) if (c) want.add(keyFor(c));
    for (const k of want) load(k);
    prune();
  }

  function prune() {
    for (const [k, T] of takes) {
      if (want.has(k) || T === shown) continue;
      T.disposed = true;
      if (T.scene) {
        T.mixer.stopAllAction();
        dispose(T.scene);
      }
      takes.delete(k);
    }
  }

  function activeClip(time) {
    let c = clips[0];
    for (const x of clips) if (time >= x.start) c = x;
    return c;
  }

  function update(time) {
    const c = activeClip(time);
    if (c !== curClip) { curClip = c; keepWindow(); }
    const T = takes.get(keyFor(c));
    if (T?.ready && T !== shown) {
      if (shown?.scene) root.remove(shown.scene);
      root.add(T.scene);
      shown = T;
      prune();
    }
    if (shown && shown === T) {
      const t = time - c.start + (c.offset || 0);
      const dur = T.action.getClip().duration;
      T.action.time = Math.max(0, Math.min(dur, t));
      T.mixer.update(0);
    }
  }

  // --------------------------------------------------------------- add-ons
  const addonCache = new Map(); // `${name}:${look}` -> promise of a prepared object
  const addonShown = {}; // name -> object in root

  function loadAddon(name, l) {
    const k = `${name}:${l}`;
    if (!addonCache.has(k)) {
      addonCache.set(k, withRetry(() => loader.loadAsync(url(man.addons[name].glb[l]))).then((g) => {
        prepare(g.scene);
        g.scene.userData.addon = name;
        return g.scene;
      }).catch((e) => {
        addonCache.delete(k);
        status(`Could not load the ${name}: ${e.message || e}`);
        console.error('[Twin]', e);
        return null;
      }));
    }
    return addonCache.get(k);
  }

  let addonSeq = 0;
  async function syncAddons() {
    const seq = ++addonSeq;
    const objs = {};
    for (const name of Object.keys(man.addons)) {
      objs[name] = addonOn[name] ? await loadAddon(name, look) : null;
    }
    if (seq !== addonSeq) return; // a later change has taken over
    for (const name of Object.keys(man.addons)) {
      const o = objs[name];
      if (addonShown[name] && addonShown[name] !== o) root.remove(addonShown[name]);
      if (o && addonShown[name] !== o) root.add(o);
      addonShown[name] = o;
    }
    // Hide the chassis parts that a shown add-on replaces (panels' cover -> hood).
    const hidden = new Set();
    const every = new Set();
    for (const [name, a] of Object.entries(man.addons)) {
      for (const h of a.hides || []) { every.add(h); if (addonOn[name]) hidden.add(h); }
    }
    for (const o of Object.values(addonShown)) {
      o?.traverse((m) => { if (every.has(m.name)) m.visible = !hidden.has(m.name); });
    }
    for (const o of Object.values(addonShown)) if (o) setShadowFlags(o);
  }

  function setShadowFlags(obj) {
    obj.traverse((o) => { if (o.isMesh) o.castShadow = shadows && !o.userData.clear; });
  }

  syncAddons();

  return {
    root,
    clips,
    looks: man.looks,
    get look() { return look; },
    get loading() { return !!curClip && !takes.get(keyFor(curClip))?.ready; },
    update,
    /** Switch look ('v1' | 'v2'): the current take stays on screen until the new one is loaded. */
    setLook(l) {
      if (!lookIds.includes(l) || l === look) return;
      look = l;
      if (curClip) keepWindow();
      syncAddons();
    },
    setAddon(name, on) {
      if (!(name in man.addons)) return;
      addonOn[name] = !!on;
      syncAddons();
    },
    getAddon(name) { return !!addonOn[name]; },
    setShadows(on) {
      shadows = !!on;
      for (const T of takes.values()) if (T.scene) setShadowFlags(T.scene);
      for (const p of addonCache.values()) p.then((o) => o && setShadowFlags(o));
    },
  };
}

function applyPlacement(obj, p) {
  if (!p) return;
  if (p.position) obj.position.fromArray(p.position);
  if (p.rotationEuler) obj.rotation.set(
    THREE.MathUtils.degToRad(p.rotationEuler[0] || 0),
    THREE.MathUtils.degToRad(p.rotationEuler[1] || 0),
    THREE.MathUtils.degToRad(p.rotationEuler[2] || 0),
  );
  if (typeof p.scale === 'number') obj.scale.setScalar(p.scale);
}
