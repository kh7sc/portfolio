/* =====================================================================
 * animation-3d.js — Portfolio "Warm Code"
 * Pièce sombre éclairée uniquement par l'extérieur, la lampe et l'écran.
 * ===================================================================== */
(() => {
  "use strict";
  const canvas = document.getElementById("scene3d");
  if (!canvas || !window.THREE) return;
  const T = window.THREE;
  const hero = document.getElementById("drive") || canvas.parentElement;
  const heroText = document.querySelector(".drive-text");

  /* ------------------------------------------------------------------
   * 1. CONFIGURATION
   * ------------------------------------------------------------------ */
  const IS_MOBILE =
    window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768;

  const Q = IS_MOBILE
    ? { dpr: 1.5, shadow: 1024, radial: 10, screenW: 896, screenH: 504, wood: [1024, 512], aa: (devicePixelRatio || 1) < 2 }
    : { dpr: 2, shadow: 2048, radial: 16, screenW: 1440, screenH: 810, wood: [2048, 1024], aa: true };

  const COLORS = {
    fog: 0x090d16,
    wall: 0x3b4352,
    skin: 0xc27d49,
    sleeve: 0xb8afa2,
    cuff: 0x9e9588,
    trousers: 0x1b222e,
  };

  const HAND = { y: 0.5, z: 1.12, pitch: -0.15, yaw: 0.12, xLeft: -0.55, xRight: 0.55 };
  const KEYBOARD_POS = { x: 0, y: 0, z: 0.55 };
  const TOP = 0;
  const FLOOR_Y = -3.85;
  const WIN = { x0: -4.7, x1: -1.7, y0: 0.35, y1: 3.95 };
  const PHYS = (parseInt(T.REVISION, 10) || 0) >= 155;
  const ASSETS = { wall: "", floor: "", desk: "" };

  /* ------------------------------------------------------------------
   * 2. UTILITAIRES
   * ------------------------------------------------------------------ */
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);

  function rng(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function valueNoise(seed) {
    const r = rng(seed);
    const N = 256;
    const p = new Float32Array(N * N);
    for (let i = 0; i < p.length; i++) p[i] = r();
    return (x, y) => {
      const xi = Math.floor(x), yi = Math.floor(y);
      const fx = x - xi, fy = y - yi;
      const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
      const x0 = xi & 255, x1 = (xi + 1) & 255, y0 = yi & 255, y1 = (yi + 1) & 255;
      const a = p[y0 * N + x0], b = p[y0 * N + x1], c = p[y1 * N + x0], d = p[y1 * N + x1];
      return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
    };
  }

  function fbm(noiseFn, x, y, octaves = 4) {
    let val = 0, amp = 0.5, freq = 1;
    for (let i = 0; i < octaves; i++) {
      val += amp * noiseFn(x * freq, y * freq);
      freq *= 2.02;
      amp *= 0.5;
    }
    return val;
  }

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = Math.max(1, w);
    c.height = Math.max(1, h);
    return [c, c.getContext("2d")];
  }

  function rr(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function srgb(tex) {
    if (!tex) return tex;
    if ("colorSpace" in tex) tex.colorSpace = T.SRGBColorSpace;
    else if ("sRGBEncoding" in tex) tex.encoding = T.sRGBEncoding;
    return tex;
  }

  const std = (o) => new T.MeshStandardMaterial(Object.assign({ envMapIntensity: 0.35 }, o));
  const phys = (o) => new T.MeshPhysicalMaterial(Object.assign({ envMapIntensity: 0.42 }, o));

  function shadowed(obj, cast = true, receive = true) {
    obj.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = cast;
        o.receiveShadow = receive;
      }
    });
    return obj;
  }

  function roundedBox(w, h, d, r = 0.02, segs = 3) {
    const b = Math.min(r * 0.6, d * 0.45, h * 0.45, w * 0.45);
    const rw = w - 2 * b, rh = h - 2 * b;
    const rr2 = clamp(r - b, 0.0005, Math.min(rw, rh) / 2);
    const x = -rw / 2, y = -rh / 2;
    const s = new T.Shape();
    s.moveTo(x + rr2, y);
    s.lineTo(x + rw - rr2, y);
    s.quadraticCurveTo(x + rw, y, x + rw, y + rr2);
    s.lineTo(x + rw, y + rh - rr2);
    s.quadraticCurveTo(x + rw, y + rh, x + rw - rr2, y + rh);
    s.lineTo(x + rr2, y + rh);
    s.quadraticCurveTo(x, y + rh, x, y + rh - rr2);
    s.lineTo(x, y + rr2);
    s.quadraticCurveTo(x, y, x + rr2, y);
    const g = new T.ExtrudeGeometry(s, {
      depth: d - 2 * b,
      bevelEnabled: true,
      bevelThickness: b,
      bevelSize: b,
      bevelOffset: 0,
      bevelSegments: segs,
      curveSegments: segs * 2,
    });
    g.translate(0, 0, -(d - 2 * b) / 2);
    return g;
  }

  /* ------------------------------------------------------------------
   * 3. TEXTURES PROCÉDURALES DÉTAILLÉES
   * ------------------------------------------------------------------ */
  function woodTextures(w, h, maxAniso) {
    const [c, g] = makeCanvas(w, h);
    const [bc, bg] = makeCanvas(w, h);
    const [rc, rg] = makeCanvas(w, h);
    const img = g.createImageData(w, h);
    const bimg = bg.createImageData(w, h);
    const rimg = rg.createImageData(w, h);
    const n1 = valueNoise(7), n2 = valueNoise(19), n3 = valueNoise(31);
    const r = rng(42);
    const PL = 6, ph = h / PL, s = w / 1536;
    const tones = [
      [138, 84, 44],
      [118, 70, 36],
      [148, 92, 48],
      [108, 62, 32],
      [130, 78, 40],
      [142, 88, 46],
    ];
    const planks = tones.map((t) => ({ tone: t, shade: 0.88 + r() * 0.24, off: r() * 100, joint: r() * w }));

    for (let y = 0; y < h; y++) {
      const pi = Math.min(PL - 1, Math.floor(y / ph));
      const P = planks[pi];
      const v = (y - pi * ph) / ph;
      for (let x = 0; x < w; x++) {
        const warp = fbm(n1, x * 0.0022 / s + P.off, y * 0.018 / s, 3);
        const g1 = 0.5 + 0.5 * Math.sin((y * 0.14 / s) + warp * 13 + P.off);
        const g2 = 0.5 + 0.5 * Math.sin((y * 0.36 / s) + warp * 6);
        const fib = n2(x * 0.012 / s, y * 0.55 / s);
        const pore = 1 - 0.14 * smooth(clamp((n3(x * 0.07 / s, y * 0.7 / s) - 0.68) / 0.2, 0, 1));
        let k = (0.74 + 0.24 * g1 + 0.08 * g2 + 0.15 * (fib - 0.5)) * P.shade * pore;
        let b = 0.5 + 0.34 * (g1 - 0.5) + 0.25 * (fib - 0.5) - (pore < 1 ? 0.2 : 0);
        let roughVal = 145 - 32 * (g1 - 0.5) + (pore < 1 ? 45 : 0);
        if (v < 0.011 || v > 0.989 || Math.abs(x - P.joint) < 1.3 * s + 0.4) {
          k *= 0.55;
          b = 0;
          roughVal = 230;
        }
        const i = (y * w + x) * 4;
        img.data[i] = clamp(P.tone[0] * k, 0, 255);
        img.data[i + 1] = clamp(P.tone[1] * k, 0, 255);
        img.data[i + 2] = clamp(P.tone[2] * k, 0, 255);
        img.data[i + 3] = 255;
        const bv = clamp(b * 255, 0, 255);
        bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = bv;
        bimg.data[i + 3] = 255;
        const rv = clamp(roughVal, 90, 235);
        rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = rv;
        rimg.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    bg.putImageData(bimg, 0, 0);
    rg.putImageData(rimg, 0, 0);

    for (let k = 0; k < 4; k++) {
      const cx = r() * w, cy = (0.12 + r() * 0.76) * h;
      for (let i = 2; i < 18; i += 2) {
        g.strokeStyle = `rgba(42,20,8,${0.52 - i * 0.024})`;
        g.lineWidth = 1.4 * s + 0.4;
        g.beginPath();
        g.ellipse(cx, cy, i * 2.8 * s, i * 1.0 * s, 0, 0, Math.PI * 2);
        g.stroke();

        bg.strokeStyle = `rgba(25,25,25,${0.48 - i * 0.02})`;
        bg.lineWidth = 1.4 * s + 0.4;
        bg.beginPath();
        bg.ellipse(cx, cy, i * 2.8 * s, i * 1.0 * s, 0, 0, Math.PI * 2);
        bg.stroke();
      }
    }
    const map = srgb(new T.CanvasTexture(c));
    map.anisotropy = maxAniso;
    const bump = new T.CanvasTexture(bc);
    bump.anisotropy = maxAniso;
    const rough = new T.CanvasTexture(rc);
    rough.anisotropy = maxAniso;
    return { map, bump, rough };
  }

  function skinTextures(aniso) {
    const S = 512;
    const [c, g] = makeCanvas(S, S);
    const [bc, bg] = makeCanvas(S, S);
    const [rc, rgx] = makeCanvas(S, S);
    const img = g.createImageData(S, S), bimg = bg.createImageData(S, S), rimg = rgx.createImageData(S, S);
    const n1 = valueNoise(101), n2 = valueNoise(202), n3 = valueNoise(303), n4 = valueNoise(405);
    const r = rng(404);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const low = fbm(n1, x / 68, y / 68, 3) - 0.5;
        const mid = n2(x / 18, y / 18) - 0.5;
        const fine = (n3(x / 7, y / 7) - 0.5) * 0.18;
        const veinWave = Math.abs(Math.sin((x * 0.025) + n4(x / 40, y / 40) * 4.5));
        const vein = 0;
        const pore = 0;
        const crease = Math.abs(Math.sin((y / S) * Math.PI * 24 + low * 3.5)) > 0.985 ? 1 : 0;
        const k = 1 + low * 0.09 + mid * 0.045 + fine * 0.07 - pore * 0.1 - crease * 0.07;
        const blush = Math.max(0, n4(x / 55 + 9, y / 55 + 3) - 0.55);
        const warm = 1 + low * 0.07 + blush * 0.16 - vein * 0.08;
        const i = (y * S + x) * 4;
        img.data[i] = clamp(194 * k * warm, 0, 255);
        img.data[i + 1] = clamp(124 * k * (1 - blush * 0.16), 0, 255);
        img.data[i + 2] = clamp(72 * k * (2 - warm) + vein * 6, 0, 255);
        img.data[i + 3] = 255;
        const b = clamp(128 + fine * 120 + mid * 45 - pore * 90 - crease * 75, 0, 255);
        bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = b;
        bimg.data[i + 3] = 255;
        const rv = clamp(160 + low * 40 + mid * 35 + crease * 25 - fine * 30, 120, 210);
        rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = rv;
        rimg.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    bg.putImageData(bimg, 0, 0);
    rgx.putImageData(rimg, 0, 0);
    const wrap = (t) => {
      t.wrapS = t.wrapT = T.MirroredRepeatWrapping;
      t.repeat.set(2, 2);
      t.anisotropy = aniso;
      return t;
    };
    return { map: wrap(srgb(new T.CanvasTexture(c))), bump: wrap(new T.CanvasTexture(bc)), rough: wrap(new T.CanvasTexture(rc)) };
  }

  function skinMaterial() {
    const t = skinTextures(maxAniso);
    return phys({
      color: 0xffffff,
      map: t.map,
      bumpMap: t.bump,
      bumpScale: 0.06,
      roughnessMap: t.rough,
      roughness: 0.72,
      metalness: 0,
      clearcoat: 0.08,
      clearcoatRoughness: 0.48,
      emissive: 0x2a0a04,
      emissiveIntensity: 0.05,
      envMapIntensity: 0.35,
    });
  }

  function nailTexture() {
    const [c, g] = makeCanvas(256, 256);
    const grad = g.createLinearGradient(0, 256, 0, 0);
    grad.addColorStop(0.0, "#e3c5b6");
    grad.addColorStop(0.24, "#cf8874");
    grad.addColorStop(0.75, "#d6927f");
    grad.addColorStop(0.83, "#eddcd0");
    grad.addColorStop(1.0, "#f5e9e0");
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);

    const r = rng(515);
    for (let x = 0; x < 256; x += 3) {
      g.strokeStyle = `rgba(255, 245, 238, ${0.02 + r() * 0.03})`;
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 256);
      g.stroke();
    }
    const t = srgb(new T.CanvasTexture(c));
    t.anisotropy = maxAniso;
    return t;
  }

  function knitTextures(baseColor, repeatX, repeatY, seed) {
    const S = 512, COLS = 24, ROWS = 32, TAU = Math.PI * 2;
    const [c, g] = makeCanvas(S, S);
    const [bc, bg] = makeCanvas(S, S);
    const [rc, rg] = makeCanvas(S, S);
    const img = g.createImageData(S, S), bimg = bg.createImageData(S, S), rimg = rg.createImageData(S, S);
    const col = new T.Color(baseColor).getHexString();
    const base = [0, 2, 4].map((i) => parseInt(col.slice(i, i + 2), 16));
    const r = rng(seed);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const u = ((x / S) * COLS) % 1, v = (y / S) * ROWS;
        const h = (0.5 + 0.5 * Math.cos(TAU * (v - Math.abs(u - 0.5) * 0.8))) * (0.55 + 0.45 * Math.sin(Math.PI * u));
        const low = Math.sin(TAU * ((x / S) * 2 + 0.3 * Math.sin(TAU * (y / S) * 3))) * Math.sin(TAU * (y / S) * 2);
        const k = 1 + (h - 0.4) * 0.11 + low * 0.025 + (r() - 0.5) * 0.015;
        const i = (y * S + x) * 4;
        for (let n = 0; n < 3; n++) {
          img.data[i + n] = clamp(base[n] * k, 0, 255);
          bimg.data[i + n] = 70 + h * 150;
          rimg.data[i + n] = 228 + low * 22 - h * 14;
        }
        img.data[i + 3] = bimg.data[i + 3] = rimg.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    bg.putImageData(bimg, 0, 0);
    rg.putImageData(rimg, 0, 0);
    const map = srgb(new T.CanvasTexture(c));
    const bump = new T.CanvasTexture(bc);
    const rough = new T.CanvasTexture(rc);
    [map, bump, rough].forEach((tx) => {
      tx.wrapS = tx.wrapT = T.RepeatWrapping;
      tx.repeat.set(repeatX, repeatY);
      tx.anisotropy = maxAniso;
    });
    return { map, bump, rough };
  }

  function weaveTextures(baseColor, repeatX, repeatY, seed, contrast = 0.14) {
    const S = 256;
    const [c, g] = makeCanvas(S, S);
    const [bc, bg] = makeCanvas(S, S);
    const r = rng(seed);
    const col = new T.Color(baseColor);
    const r0 = Math.round(col.r * 255), g0 = Math.round(col.g * 255), b0 = Math.round(col.b * 255);
    const img = g.createImageData(S, S);
    const bimg = bg.createImageData(S, S);

    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const warp = ((x >> 1) + (y >> 1)) & 1;
        const thread = warp ? Math.sin((x % 2) * Math.PI) : Math.sin((y % 2) * Math.PI);
        const jitter = (r() - 0.5) * 0.025;
        const k = 1 + (warp ? contrast : -contrast) * 0.5 + thread * 0.08 + jitter;
        const i = (y * S + x) * 4;
        img.data[i] = clamp(r0 * k, 0, 255);
        img.data[i + 1] = clamp(g0 * k, 0, 255);
        img.data[i + 2] = clamp(b0 * k, 0, 255);
        img.data[i + 3] = 255;

        const bv = clamp(128 + (warp ? 48 : -48) + thread * 40 + jitter * 120, 0, 255);
        bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = bv;
        bimg.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    bg.putImageData(bimg, 0, 0);
    const map = srgb(new T.CanvasTexture(c));
    const bump = new T.CanvasTexture(bc);
    [map, bump].forEach((tx) => {
      tx.wrapS = tx.wrapT = T.RepeatWrapping;
      tx.repeat.set(repeatX, repeatY);
      tx.anisotropy = maxAniso;
    });
    return { map, bump };
  }

  function leafTextures(baseHex, veinHex, seed) {
    const S = 256;
    const [c, g] = makeCanvas(S, S);
    const [bc, bg] = makeCanvas(S, S);
    const r = rng(seed);

    g.fillStyle = baseHex;
    g.fillRect(0, 0, S, S);
    bg.fillStyle = "#808080";
    bg.fillRect(0, 0, S, S);

    const gr = g.createLinearGradient(0, S, 0, 0);
    gr.addColorStop(0, "rgba(255,220,120,0.12)");
    gr.addColorStop(0.5, "rgba(0,0,0,0)");
    gr.addColorStop(1, "rgba(140,235,115,0.16)");
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);

    g.strokeStyle = veinHex;
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(S / 2, S);
    g.lineTo(S / 2, 0);
    g.stroke();

    bg.strokeStyle = "#e0e0e0";
    bg.lineWidth = 4;
    bg.beginPath();
    bg.moveTo(S / 2, S);
    bg.lineTo(S / 2, 0);
    bg.stroke();

    for (let y = 16; y < S - 10; y += 18) {
      for (const dir of [-1, 1]) {
        g.strokeStyle = veinHex;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(S / 2, y);
        g.quadraticCurveTo(S / 2 + dir * 45, y - 14, S / 2 + dir * 115, y - 34);
        g.stroke();

        bg.strokeStyle = "#b8b8b8";
        bg.lineWidth = 1.8;
        bg.beginPath();
        bg.moveTo(S / 2, y);
        bg.quadraticCurveTo(S / 2 + dir * 45, y - 14, S / 2 + dir * 115, y - 34);
        bg.stroke();
      }
    }

    for (let i = 0; i < 400; i++) {
      g.fillStyle = r() > 0.5 ? "rgba(220,255,190,0.04)" : "rgba(6,28,10,0.08)";
      g.fillRect(r() * S, r() * S, 2, 2);
    }

    const map = srgb(new T.CanvasTexture(c));
    const bump = new T.CanvasTexture(bc);
    map.anisotropy = bump.anisotropy = maxAniso;
    return { map, bump };
  }

  function loadPBR(prefix, mat, repeat, res = "2k") {
    if (!prefix || !T.TextureLoader) return;
    const L = new T.TextureLoader();
    const set = (slot, suffix, ext, isColor) =>
      L.load(`${prefix}_${suffix}_${res}.${ext}`, (tx) => {
        tx.wrapS = tx.wrapT = T.RepeatWrapping;
        tx.repeat.set(repeat[0], repeat[1]);
        tx.anisotropy = maxAniso;
        if (isColor) srgb(tx);
        mat[slot] = tx;
        if (slot === "map" && mat.color) mat.color.set(0xffffff);
        mat.needsUpdate = true;
      }, undefined, () => {});
    set("map", "diff", "jpg", true);
    set("normalMap", "nor_gl", "jpg", false);
    set("roughnessMap", "rough", "jpg", false);
  }

  function noiseTexture(size, amp, repeat, seed) {
    const [c, g] = makeCanvas(size, size);
    const img = g.createImageData(size, size);
    const r = rng(seed);
    const lattice = (n) => {
      const v = new Float32Array(n * n);
      for (let i = 0; i < v.length; i++) v[i] = r() - 0.5;
      return (x, y) => {
        const fx = (x / size) * n, fy = (y / size) * n;
        const xi = Math.floor(fx), yi = Math.floor(fy);
        const sx = smooth(fx - xi), sy = smooth(fy - yi);
        const at = (i, j) => v[(j % n) * n + (i % n)];
        return lerp(lerp(at(xi, yi), at(xi + 1, yi), sx), lerp(at(xi, yi + 1), at(xi + 1, yi + 1), sx), sy);
      };
    };
    const lo = lattice(12), hi = lattice(40);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = (y * size + x) * 4;
        const val = 128 + (lo(x, y) * 0.65 + hi(x, y) * 0.35) * amp;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = val;
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    const t = new T.CanvasTexture(c);
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(repeat, repeat);
    return t;
  }

  /* ------------------------------------------------------------------
   * 4. RENDERER, SCÈNE, CAMÉRA, ENVIRONNEMENT, LUMIÈRES
   * ------------------------------------------------------------------ */
  const renderer = new T.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: Q.aa,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, Q.dpr));
  if ("outputColorSpace" in renderer) renderer.outputColorSpace = T.SRGBColorSpace;
  else renderer.outputEncoding = T.sRGBEncoding;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  const EXPOSURE = 0.98;
  renderer.toneMappingExposure = EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), IS_MOBILE ? 4 : 8);

  const scene = new T.Scene();
  scene.fog = new T.Fog(COLORS.fog, 24, 80);

  const cam = new T.PerspectiveCamera(45, 1, 0.05, 260);

  function buildEnvironment() {
    if (!T.PMREMGenerator) return null;
    try {
      const env = new T.Scene();
      const [c, g] = makeCanvas(8, 256);
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, "#1d2c4a");
      gr.addColorStop(0.45, "#111a2e");
      gr.addColorStop(0.55, "#090e18");
      gr.addColorStop(1, "#04060a");
      g.fillStyle = gr;
      g.fillRect(0, 0, 8, 256);
      const mapTex = new T.CanvasTexture(c);
      const dome = new T.Mesh(
        new T.SphereGeometry(30, 24, 16),
        new T.MeshBasicMaterial({ map: mapTex, side: T.BackSide })
      );
      env.add(dome);
      const softbox = (w, h, x, y, z, k, col = [0.55, 0.75, 1]) => {
        const m = new T.Mesh(
          new T.PlaneGeometry(w, h),
          new T.MeshBasicMaterial({ color: new T.Color(col[0], col[1], col[2]).multiplyScalar(k), side: T.DoubleSide })
        );
        m.position.set(x, y, z);
        m.lookAt(0, 0, 0);
        env.add(m);
      };
      softbox(6, 8, -14, 4, -4, 3.4);
      softbox(4, 4, -9, 2, 3, 2.6, [1, 0.62, 0.25]);
      softbox(10, 2.5, 4, 14, 6, 0.75);
      const pm = new T.PMREMGenerator(renderer);
      const rt = pm.fromScene(env, 0.02);
      pm.dispose();
      env.traverse((o) => {
        if (o.isMesh) {
          o.geometry.dispose();
          if (o.material.map) o.material.map.dispose();
          o.material.dispose();
        }
      });
      return rt.texture;
    } catch (e) {
      return null;
    }
  }
  scene.environment = buildEnvironment();

  // Ambiance sombre : très faible lumière hémisphérique et directionnelle
  scene.add(new T.HemisphereLight(0x3b4e78, 0x120e0b, 0.1));

  const key = new T.DirectionalLight(0x8aa8dc, 0.2);
  key.position.set(3.5, 5.5, 4.5);
  key.target.position.set(0, 0.4, 0.5);
  key.castShadow = true;
  key.shadow.mapSize.set(Q.shadow, Q.shadow);
  Object.assign(key.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 1, far: 22 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);

  const rim = new T.DirectionalLight(0x6b8fd4, 0.18);
  rim.position.set(-4, 3.5, -3);
  scene.add(rim);

  const fill = new T.DirectionalLight(0x3a4c70, 0.02);
  fill.position.set(-5, 2, 3);
  scene.add(fill);

  // Source 1 : l'écran
  const screenLight = new T.PointLight(0x9ec5ff, PHYS ? 2.8 : 0.85, 5.5);
  screenLight.position.set(0, 1.25, -0.25);
  scene.add(screenLight);

  // Source 2 : l'extérieur (fenêtre sur la ville nocturne)
  const winCenter = new T.Vector3((WIN.x0 + WIN.x1) / 2, (WIN.y0 + WIN.y1) / 2, -2.7);
  const cityDir = new T.Vector3(0.277, -0.282, 0.92).normalize();
  const cityLight = new T.DirectionalLight(0x7aa8ff, 0.9);
  cityLight.position.copy(winCenter).addScaledVector(cityDir, -9.5);
  cityLight.target.position.copy(winCenter).addScaledVector(cityDir, 8);
  if (!IS_MOBILE) {
    cityLight.castShadow = true;
    cityLight.shadow.mapSize.set(2048, 2048);
    Object.assign(cityLight.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 });
    cityLight.shadow.bias = -0.0006;
    cityLight.shadow.normalBias = 0.03;
  }
  scene.add(cityLight, cityLight.target);

  const MAT = {
    key: std({ color: 0xa7adb6, roughness: 0.7, metalness: 0 }),
    keyDark: std({ color: 0x252b35, roughness: 0.68, metalness: 0 }),
    keyAccent: std({ color: 0xc9542c, roughness: 0.66, metalness: 0 }),
  };

  /* ------------------------------------------------------------------
   * 5. ÉCRAN : bureau macOS + fenêtre d'éditeur de code animée
   * ------------------------------------------------------------------ */
  const SNIPPETS = [
    [
      "// portfolio.js — BTS SIO option SLAM",
      "class Developpeur {",
      "  constructor(nom) {",
      "    this.nom = nom;",
      "    this.stack = ['HTML', 'CSS', 'JavaScript', 'C#'];",
      "    this.statut = 'Disponible';",
      "  }",
      "",
      "  async livrer(projet) {",
      "    const code = await this.concevoir(projet);",
      "    console.log(`Projet ${projet} livré`);",
      "    return code.tester().deployer();",
      "  }",
      "}",
    ],
    [
      "// Animation au scroll",
      "const sections = document.querySelectorAll('section');",
      "",
      "const observer = new IntersectionObserver((entries) => {",
      "  entries.forEach((e) => {",
      "    if (e.isIntersecting) {",
      "      e.target.classList.add('visible');",
      "    }",
      "  });",
      "}, { threshold: 0.25 });",
      "",
      "sections.forEach((s) => observer.observe(s));",
    ],
    [
      "// Récupération des projets",
      "async function chargerProjets() {",
      "  const res = await fetch('/api/projets');",
      "  if (!res.ok) throw new Error('Erreur réseau');",
      "  const projets = await res.json();",
      "",
      "  return projets",
      "    .filter((p) => p.publie)",
      "    .sort((a, b) => b.annee - a.annee);",
      "}",
    ],
  ];

  const TOKEN_RULES = [
    [/^\/\/.*/, "comment"],
    [/^(['"`])(?:\\.|(?!\1).)*\1/, "string"],
    [/^\b(?:const|let|class|return|function|async|await|if|else|for|new|this|throw|try|catch|true|false|null)\b/, "keyword"],
    [/^\b\d+(?:\.\d+)?\b/, "number"],
    [/^[A-Za-z_$][\w$]*(?=\s*\()/, "func"],
    [/^[A-Z][\w$]*/, "type"],
    [/^[{}()[\];,.:=<>+\-*\/!&|?]+/, "punct"],
    [/^\s+/, "plain"],
    [/^[\w$]+/, "plain"],
  ];

  function tokenize(line) {
    const out = [];
    let rest = line;
    while (rest.length) {
      let hit = false;
      for (const [re, type] of TOKEN_RULES) {
        const m = rest.match(re);
        if (m) {
          out.push({ text: m[0], type });
          rest = rest.slice(m[0].length);
          hit = true;
          break;
        }
      }
      if (!hit) {
        out.push({ text: rest[0], type: "plain" });
        rest = rest.slice(1);
      }
    }
    return out;
  }

  function createCodeScreen() {
    const W = Q.screenW, H = Q.screenH, u = H / 576;
    const P = (n) => Math.round(n * u);
    const [cv, g] = makeCanvas(W, H);
    const [sc, sg] = makeCanvas(W, H);
    const [wc, wg] = makeCanvas(W, H);
    const tex = srgb(new T.CanvasTexture(cv));
    tex.minFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    tex.anisotropy = maxAniso;

    const UI = '-apple-system,"SF Pro Text","Helvetica Neue",Arial,sans-serif';
    const MONO = '"JetBrains Mono","Fira Code","SF Mono",Menlo,Consolas,"Courier New",monospace';
    const COL = {
      bg: "#12161e",
      gutter: "#64748b",
      plain: "#e6edf5",
      comment: "#7689a3",
      string: "#8be077",
      keyword: "#ff72b0",
      number: "#ffb15c",
      func: "#5cd4ff",
      type: "#ffd452",
      punct: "#a9b8cc",
      cursor: "#5cd4ff",
      active: "#1c2432",
    };

    const menuH = P(24), tbH = P(30), tabH = P(26), sbH = P(22), dockH = P(54);
    const ww = Math.round(W * 0.67), wh = Math.round(H * 0.69);
    const wx = Math.round(W * 0.14), wy = menuH + P(34);
    const sideW = Math.round(ww * 0.2);
    const ex = wx + sideW, ey = wy + tbH + tabH, ew = ww - sideW, eh = wh - tbH - tabH - sbH;
    const fs = P(14), lh = Math.round(fs * 1.55);
    const gutterW = Math.round(fs * 3.2);
    const font = `${fs}px ${MONO}`;
    const maxLines = Math.floor((eh - lh * 0.4) / lh);

    function blob(s, x, y, r, c) {
      const rg = s.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, c);
      rg.addColorStop(1, c.replace(/[\d.]+\)$/, "0)"));
      s.fillStyle = rg;
      s.fillRect(0, 0, W, H);
    }

    function dockIcon(s, i, x, y, z) {
      const defs = [
        ["#52b8ff", "#1565c0"], ["#4aa3ff", "#1e56b8"], ["#52a8ff", "#1d5ec4"], ["#2b65b8", "#13294b"],
        ["#23272e", "#101216"], ["#f5cb4c", "#d49b1e"], ["#e2e8f0", "#cbd5e1"], ["#94a3b8", "#64748b"],
      ];
      const gr = s.createLinearGradient(0, y, 0, y + z);
      gr.addColorStop(0, defs[i][0]);
      gr.addColorStop(1, defs[i][1]);
      s.fillStyle = gr;
      rr(s, x, y, z, z, z * 0.23);
      s.fill();
      s.save();
      s.lineCap = "round";
      s.lineJoin = "round";
      if (i === 0) {
        s.fillStyle = "#f1f5f9";
        rr(s, x + z * 0.2, y + z * 0.2, z * 0.6, z * 0.6, z * 0.18);
        s.fill();
        s.fillStyle = "#1e293b";
        s.fillRect(x + z * 0.36, y + z * 0.36, z * 0.05, z * 0.14);
        s.fillRect(x + z * 0.59, y + z * 0.36, z * 0.05, z * 0.14);
        s.strokeStyle = "#1e293b";
        s.lineWidth = z * 0.04;
        s.beginPath();
        s.arc(x + z * 0.5, y + z * 0.5, z * 0.17, 0.25 * Math.PI, 0.75 * Math.PI);
        s.stroke();
      } else if (i === 1) {
        s.strokeStyle = "#ffffff";
        s.lineWidth = z * 0.06;
        s.beginPath();
        s.arc(x + z * 0.5, y + z * 0.5, z * 0.3, 0, Math.PI * 2);
        s.stroke();
        s.fillStyle = "#ff5f57";
        s.beginPath();
        s.moveTo(x + z * 0.66, y + z * 0.34);
        s.lineTo(x + z * 0.53, y + z * 0.53);
        s.lineTo(x + z * 0.47, y + z * 0.47);
        s.closePath();
        s.fill();
        s.fillStyle = "#ffffff";
        s.beginPath();
        s.moveTo(x + z * 0.34, y + z * 0.66);
        s.lineTo(x + z * 0.47, y + z * 0.47);
        s.lineTo(x + z * 0.53, y + z * 0.53);
        s.closePath();
        s.fill();
      } else if (i === 2) {
        s.fillStyle = "#ffffff";
        rr(s, x + z * 0.2, y + z * 0.28, z * 0.6, z * 0.44, z * 0.06);
        s.fill();
        s.strokeStyle = "#2563eb";
        s.lineWidth = z * 0.04;
        s.beginPath();
        s.moveTo(x + z * 0.22, y + z * 0.32);
        s.lineTo(x + z * 0.5, y + z * 0.54);
        s.lineTo(x + z * 0.78, y + z * 0.32);
        s.stroke();
      } else if (i === 3) {
        s.fillStyle = "#7dd3fc";
        s.font = `700 ${z * 0.36}px ${MONO}`;
        s.textAlign = "center";
        s.textBaseline = "middle";
        s.fillText("</>", x + z / 2, y + z * 0.52);
      } else if (i === 4) {
        s.fillStyle = "#4ade80";
        s.font = `700 ${z * 0.34}px ${MONO}`;
        s.textAlign = "center";
        s.textBaseline = "middle";
        s.fillText(">_", x + z / 2, y + z * 0.52);
      } else if (i === 5) {
        s.fillStyle = "#fefce8";
        s.fillRect(x, y + z * 0.28, z, z * 0.72);
        s.strokeStyle = "#d9c87a";
        s.lineWidth = z * 0.025;
        for (let k = 0; k < 3; k++) {
          s.beginPath();
          s.moveTo(x + z * 0.16, y + z * (0.48 + k * 0.17));
          s.lineTo(x + z * 0.84, y + z * (0.48 + k * 0.17));
          s.stroke();
        }
      } else if (i === 6) {
        s.fillStyle = "#ef4444";
        s.fillRect(x, y, z, z * 0.3);
        s.fillStyle = "#1e293b";
        s.font = `600 ${z * 0.42}px ${UI}`;
        s.textAlign = "center";
        s.textBaseline = "middle";
        s.fillText(String(new Date().getDate()), x + z / 2, y + z * 0.65);
      } else {
        s.strokeStyle = "#f8fafc";
        s.lineWidth = z * 0.1;
        s.beginPath();
        s.arc(x + z * 0.5, y + z * 0.5, z * 0.2, 0, Math.PI * 2);
        s.stroke();
        s.lineWidth = z * 0.09;
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4;
          s.beginPath();
          s.moveTo(x + z * 0.5 + Math.cos(a) * z * 0.25, y + z * 0.5 + Math.sin(a) * z * 0.25);
          s.lineTo(x + z * 0.5 + Math.cos(a) * z * 0.33, y + z * 0.5 + Math.sin(a) * z * 0.33);
          s.stroke();
        }
      }
      s.restore();
    }

    function drawStatic(d) {
      const s = sg;
      s.clearRect(0, 0, W, H);
      const gr = s.createLinearGradient(0, 0, W, H);
      gr.addColorStop(0, "#111e38");
      gr.addColorStop(0.5, "#282e5c");
      gr.addColorStop(1, "#69354d");
      s.fillStyle = gr;
      s.fillRect(0, 0, W, H);
      blob(s, W * 0.18, H * 0.95, H * 0.78, "rgba(245,158,72,0.42)");
      blob(s, W * 0.86, H * 0.12, H * 0.82, "rgba(64,156,255,0.42)");
      blob(s, W * 0.55, H * 0.55, H * 0.58, "rgba(156,82,212,0.28)");
      s.fillStyle = "rgba(255,255,255,0.05)";
      s.beginPath();
      s.moveTo(0, H * 0.66);
      s.bezierCurveTo(W * 0.3, H * 0.52, W * 0.62, H * 0.82, W, H * 0.58);
      s.lineTo(W, H);
      s.lineTo(0, H);
      s.fill();
      s.fillStyle = "rgba(255,255,255,0.04)";
      s.beginPath();
      s.moveTo(0, H * 0.8);
      s.bezierCurveTo(W * 0.35, H * 0.7, W * 0.65, H * 0.95, W, H * 0.76);
      s.lineTo(W, H);
      s.lineTo(0, H);
      s.fill();

      const bw = Math.round(W * 0.4), bh = Math.round(H * 0.52);
      const bx = Math.round(W * 0.56), by = menuH + P(62);
      s.save();
      s.shadowColor = "rgba(0,0,0,0.5)";
      s.shadowBlur = P(24);
      s.shadowOffsetY = P(10);
      s.fillStyle = "#1a2230";
      rr(s, bx, by, bw, bh, P(10));
      s.fill();
      s.restore();
      s.save();
      rr(s, bx, by, bw, bh, P(10));
      s.clip();
      s.fillStyle = "#253042";
      s.fillRect(bx, by, bw, P(34));
      ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => {
        s.fillStyle = c;
        s.beginPath();
        s.arc(bx + P(16) + i * P(20), by + P(17), P(6), 0, Math.PI * 2);
        s.fill();
      });
      s.fillStyle = "#131924";
      rr(s, bx + bw * 0.22, by + P(7), bw * 0.56, P(20), P(7));
      s.fill();
      s.fillStyle = "#94a3b8";
      s.font = `${P(11)}px ${UI}`;
      s.textAlign = "center";
      s.textBaseline = "middle";
      s.fillText("localhost:3000", bx + bw * 0.5, by + P(17.5));
      s.fillStyle = "#e2e8f0";
      rr(s, bx + bw * 0.1, by + P(62), bw * 0.5, P(14), P(4));
      s.fill();
      s.fillStyle = "#64748b";
      for (let k = 0; k < 4; k++) {
        rr(s, bx + bw * 0.1, by + P(92 + k * 16), bw * (0.7 - (k % 2) * 0.18), P(7), P(3));
        s.fill();
      }
      s.fillStyle = "#3b82f6";
      rr(s, bx + bw * 0.1, by + P(170), bw * 0.26, P(26), P(8));
      s.fill();
      s.restore();

      s.fillStyle = "rgba(10,14,22,0.68)";
      s.fillRect(0, 0, W, menuH);
      s.fillStyle = "rgba(255,255,255,0.08)";
      s.fillRect(0, menuH - 1, W, 1);
      const my = menuH / 2 + 0.5;
      s.fillStyle = "#f1f5f9";
      s.beginPath();
      s.arc(P(17), my + P(1.5), P(4.3), 0, Math.PI * 2);
      s.arc(P(22.6), my + P(1.5), P(4.3), 0, Math.PI * 2);
      s.fill();
      s.beginPath();
      s.ellipse(P(21), my - P(4.6), P(2.6), P(1.4), -0.6, 0, Math.PI * 2);
      s.fill();
      s.textBaseline = "middle";
      s.textAlign = "left";
      s.font = `700 ${P(12.5)}px ${UI}`;
      s.fillText("Code", P(40), my);
      let mx = P(40) + s.measureText("Code").width + P(18);
      s.font = `${P(12.5)}px ${UI}`;
      ["Fichier", "Édition", "Sélection", "Présentation", "Aller", "Fenêtre", "Aide"].forEach((m) => {
        s.fillText(m, mx, my);
        mx += s.measureText(m).width + P(18);
      });
      const hh = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
      const dd = d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "");
      s.textAlign = "right";
      s.fillText(hh, W - P(14), my);
      const dw = s.measureText(hh).width;
      s.fillText(dd, W - P(14) - dw - P(12), my);
      const dateW = s.measureText(dd).width;
      let rx = W - P(14) - dw - P(12) - dateW - P(18);
      s.strokeStyle = "#f1f5f9";
      s.lineWidth = Math.max(1, P(1.1));
      rr(s, rx - P(22), my - P(5), P(20), P(10), P(2.6));
      s.stroke();
      s.fillStyle = "#4ade80";
      rr(s, rx - P(20), my - P(3), P(13), P(6), P(1.4));
      s.fill();
      s.fillStyle = "#f1f5f9";
      s.fillRect(rx - P(1.5), my - P(2), P(1.6), P(4));
      rx -= P(40);
      s.lineWidth = Math.max(1.2, P(1.5));
      s.lineCap = "round";
      for (let k = 1; k <= 3; k++) {
        s.beginPath();
        s.arc(rx - P(8), my + P(4.5), P(2.7 * k), -Math.PI * 0.8, -Math.PI * 0.2);
        s.stroke();
      }

      const z = P(40), gap = P(10), n = 8;
      const dw2 = n * z + (n + 1) * gap;
      const dx = Math.round((W - dw2) / 2), dy = H - dockH - P(8) + P(4);
      s.fillStyle = "rgba(15,23,42,0.52)";
      rr(s, dx, dy, dw2, dockH - P(4), P(16));
      s.fill();
      s.strokeStyle = "rgba(255,255,255,0.18)";
      s.lineWidth = 1;
      rr(s, dx + 0.5, dy + 0.5, dw2 - 1, dockH - P(4) - 1, P(16));
      s.stroke();
      for (let i = 0; i < n; i++) {
        const ix = dx + gap + i * (z + gap), iy = dy + P(5);
        dockIcon(s, i, ix, iy, z);
        if (i === 3 || i === 1) {
          s.fillStyle = "rgba(255,255,255,0.9)";
          s.beginPath();
          s.arc(ix + z / 2, dy + dockH - P(8), P(1.8), 0, Math.PI * 2);
          s.fill();
        }
      }
    }

    function drawWindow() {
      const s = wg;
      s.clearRect(0, 0, W, H);
      s.save();
      s.shadowColor = "rgba(0,0,0,0.65)";
      s.shadowBlur = P(36);
      s.shadowOffsetY = P(14);
      s.fillStyle = COL.bg;
      rr(s, wx, wy, ww, wh, P(10));
      s.fill();
      s.restore();

      s.save();
      rr(s, wx, wy, ww, wh, P(10));
      s.clip();
      s.fillStyle = COL.bg;
      s.fillRect(wx, wy, ww, wh);

      const tg = s.createLinearGradient(0, wy, 0, wy + tbH);
      tg.addColorStop(0, "#262f3f");
      tg.addColorStop(1, "#1c222e");
      s.fillStyle = tg;
      s.fillRect(wx, wy, ww, tbH);
      s.fillStyle = "rgba(0,0,0,0.45)";
      s.fillRect(wx, wy + tbH - 1, ww, 1);
      ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => {
        s.fillStyle = c;
        s.beginPath();
        s.arc(wx + P(16) + i * P(20), wy + tbH / 2, P(6), 0, Math.PI * 2);
        s.fill();
      });
      s.fillStyle = "#cbd5e1";
      s.font = `500 ${P(12)}px ${UI}`;
      s.textAlign = "center";
      s.textBaseline = "middle";
      s.fillText("portfolio.js — warm-code", wx + ww / 2, wy + tbH / 2 + 0.5);

      s.fillStyle = "#0e1219";
      s.fillRect(wx, wy + tbH, sideW, wh - tbH - sbH);
      s.fillStyle = "rgba(255,255,255,0.06)";
      s.fillRect(wx + sideW - 1, wy + tbH, 1, wh - tbH - sbH);
      s.textAlign = "left";
      s.fillStyle = "#7d8da3";
      s.font = `600 ${P(9.5)}px ${UI}`;
      s.fillText("EXPLORATEUR", wx + P(12), wy + tbH + P(16));
      const files = [["▾ warm-code", 0, false], ["index.html", 1, false], ["style.css", 1, false], ["portfolio.js", 1, true], ["animation-3d.js", 1, false]];
      files.forEach(([name, lvl, act], i) => {
        const fy = wy + tbH + P(38) + i * P(21);
        if (act) {
          s.fillStyle = "#1e2736";
          s.fillRect(wx, fy - P(10), sideW - 1, P(21));
        }
        s.fillStyle = act ? "#f8fafc" : "#94a3b8";
        s.font = `${P(11.5)}px ${UI}`;
        s.fillText(name, wx + P(14) + lvl * P(12), fy);
      });

      s.fillStyle = "#0b0f16";
      s.fillRect(ex, wy + tbH, ew, tabH);
      s.fillStyle = COL.bg;
      s.fillRect(ex, wy + tbH, P(132), tabH);
      s.fillStyle = "#ffd452";
      s.beginPath();
      s.arc(ex + P(14), wy + tbH + tabH / 2, P(3.5), 0, Math.PI * 2);
      s.fill();
      s.fillStyle = "#f1f5f9";
      s.font = `${P(11.5)}px ${UI}`;
      s.fillText("portfolio.js", ex + P(26), wy + tbH + tabH / 2 + 0.5);
      s.fillStyle = "#64748b";
      s.fillText("style.css", ex + P(148), wy + tbH + tabH / 2 + 0.5);

      s.fillStyle = "#172030";
      s.fillRect(wx, wy + wh - sbH, ww, sbH);
      s.fillStyle = "#5cd4ff";
      s.font = `600 ${P(10.5)}px ${UI}`;
      s.fillText("main", wx + P(12), wy + wh - sbH / 2 + 0.5);
      s.restore();

      s.strokeStyle = "rgba(255,255,255,0.14)";
      s.lineWidth = 1;
      rr(s, wx + 0.5, wy + 0.5, ww - 1, wh - 1, P(10));
      s.stroke();
    }

    let typed = 0, idx = 0, lines = [], total = 0, chars = 0, hold = 0, lastKey = "", minuteKey = -1;

    function load(i) {
      lines = SNIPPETS[i].map((t) => ({ text: t, tokens: tokenize(t) }));
      total = lines.reduce((s, l) => s + l.text.length + 1, 0);
      chars = 0;
      lastKey = "";
    }
    load(0);

    function draw(now) {
      const n = Math.floor(chars);
      let rem = n, last = 0, lastCol = 0;
      for (let li = 0; li < lines.length; li++) {
        const len = lines[li].text.length;
        if (rem >= len + 1 && li < lines.length - 1) {
          rem -= len + 1;
          last = li + 1;
          lastCol = 0;
        } else {
          last = li;
          lastCol = Math.min(rem, len);
          break;
        }
      }
      const start = Math.max(0, last - maxLines + 1);

      g.drawImage(sc, 0, 0);
      g.drawImage(wc, 0, 0);

      g.save();
      g.beginPath();
      g.rect(ex, ey, ew, eh);
      g.clip();
      g.font = font;
      g.textBaseline = "middle";
      const cw = g.measureText("M").width;
      const y0 = ey + lh * 0.9;
      for (let li = start; li <= last; li++) {
        const cy = y0 + (li - start) * lh;
        if (li === last) {
          g.fillStyle = COL.active;
          g.fillRect(ex, cy - lh / 2, ew, lh);
        }
        g.fillStyle = li === last ? "#cbd5e1" : COL.gutter;
        g.textAlign = "right";
        g.fillText(String(li + 1), ex + gutterW - fs * 0.9, cy);
        g.textAlign = "left";
        const limit = li === last ? lastCol : Infinity;
        let col = 0;
        for (const tk of lines[li].tokens) {
          if (col >= limit) break;
          const txt = tk.text.slice(0, limit - col);
          g.fillStyle = COL[tk.type];
          g.fillText(txt, ex + gutterW + col * cw, cy);
          col += tk.text.length;
        }
        if (li === last && Math.floor(now * 1.8) % 2 === 0) {
          g.fillStyle = COL.cursor;
          g.fillRect(ex + gutterW + lastCol * cw + 1, cy - lh * 0.4, Math.max(2, fs * 0.12), lh * 0.8);
        }
      }
      g.restore();

      g.fillStyle = "#94a3b8";
      g.font = `${P(10.5)}px ${UI}`;
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(`Ln ${last + 1}, Col ${lastCol + 1}     UTF-8     JavaScript`, wx + ww - P(12), wy + wh - sbH / 2 + 0.5);
      tex.needsUpdate = true;
    }

    function update(dt, now) {
      const m = Math.floor(Date.now() / 60000);
      if (m !== minuteKey) {
        minuteKey = m;
        drawStatic(new Date());
        lastKey = "";
      }
      if (hold > 0) {
        hold -= dt;
        if (hold <= 0) {
          idx = (idx + 1) % SNIPPETS.length;
          load(idx);
        }
      } else {
        chars += dt * 25 * (0.72 + 0.34 * Math.abs(Math.sin(now * 1.7)) + 0.08 * Math.sin(now * 4.1));
        if (chars >= total) {
          chars = total;
          hold = 3;
        }
      }
      if (api.onType && Math.floor(chars) > typed) {
        const full = lines.map((l) => l.text).join("\n");
        for (let i = typed; i < Math.floor(chars); i++) if (!(full[i] === " " && full[i - 1] === " ")) api.onType(full[i]);
      }
      typed = Math.floor(chars);
      const k = `${Math.floor(chars)}|${Math.floor(now * 1.8) % 2}|${idx}|${m}`;
      if (k !== lastKey) {
        lastKey = k;
        draw(now);
      }
    }

    const api = { texture: tex, update, onType: null };
    drawWindow();
    update(0, 0);
    return api;
  }

  /* ------------------------------------------------------------------
   * 6. BUREAU (bois), TAPIS, MUR
   * ------------------------------------------------------------------ */
  const deskGroup = new T.Group();
  scene.add(deskGroup);

  function buildDesk() {
    const wood = woodTextures(Q.wood[0], Q.wood[1], maxAniso);
    const top = new T.Mesh(
      new T.BoxGeometry(7, 0.14, 3.4),
      phys({
        map: wood.map,
        bumpMap: wood.bump,
        bumpScale: 0.2,
        roughnessMap: wood.rough,
        roughness: 0.6,
        metalness: 0.0,
        clearcoat: 0.18,
        clearcoatRoughness: 0.42,
      })
    );
    loadPBR(ASSETS.desk, top.material, [1, 1]);
    top.position.set(0, -0.07, 0);
    top.castShadow = true;
    top.receiveShadow = true;
    deskGroup.add(top);

    const matWeave = weaveTextures(0x18202c, 24, 10, 11, 0.18);
    const mat = new T.Mesh(
      roundedBox(4.2, 1.5, 0.02, 0.04).rotateX(-Math.PI / 2),
      std({ color: 0xffffff, map: matWeave.map, roughness: 0.9, bumpMap: matWeave.bump, bumpScale: 0.24 })
    );
    mat.position.set(0, 0.011, 0.6);
    mat.receiveShadow = true;
    deskGroup.add(mat);

    buildWindowWall();

    const floorMap = wood.map.clone();
    floorMap.wrapS = floorMap.wrapT = T.RepeatWrapping;
    floorMap.repeat.set(8, 10);
    floorMap.needsUpdate = true;
    const floorMat = phys({ color: 0x6e5a48, map: floorMap, roughness: 0.62, clearcoat: 0.1, clearcoatRoughness: 0.45, envMapIntensity: 0.35 });
    loadPBR(ASSETS.floor, floorMat, [8, 10]);
    const floor = new T.Mesh(new T.PlaneGeometry(40, 30), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, FLOOR_Y, 4);
    floor.receiveShadow = true;
    scene.add(floor);
    const legMat = phys({ color: 0x1b2028, metalness: 0.72, roughness: 0.38 });
    const legH = -FLOOR_Y - 0.14;
    [[-3.3, -1.45], [3.3, -1.45], [-3.3, 1.45], [3.3, 1.45]].forEach(([x, z]) => {
      const leg = new T.Mesh(roundedBox(0.14, legH, 0.14, 0.02), legMat);
      leg.position.set(x, FLOOR_Y + legH / 2, z);
      leg.castShadow = true;
      leg.receiveShadow = true;
      deskGroup.add(leg);
    });
    const rail = new T.Mesh(roundedBox(6.6, 0.12, 0.1, 0.02), legMat);
    rail.position.set(0, -0.5, -1.45);
    rail.castShadow = true;
    deskGroup.add(rail);
  }

  /* ------------------------------------------------------------------
   * 7. ÉCRAN ULTRA-FIN + SOCLE
   * ------------------------------------------------------------------ */
  function buildMonitor(screenTex) {
    const alu = phys({ color: 0x7a8490, metalness: 0.8, roughness: 0.34, clearcoat: 0.1, clearcoatRoughness: 0.5 });

    const g = new T.Group();
    g.position.set(0, 1.34, -0.7);
    g.rotation.x = -0.045;

    const body = new T.Mesh(roundedBox(2.7, 1.58, 0.05, 0.03, 3), alu);
    g.add(body);

    const bezel = new T.Mesh(new T.PlaneGeometry(2.64, 1.52), std({ color: 0x050608, roughness: 0.22, metalness: 0.2 }));
    bezel.position.z = 0.0255;
    g.add(bezel);

    const screenMat = new T.MeshBasicMaterial({ map: screenTex, toneMapped: false });
    const screen = new T.Mesh(new T.PlaneGeometry(2.56, 1.44), screenMat);
    screen.position.z = 0.0265;
    g.add(screen);

    const [rc, rg] = makeCanvas(256, 144);
    const gl = rg.createLinearGradient(0, 0, 256, 144);
    gl.addColorStop(0, "rgba(255,255,255,0.06)");
    gl.addColorStop(0.4, "rgba(255,255,255,0.015)");
    gl.addColorStop(0.7, "rgba(255,255,255,0)");
    gl.addColorStop(1, "rgba(255,255,255,0.025)");
    rg.fillStyle = gl;
    rg.fillRect(0, 0, 256, 144);
    const glass = new T.Mesh(
      new T.PlaneGeometry(2.56, 1.44),
      new T.MeshBasicMaterial({ map: new T.CanvasTexture(rc), transparent: true, depthWrite: false, toneMapped: false })
    );
    glass.position.z = 0.0275;
    g.add(glass);

    const camDot = new T.Mesh(new T.CircleGeometry(0.009, 16), new T.MeshBasicMaterial({ color: 0x090d14 }));
    camDot.position.set(0, 0.755, 0.028);
    g.add(camDot);

    const neck = new T.Mesh(roundedBox(0.12, 0.5, 0.12, 0.025), alu);
    neck.position.set(0, -1.04, -0.02);
    g.add(neck);
    const foot = new T.Mesh(roundedBox(0.92, 0.045, 0.46, 0.025), alu);
    foot.position.set(0, -1.3175, 0.02);
    g.add(foot);

    shadowed(g, true, true);
    g.userData.screenMat = screenMat;
    scene.add(g);
    return g;
  }

  /* ------------------------------------------------------------------
   * 8. CLAVIER MÉCANIQUE DÉTAILLÉ
   * ------------------------------------------------------------------ */
  function keycapGeometry(w, h, d) {
    const SEG = 5, pos = [], idx = [];
    const ring = (rw, rd, y) => {
      const r = Math.min(0.024, rw * 0.25, rd * 0.25);
      [[1, -1], [-1, -1], [-1, 1], [1, 1]].forEach(([sx, sz], c) => {
        for (let i = 0; i < SEG; i++) {
          const a = (c + i / (SEG - 1)) * Math.PI / 2;
          pos.push(sx * (rw / 2 - r) + Math.cos(a) * r, y, sz * (rd / 2 - r) - Math.sin(a) * r);
        }
      });
    };
    const t = h / 2;
    const rings = [[0, 0, -t], [0.004, 0.004, -t + 0.008], [0.022, 0.026, t - 0.007], [0.027, 0.031, t - 0.002], [0.036, 0.04, t]]
      .map(([iw, id, y]) => [w - iw, d - id, y]);
    rings.push([(w - 0.04) * 0.72, (d - 0.044) * 0.72, t - 0.0035], [(w - 0.04) * 0.38, (d - 0.044) * 0.38, t - 0.0055]);
    rings.forEach((a) => ring(...a));
    const N = SEG * 4;
    for (let k = 0; k < rings.length - 1; k++)
      for (let i = 0; i < N; i++) {
        const a = k * N + i, b = k * N + ((i + 1) % N);
        idx.push(a, b, b + N, a, b + N, a + N);
      }
    const c = pos.length / 3, last = (rings.length - 1) * N;
    pos.push(0, t - 0.006, 0);
    for (let i = 0; i < N; i++) idx.push(last + i, last + ((i + 1) % N), c);
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  function buildKeyboard() {
    const kb = new T.Group();
    kb.position.set(KEYBOARD_POS.x + 0.2, KEYBOARD_POS.y, KEYBOARD_POS.z);
    kb.rotation.x = -0.025;
    scene.add(kb);

    const base = new T.Mesh(
      roundedBox(2.95, 0.095, 1.05, 0.045),
      phys({ color: 0x1b2028, metalness: 0.58, roughness: 0.42 })
    );
    base.position.y = 0.065;
    kb.add(base);

    const plate = new T.Mesh(
      roundedBox(2.9, 0.025, 1.0, 0.035),
      std({ color: 0x12151b, metalness: 0.45, roughness: 0.55 })
    );
    plate.position.y = 0.12;
    kb.add(plate);
    shadowed(base);

    const U = 0.158, GAP = 0.016, X0 = -9.125 * U;
    const keys = [], charKey = {}, geoCache = {};
    const keyGeo = (w, h, d) => {
      const id = `${w.toFixed(3)}|${h}|${d.toFixed(3)}`;
      return geoCache[id] || (geoCache[id] = keycapGeometry(w, h, d));
    };
    const legend = (text, dark) => {
      const [kc, kg] = makeCanvas(128, 128);
      kg.fillStyle = dark ? "#d7dce4" : "#171c25";
      kg.textAlign = "center";
      kg.textBaseline = "middle";
      const parts = text.split("|");
      parts.forEach((p, n) => {
        kg.font = `600 ${p.length > 2 ? 32 : parts.length > 1 ? 40 : 52}px "Helvetica Neue",Arial,sans-serif`;
        kg.fillText(p, 64, parts.length > 1 ? 40 + n * 50 : 64, 118);
      });
      const t = srgb(new T.CanvasTexture(kc));
      t.anisotropy = maxAniso;
      return t;
    };
    function addKey(u, row, wu, du, text, mat, chars) {
      const w = wu * U - GAP, d = du * U - GAP, h = 0.065, y = 0.17;
      const x = X0 + (u + wu / 2) * U, z = -0.495 + (row + du / 2) * U;
      const mesh = new T.Mesh(keyGeo(w, h, d), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      kb.add(mesh);
      let label = null;
      if (text) {
        const side = Math.min(w, d) * 0.88;
        label = new T.Mesh(new T.PlaneGeometry(side, side),
          new T.MeshBasicMaterial({ map: legend(text, mat !== MAT.key), transparent: true, depthWrite: false }));
        label.rotation.x = -Math.PI / 2;
        label.position.set(x, y + h / 2 + 0.001, z);
        kb.add(label);
      }
      const i = keys.length;
      keys.push({ mesh, label, x, z, u: u + wu / 2, baseY: y, labelY: label ? label.position.y : 0, depth: 0, typing: !!chars });
      [...(chars || "")].forEach((c) => { charKey[c] = i; });
      return i;
    }
    // [légende, largeur, caractères produits]
    const line = (u, row, list, mat) => list.forEach(([t, w, c, m]) => {
      if (t !== null) addKey(u, row, w, 1, t, m || mat, c);
      u += w;
    });
    const D = MAT.keyDark;
    line(0, 0, [["Échap", 1], [null, 0.67], ["F1", 1], ["F2", 1], ["F3", 1], ["F4", 1], [null, 0.665], ["F5", 1], ["F6", 1], ["F7", 1], ["F8", 1], [null, 0.665], ["F9", 1], ["F10", 1], ["F11", 1], ["F12", 1], [null, 0.25], ["Impr", 1], ["Arrêt", 1], ["Pause", 1]], D);
    line(0, 1.25, [["²", 1, "²"], ["1|&", 1, "&1"], ["2|é", 1, "é2~"], ['3|"', 1, '"3#'], ["4|'", 1, "'4{"], ["5|(", 1, "(5["], ["6|-", 1, "-6|"], ["7|è", 1, "è7`"], ["8|_", 1, "_8\\"], ["9|ç", 1, "ç9^"], ["0|à", 1, "à0@"], ["°|)", 1, ")]°"], ["+|=", 1, "=+}"], ["⌫", 2, "", D], [null, 0.25], ["Inser", 1, "", D], ["↖", 1, "", D], ["⇞", 1, "", D]], MAT.key);
    const letters = (str) => [...str].map((c) => [c.toUpperCase(), 1, c + c.toUpperCase()]);
    line(0, 2.25, [["Tab ⇥", 1.5, "", D], ...letters("azertyuiop"), ["^", 1, "^¨"], ["$", 1, "$¤"]], MAT.key);
    addKey(13.5, 2.25, 1.5, 2, "↵", D, "\n");
    line(15.25, 2.25, [["Suppr", 1], ["Fin", 1], ["⇟", 1]], D);
    line(0, 3.25, [["Verr Maj", 1.5, "", D], ...letters("qsdfghjklm"), ["%|ù", 1, "ù%"], ["µ|*", 1, "*µ"]], MAT.key);
    const lShift = addKey(0, 4.25, 1.25, 1, "⇧", D);
    line(1.25, 4.25, [[">|<", 1, "<>"], ...letters("wxcvbn"), ["?|,", 1, ",?"], [".|;", 1, ";."], ["/|:", 1, ":/"], ["§|!", 1, "!§"]], MAT.key);
    const rShift = addKey(12.25, 4.25, 2.75, 1, "⇧", D);
    addKey(16.25, 4.25, 1, 1, "↑", D);
    line(0, 5.25, [["Ctrl", 1.25], ["⊞", 1.25], ["Alt", 1.25]], D);
    const spaceIndex = addKey(3.75, 5.25, 6.25, 1, "", MAT.keyAccent, " ");
    line(10, 5.25, [["Alt Gr", 1.25], ["⊞", 1.25], ["☰", 1.25], ["Ctrl", 1.25], [null, 0.25], ["←", 1], ["↓", 1], ["→", 1]], D);

    let active = [];
    return {
      group: kb,
      keys,
      charKey,
      lShift,
      rShift,
      spaceIndex,
      press(i) {
        const k = keys[i];
        if (!k) return;
        k.depth = 1;
        if (!active.includes(i)) active.push(i);
      },
      update(dt) {
        if (!active.length) return;
        active = active.filter((i) => {
          const k = keys[i];
          k.depth = Math.max(0, k.depth - dt * 6);
          k.mesh.position.y = k.baseY - 0.018 * k.depth;
          if (k.label) k.label.position.y = k.labelY - 0.018 * k.depth;
          return k.depth > 0;
        });
      },
    };
  }

  /* ------------------------------------------------------------------
   * 9. BRAS ET MAINS
   * ------------------------------------------------------------------ */
  function organicPalm() {
    const g = new T.SphereGeometry(1, 32, 24);
    const p = g.attributes.position;
    const e = 0.55;
    const sg = (v) => Math.sign(v) * Math.pow(Math.abs(v), e);
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      x = sg(x);
      z = sg(z);
      const t = z * 0.5 + 0.5;
      if (y < 0) y *= 0.7;
      p.setXYZ(i, x * 0.21 * (1 - 0.26 * t), y * 0.06 * (1 + 0.25 * (1 - Math.abs(x))), z * 0.26);
    }
    g.computeVertexNormals();
    return g;
  }

  const jointSkins = new WeakMap();

  function buildFinger(lengths, radii, skin, nailMat) {
    const root = new T.Group();
    const joints = [];
    if (!jointSkins.has(skin)) {
      const j = skin.clone();
      j.color.setRGB(1, 0.88, 0.86);
      jointSkins.set(skin, j);
    }
    const jointSkin = jointSkins.get(skin);
    let parent = root;
    const rs = Q.radial, rsV = Math.max(8, (Q.radial * 0.75) | 0);
    lengths.forEach((len, i) => {
      const j = new T.Group();
      if (i > 0) j.position.z = -lengths[i - 1];
      parent.add(j);
      joints.push(j);
      const geo = new T.CylinderGeometry(radii[i + 1], radii[i], len, rs, 1);
      geo.rotateX(-Math.PI / 2);
      geo.translate(0, 0, -len / 2);
      const seg = new T.Mesh(geo, skin);
      seg.scale.y = 0.9;
      j.add(seg);
      const knuckle = new T.Mesh(new T.SphereGeometry(radii[i] * 1.02, rs, rsV), jointSkin);
      knuckle.scale.y = 0.9;
      j.add(knuckle);
      const crease = new T.Mesh(new T.TorusGeometry(radii[i] * 0.96, radii[i] * 0.012, 6, rs), jointSkin);
      crease.position.set(0, radii[i] * 0.1, 0);
      crease.scale.set(1, 0.55, 1.35);
      j.add(crease);
      parent = j;
    });
    const last = joints[joints.length - 1];
    const lLen = lengths[lengths.length - 1], rTip = radii[radii.length - 1];
    const tip = new T.Mesh(new T.SphereGeometry(rTip, rs, rsV), jointSkin);
    tip.position.z = -lLen;
    tip.scale.y = 0.9;
    last.add(tip);
    const nail = new T.Mesh(new T.SphereGeometry(1, 14, 10), nailMat);
    nail.scale.set(rTip * 0.75, rTip * 0.22, lLen * 0.38);
    nail.position.set(0, rTip * 0.78, -lLen * 0.62);
    last.add(nail);
    return { root, joints };
  }

  function buildArm(side, mats) {
    const arm = new T.Group();
    arm.rotation.y = -side * HAND.yaw;
    const hand = new T.Group();
    hand.rotation.x = HAND.pitch;
    arm.add(hand);

    const palm = new T.Mesh(organicPalm(), mats.skin);
    hand.add(palm);
    const thenar = new T.Mesh(new T.SphereGeometry(1, 18, 14), mats.skin);
    thenar.scale.set(0.09, 0.055, 0.14);
    thenar.position.set(side * 0.14, -0.005, 0.07);
    thenar.rotation.y = side * 0.35;
    hand.add(thenar);

    const DEF = [
      { len: [0.19, 0.11, 0.09], r: 0.046, z: -0.23, base: [-0.25, -0.42, -0.2] },
      { len: [0.21, 0.13, 0.1], r: 0.047, z: -0.245, base: [-0.22, -0.4, -0.2] },
      { len: [0.19, 0.12, 0.09], r: 0.044, z: -0.23, base: [-0.26, -0.42, -0.2] },
      { len: [0.15, 0.09, 0.08], r: 0.039, z: -0.2, base: [-0.3, -0.45, -0.22] },
    ];
    const fingers = DEF.map((d, i) => {
      const radii = [d.r, d.r * 0.92, d.r * 0.84, d.r * 0.76];
      const f = buildFinger(d.len, radii, mats.skin, mats.nail);
      const fx = side * (0.15 - i * 0.1);
      f.root.position.set(fx, 0.004, d.z);
      f.root.rotation.y = -side * (1.2 - i) * 0.04;
      hand.add(f.root);
      return { joints: f.joints, base: d.base, fx, active: false, phase: 0, pendingKey: -1, keys: [], seed: i * 1.7 + side };
    });

    const th = buildFinger([0.15, 0.13, 0.11], [0.054, 0.049, 0.044, 0.038], mats.skin, mats.nail);
    th.root.position.set(side * 0.15, -0.015, 0.06);
    th.root.rotation.set(-0.2, -side * 0.6, side * 0.12);
    hand.add(th.root);
    const thumb = { joints: th.joints, base: [-0.05, -0.12, -0.08], active: false, phase: 0, pendingKey: -1 };

    const wristY = -0.25 * Math.sin(HAND.pitch), wristZ = 0.25 * Math.cos(HAND.pitch);
    const fore = new T.Group();
    fore.position.set(0, wristY, wristZ);
    fore.rotation.set(-0.05, -side * 0.2, 0);
    arm.add(fore);

    const rs = Q.radial + 4;
    const skinLen = 0.46;
    const skinGeo = new T.CylinderGeometry(0.108, 0.09, skinLen, rs, 1);
    skinGeo.rotateX(Math.PI / 2);
    skinGeo.translate(0, 0, skinLen / 2);
    fore.add(new T.Mesh(skinGeo, mats.skin));

    const sleeveStart = 0.4, sleeveLen = 1.2;
    const sleeveGeo = new T.CylinderGeometry(0.168, 0.13, sleeveLen, rs + 4, 1, true);
    sleeveGeo.rotateX(Math.PI / 2);
    sleeveGeo.translate(0, 0, sleeveStart + sleeveLen / 2);
    const sleeve = new T.Mesh(sleeveGeo, mats.sleeve);
    sleeve.material.side = T.DoubleSide;
    fore.add(sleeve);
    const cuff = new T.Mesh(new T.TorusGeometry(0.132, 0.022, 8, rs + 8), mats.cuff);
    cuff.position.z = sleeveStart;
    fore.add(cuff);

    const elbowZ = sleeveStart + sleeveLen;
    const elbow = new T.Mesh(new T.SphereGeometry(0.168, rs, rsHalf(rs)), mats.sleeve);
    elbow.position.z = elbowZ;
    fore.add(elbow);
    const upper = new T.Group();
    upper.position.z = elbowZ;
    upper.rotation.set(-0.95, side * 0.15, 0);
    fore.add(upper);
    const upLen = 1.5;
    const upGeo = new T.CylinderGeometry(0.18, 0.168, upLen, rs + 4, 1, true);
    upGeo.rotateX(Math.PI / 2);
    upGeo.translate(0, 0, upLen / 2);
    const upMesh = new T.Mesh(upGeo, mats.sleeveUp);
    upper.add(upMesh);
    const shoulder = new T.Object3D();
    shoulder.position.z = upLen;
    upper.add(shoulder);

    shadowed(arm);
    return { side, arm, hand, fingers, thumb, shoulder, elbow: upper, upMesh };
  }
  function rsHalf(rs) { return Math.max(6, (rs * 0.7) | 0); }

  function buildHands(kb) {
    const sleeveKnit = knitTextures(COLORS.sleeve, 2, 2, 60);
    const cuffKnit = knitTextures(COLORS.cuff, 3, 1, 61);
    const mats = {
      skin: skinMaterial(),
      nail: phys({
        color: 0xffffff,
        map: nailTexture(),
        roughness: 0.34,
        metalness: 0,
        clearcoat: 0.4,
        clearcoatRoughness: 0.28,
      }),
      sleeve: std({
        color: 0xffffff,
        map: sleeveKnit.map,
        roughness: 1,
        roughnessMap: sleeveKnit.rough,
        bumpMap: sleeveKnit.bump,
        bumpScale: 0.2,
      }),
      cuff: std({
        color: 0xffffff,
        map: cuffKnit.map,
        roughness: 0.88,
        bumpMap: cuffKnit.bump,
        roughnessMap: cuffKnit.rough,
        bumpScale: 0.22,
      }),
    };
    mats.sleeveUp = mats.sleeve.clone();
    mats.sleeveUp.side = T.DoubleSide;
    const hands = [buildArm(1, mats), buildArm(-1, mats)];
    hands[0].arm.position.set(HAND.xLeft, HAND.y, HAND.z);
    hands[1].arm.position.set(HAND.xRight, HAND.y, HAND.z);
    hands.forEach((h) => scene.add(h.arm));

    const handKeys = [[], []];
    kb.keys.forEach((k, ki) => {
      if (!k.typing) return;
      const hi = k.x < 0.05 ? 0 : 1;
      handKeys[hi].push(ki);
      const h = hands[hi];
      let best = 0, bd = Infinity;
      h.fingers.forEach((f, fi) => {
        const d = Math.abs(k.x - (h.arm.position.x + f.fx));
        if (d < bd) { bd = d; best = fi; }
      });
      h.fingers[best].keys.push(ki);
    });
    hands.forEach((h, hi) =>
      h.fingers.forEach((f) => {
        if (!f.keys.length) f.keys.push(handKeys[hi][0]);
      })
    );
    hands[0].thumb.pendingKey = -1;
    hands[1].thumb.pendingKey = -1;
    hands.mats = mats;
    return hands;
  }

  /* ------------------------------------------------------------------
   * 9b. PERSONNAGE (vue de dos)
   * ------------------------------------------------------------------ */
  const sdLen = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };
  function sdEll(px, py, pz, cx, cy, cz, rx, ry, rz) {
    const x = px - cx, y = py - cy, z = pz - cz;
    const k0 = sdLen(x / rx, y / ry, z / rz);
    const k1 = sdLen(x / (rx * rx), y / (ry * ry), z / (rz * rz));
    return k1 < 1e-6 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  }
  function sdCone(px, py, pz, ax, ay, az, bx, by, bz, r1, r2) {
    const bax = bx - ax, bay = by - ay, baz = bz - az;
    const pax = px - ax, pay = py - ay, paz = pz - az;
    const h = clamp((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz), 0, 1);
    return sdLen(pax - bax * h, pay - bay * h, paz - baz * h) - lerp(r1, r2, h);
  }

  function meshFromSDF(sdf, min, max, cell, mat, uvScale, origin) {
    const nx = Math.ceil((max.x - min.x) / cell) + 1;
    const ny = Math.ceil((max.y - min.y) / cell) + 1;
    const nz = Math.ceil((max.z - min.z) / cell) + 1;
    const cx = nx - 1, cy = ny - 1, cz = nz - 1;
    const vals = new Float32Array(nx * ny * nz);
    let q = 0;
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) vals[q++] = sdf(min.x + i * cell, min.y + j * cell, min.z + k * cell);
    const V = (i, j, k) => vals[i + nx * (j + ny * k)];
    const CORN = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const vIndex = new Int32Array(cx * cy * cz).fill(-1);
    const pos = [];
    for (let k = 0; k < cz; k++)
      for (let j = 0; j < cy; j++)
        for (let i = 0; i < cx; i++) {
          const cv = CORN.map((c) => V(i + c[0], j + c[1], k + c[2]));
          let mask = 0;
          for (let c = 0; c < 8; c++) if (cv[c] < 0) mask |= 1 << c;
          if (mask === 0 || mask === 255) continue;
          let sx = 0, sy = 0, sz = 0, n = 0;
          for (const [a, b] of EDGES) {
            const va = cv[a], vb = cv[b];
            if (va < 0 !== vb < 0) {
              const t = va / (va - vb);
              sx += CORN[a][0] + (CORN[b][0] - CORN[a][0]) * t;
              sy += CORN[a][1] + (CORN[b][1] - CORN[a][1]) * t;
              sz += CORN[a][2] + (CORN[b][2] - CORN[a][2]) * t;
              n++;
            }
          }
          vIndex[i + cx * (j + cy * k)] = pos.length / 3;
          pos.push(min.x + (i + sx / n) * cell, min.y + (j + sy / n) * cell, min.z + (k + sz / n) * cell);
        }
    const idx = [];
    const C = (i, j, k) => vIndex[i + cx * (j + cy * k)];
    const quad = (a, b, c, d, inside) => {
      if (inside) idx.push(a, b, c, a, c, d);
      else idx.push(a, c, b, a, d, c);
    };
    for (let k = 0; k < nz; k++)
      for (let j = 0; j < ny; j++)
        for (let i = 0; i < nx; i++) {
          const a = V(i, j, k) < 0;
          if (i < nx - 1 && j > 0 && k > 0 && j < ny - 1 && k < nz - 1 && a !== V(i + 1, j, k) < 0)
            quad(C(i, j - 1, k - 1), C(i, j, k - 1), C(i, j, k), C(i, j - 1, k), a);
          if (j < ny - 1 && i > 0 && k > 0 && i < nx - 1 && k < nz - 1 && a !== V(i, j + 1, k) < 0)
            quad(C(i - 1, j, k - 1), C(i - 1, j, k), C(i, j, k), C(i, j, k - 1), a);
          if (k < nz - 1 && i > 0 && j > 0 && i < nx - 1 && j < ny - 1 && a !== V(i, j, k + 1) < 0)
            quad(C(i - 1, j - 1, k), C(i, j - 1, k), C(i, j, k), C(i - 1, j, k), a);
        }
    const nv = pos.length / 3;
    const nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
    const e = cell * 0.6;
    for (let v = 0; v < nv; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
      let gx = sdf(x + e, y, z) - sdf(x - e, y, z);
      let gy = sdf(x, y + e, z) - sdf(x, y - e, z);
      let gz = sdf(x, y, z + e) - sdf(x, y, z - e);
      const l = sdLen(gx, gy, gz) || 1;
      gx /= l; gy /= l; gz /= l;
      nor[v * 3] = gx; nor[v * 3 + 1] = gy; nor[v * 3 + 2] = gz;
      const ax = Math.abs(gx), ay = Math.abs(gy), az = Math.abs(gz);
      if (ax >= ay && ax >= az) { uv[v * 2] = z * uvScale; uv[v * 2 + 1] = y * uvScale; }
      else if (ay >= az) { uv[v * 2] = x * uvScale; uv[v * 2 + 1] = z * uvScale; }
      else { uv[v * 2] = x * uvScale; uv[v * 2 + 1] = y * uvScale; }
    }
    if (origin) for (let v = 0; v < nv; v++) { pos[v * 3] -= origin.x; pos[v * 3 + 1] -= origin.y; pos[v * 3 + 2] -= origin.z; }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new T.Float32BufferAttribute(nor, 3));
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new T.Mesh(g, mat);
    if (origin) m.position.copy(origin);
    return m;
  }

  function buildCharacter(hands) {
    const group = new T.Group();
    const M = hands.mats;
    scene.updateMatrixWorld(true);
    const sp = hands.map((h) => h.shoulder.getWorldPosition(new T.Vector3()));
    const ep = hands.map((h) => h.elbow.getWorldPosition(new T.Vector3()));
    const S = new T.Vector3().addVectors(sp[0], sp[1]).multiplyScalar(0.5);
    const halfW = Math.abs(sp[0].x - sp[1].x) / 2;
    const cell = IS_MOBILE ? 0.075 : 0.05;

    const skinF = M.skin.clone();
    const trouserWeave = weaveTextures(COLORS.trousers, 3, 3, 17, 0.1);
    const trouser = std({ color: 0xffffff, map: trouserWeave.map, roughness: 0.9, bumpMap: trouserWeave.bump, bumpScale: 0.14 });
    const shoe = std({ color: 0x9c968c, roughness: 0.65, bumpMap: noiseTexture(128, 30, 8, 18), bumpScale: 0.08 });
    const frame = phys({ color: 0x1b2028, metalness: 0.7, roughness: 0.38 });
    const chairWeave = weaveTextures(0x232a36, 14, 14, 9, 0.22);
    const fabric = std({ color: 0xffffff, map: chairWeave.map, roughness: 0.94, bumpMap: chairWeave.bump, bumpScale: 0.36 });

    const seatTop = FLOOR_Y + 2.4;
    const hip = new T.Vector3(0, seatTop + 0.25, S.z + 0.4);
    const top = new T.Vector3(0, S.y - 0.02, S.z + 0.06);
    const L = hip.distanceTo(top);
    const tilt = Math.atan2(hip.z - top.z, top.y - hip.y);
    const topR = halfW * 0.82, botR = halfW * 0.68, depthK = 0.56;
    const cth = Math.cos(tilt), sth = Math.sin(tilt);

    const clothSdf = (x, y, z) => {
      const dx = x - hip.x, dy = y - hip.y, dz = z - hip.z;
      const ly = dy * cth - dz * sth, lz = dy * sth + dz * cth;
      const waist = 1 - 0.15 * Math.exp(-Math.pow((ly - L * 0.38) / 0.34, 2));
      let d = sdCone(dx / waist, ly, lz / depthK, 0, 0, 0, 0, L, 0, botR, topR * 0.95) * depthK * waist;
      d = smin(d, sdEll(dx, ly, lz, 0, L - 0.12, 0, halfW * 0.86, 0.39, topR * depthK + 0.03), 0.2);
      d = smin(d, sdEll(dx, ly, lz, 0, -0.02, 0, botR * 1.08, 0.38, botR * 0.62), 0.2);
      for (let i = 0; i < 2; i++)
        d = smin(d, sdCone(x, y, z, sp[i].x, sp[i].y, sp[i].z, ep[i].x, ep[i].y, ep[i].z, 0.19, 0.165), 0.2);
      const fold = Math.exp(-Math.pow((ly - L * 0.3) / 0.45, 2));
      d += 0.012 * fold * Math.sin(ly * 17 + Math.sin(dx * 5) * 2.2);
      return d;
    };
    const torsoMat = M.sleeveUp.clone();
    ["map", "bumpMap", "roughnessMap"].forEach((slot) => {
      torsoMat[slot] = M.sleeveUp[slot].clone();
      torsoMat[slot].repeat.set(2, 2);
      torsoMat[slot].needsUpdate = true;
    });
    const cloth = meshFromSDF(
      clothSdf,
      new T.Vector3(-1.7, hip.y - 1.0, 2.55),
      new T.Vector3(1.7, S.y + 0.55, hip.z + 1.0),
      cell, torsoMat, 0.7, hip.clone()
    );
    group.add(cloth);
    const collar = new T.Mesh(new T.TorusGeometry(0.25, 0.07, 10, 24), M.sleeveUp);

    const head = new T.Group();
    head.position.set(0, S.y + 0.1, S.z + 0.02);
    head.rotation.x = -0.1;
    group.add(head);
    const skinSdf = (x, y, z) => {
      let d = sdCone(x, y, z, 0, -0.12, 0, 0, 0.62, 0, 0.21, 0.17);
      d = smin(d, sdEll(x, y, z, 0, 1.05, -0.04, 0.41, 0.58, 0.5), 0.16);
      d = smin(d, sdEll(x, y, z, 0, 0.78, -0.2, 0.3, 0.3, 0.3), 0.14);
      d = smin(d, sdEll(x, y, z, 0.43, 0.98, -0.02, 0.05, 0.12, 0.08), 0.05);
      d = smin(d, sdEll(x, y, z, -0.43, 0.98, -0.02, 0.05, 0.12, 0.08), 0.05);
      return d;
    };
    head.add(meshFromSDF(skinSdf, new T.Vector3(-0.65, -0.4, -0.8), new T.Vector3(0.65, 1.75, 0.65), IS_MOBILE ? 0.05 : 0.035, skinF, 1.0, null));
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.05;
    head.add(collar);

    const hc = Math.cos(0.1), hs = Math.sin(0.1);
    const hp = head.position;
    const dome = (x, y, z) => sdEll(x, y, z, 0, 1.08, -0.01, 0.445, 0.6, 0.54);
    const bodySdf = (x, y, z) => {
      const dx = x - hp.x, dy = y - hp.y, dz = z - hp.z;
      const ly = dy * hc - dz * hs, lz = dy * hs + dz * hc;
      return Math.min(clothSdf(x, y, z), skinSdf(dx, ly, lz), dome(dx, ly, lz));
    };
    const domeMat = std({ color: 0x1c110b, roughness: 0.55 });
    const scalp = new T.Mesh(new T.SphereGeometry(1, IS_MOBILE ? 20 : 32, 20), domeMat);
    scalp.scale.set(0.447, 0.602, 0.542);
    scalp.position.set(0, 1.08, -0.01);
    head.add(scalp);

    const hairMat = phys({ vertexColors: true, color: 0xffffff, roughness: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.4, metalness: 0, side: T.DoubleSide, envMapIntensity: 0.45 });
    const strands = IS_MOBILE ? 220 : 360, NSEG = 20, DS = 0.16;
    const hr = rng(2026);
    const hPos = [], hNor = [], hCol = [], hIdx = [], hUv = [];
    const [kc, kg] = makeCanvas(128, 256);
    const kr = rng(88);
    kg.lineCap = "round";
    for (let i = 0; i < 90; i++) {
      const x0 = i < 55 ? 30 + kr() * 68 : 6 + kr() * 116;
      const v = (165 + kr() * 90) | 0;
      kg.strokeStyle = `rgb(${v},${v},${v})`;
      kg.lineWidth = 1.6 + kr() * 2.4;
      kg.beginPath();
      kg.moveTo(x0, 256);
      kg.bezierCurveTo(x0 + kr() * 14 - 7, 170, x0 + kr() * 14 - 7, 85, x0 + kr() * 18 - 9, kr() * 50);
      kg.stroke();
    }
    const hairTex = srgb(new T.CanvasTexture(kc));
    hairTex.anisotropy = maxAniso;
    hairMat.map = hairTex;
    hairMat.alphaTest = 0.3;
    hairMat.userData.cut = 0.3;
    const camFace = new T.Vector3(0, 0.35, 1).normalize();
    const palette = [[26, 16, 11], [38, 23, 15], [50, 31, 20], [66, 41, 26], [82, 52, 34]];
    for (let st = 0; st < strands; st++) {
      const cosT = lerp(Math.cos(0.12), Math.cos(1.95), hr());
      const sinT = Math.sqrt(1 - cosT * cosT);
      const phi = lerp(-0.3, Math.PI + 0.3, hr());
      const fly = st % 5 === 0;
      const clump = Math.round(phi * 7);
      const guideX = hp.x + Math.cos(clump / 7) * 0.5;
      const lx = sinT * Math.cos(phi) * 0.445 * 1.02, ly = 1.08 + cosT * 0.6 * 1.02, lz = -0.01 + sinT * Math.sin(phi) * 0.54 * 1.02;
      const p0 = new T.Vector3(hp.x + lx, hp.y + ly * hc + lz * hs, hp.z - ly * hs + lz * hc);
      const pts = [p0.clone()];
      const p = p0.clone();
      const off0 = (fly ? 0.07 : 0.03) + hr() * 0.045, phase = clump * 1.7 + hr() * 0.5, wob = (fly ? 0.022 : 0.009) + hr() * 0.009;
      const minY = 0.95 + hr() * 0.35;
      for (let j = 1; j <= NSEG; j++) {
        p.y -= DS;
        if (!fly && j > 3) p.x += (guideX - p.x) * 0.06;
        p.x += Math.sin(j * 0.55 + phase) * wob + (p.x - hp.x) * 0.012;
        p.z += Math.cos(j * 0.5 + phase) * wob * 0.5;
        const off = off0 * (1 - 0.4 * (j / NSEG));
        for (let it = 0; it < 3; it++) {
          const d = bodySdf(p.x, p.y, p.z) - off;
          if (d >= 0) break;
          const e = 0.02;
          let gx = bodySdf(p.x + e, p.y, p.z) - bodySdf(p.x - e, p.y, p.z);
          let gy = bodySdf(p.x, p.y + e, p.z) - bodySdf(p.x, p.y - e, p.z);
          let gz = bodySdf(p.x, p.y, p.z + e) - bodySdf(p.x, p.y, p.z - e);
          const gl = sdLen(gx, gy, gz) || 1;
          p.x -= (gx / gl) * d; p.y -= (gy / gl) * d; p.z -= (gz / gl) * d;
        }
        if (p.y < minY) break;
        pts.push(p.clone());
      }
      const n = pts.length;
      if (n < 4) continue;
      let col = palette[(hr() * palette.length * 0.999) | 0];
      if (hr() < 0.1) col = [98, 62, 40];
      const wRoot = (fly ? 0.016 : 0.07) * (0.75 + hr() * 0.5);
      const base = hPos.length / 3;
      for (let j = 0; j < n; j++) {
        const a = pts[Math.max(0, j - 1)], b = pts[Math.min(n - 1, j + 1)];
        const t = new T.Vector3().subVectors(b, a).normalize();
        const sv = new T.Vector3().crossVectors(t, camFace).normalize();
        const nv = new T.Vector3().crossVectors(sv, t).normalize();
        if (nv.dot(camFace) < 0) nv.negate();
        const u = j / (n - 1);
        const w = wRoot * (1 - 0.5 * u) * (1 - smooth(clamp((u - 0.82) / 0.18, 0, 1)));
        const shade = (0.95 + 0.25 * u + 0.4 * Math.exp(-Math.pow((u - 0.24) / 0.09, 2))) / 255;
        for (const sd of [-1, 1]) {
          hPos.push(pts[j].x + sv.x * sd * w, pts[j].y + sv.y * sd * w, pts[j].z + sv.z * sd * w);
          const nn = new T.Vector3().copy(nv).addScaledVector(sv, sd * 0.9).normalize();
          hNor.push(nn.x, nn.y, nn.z);
          hUv.push((sd + 1) / 2, 1 - u);
          hCol.push(col[0] * shade, col[1] * shade, col[2] * shade);
        }
      }
      for (let j = 0; j < n - 1; j++) {
        const i0 = base + j * 2;
        hIdx.push(i0, i0 + 1, i0 + 2, i0 + 1, i0 + 3, i0 + 2);
      }
    }
    const hg = new T.BufferGeometry();
    hg.setAttribute("position", new T.Float32BufferAttribute(hPos, 3));
    hg.setAttribute("normal", new T.Float32BufferAttribute(hNor, 3));
    hg.setAttribute("color", new T.Float32BufferAttribute(hCol, 3));
    hg.setAttribute("uv", new T.Float32BufferAttribute(hUv, 2));
    hg.setIndex(hIdx);
    const hair = new T.Mesh(hg, hairMat);
    group.add(hair);

    const knees = [-1, 1].map((sx) => new T.Vector3(sx * 0.5, seatTop + 0.28, 1.6));
    const ankles = [-1, 1].map((sx) => new T.Vector3(sx * 0.52, FLOOR_Y + 0.22, 1.75));
    const hipPs = [-1, 1].map((sx) => new T.Vector3(sx * 0.42, hip.y + 0.05, hip.z - 0.1));
    const legsSdf = (x, y, z) => {
      let d = sdEll(x, y, z, 0, hip.y, hip.z - 0.05, 0.95, 0.42, 0.7);
      for (let i = 0; i < 2; i++) {
        d = smin(d, sdCone(x, y, z, hipPs[i].x, hipPs[i].y, hipPs[i].z, knees[i].x, knees[i].y, knees[i].z, 0.34, 0.25), 0.15);
        d = smin(d, sdCone(x, y, z, knees[i].x, knees[i].y, knees[i].z, ankles[i].x, ankles[i].y, ankles[i].z, 0.25, 0.16), 0.1);
      }
      return d;
    };
    group.add(meshFromSDF(legsSdf, new T.Vector3(-1.4, FLOOR_Y + 0.05, 1.2), new T.Vector3(1.4, hip.y + 0.5, hip.z + 0.9), IS_MOBILE ? 0.08 : 0.06, trouser, 0.7, null));
    [-1, 1].forEach((sx) => {
      const foot = new T.Mesh(roundedBox(0.4, 0.22, 0.95, 0.07), shoe);
      foot.position.set(sx * 0.52, FLOOR_Y + 0.11, 1.45);
      group.add(foot);
    });

    const backFront = hip.z + botR * depthK + 0.12;
    const seatZ = backFront + 0.1 - 1.1;
    const seat = new T.Mesh(roundedBox(2.3, 0.3, 2.2, 0.1), fabric);
    seat.position.set(0, seatTop - 0.15, seatZ);
    group.add(seat);
    const backrest = new T.Mesh(roundedBox(2.1, 1.85, 0.18, 0.1), fabric);
    backrest.position.set(0, seatTop + 0.3 + 0.925, backFront + 0.09);
    backrest.rotation.x = 0.08;
    group.add(backrest);
    const post = new T.Mesh(roundedBox(0.28, 0.6, 0.14, 0.03), frame);
    post.position.set(0, seatTop + 0.05, backFront + 0.12);
    group.add(post);
    const liftH = seatTop - 0.3 - (FLOOR_Y + 0.35);
    const lift = new T.Mesh(new T.CylinderGeometry(0.1, 0.1, liftH, 14), frame);
    lift.position.set(0, FLOOR_Y + 0.35 + liftH / 2, seatZ);
    group.add(lift);
    const hub = new T.Mesh(new T.CylinderGeometry(0.17, 0.2, 0.3, 16), frame);
    hub.position.set(0, FLOOR_Y + 0.4, seatZ);
    group.add(hub);
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + Math.PI / 5;
      const arm = new T.Mesh(roundedBox(0.16, 0.1, 1.7, 0.03), frame);
      arm.position.set(Math.sin(a) * 0.85, FLOOR_Y + 0.3, seatZ + Math.cos(a) * 0.85);
      arm.rotation.y = a;
      group.add(arm);
      const wheel = new T.Mesh(new T.SphereGeometry(0.12, 10, 8), frame);
      wheel.position.set(Math.sin(a) * 1.7, FLOOR_Y + 0.12, seatZ + Math.cos(a) * 1.7);
      group.add(wheel);
    }

    shadowed(group);
    hair.receiveShadow = false;
    scene.add(group);

    const set = new Set([M.sleeveUp]);
    group.traverse((o) => { if (o.isMesh) set.add(o.material); });
    group.userData.fadeMats = [...set];

    group.userData.update = (t) => {
      const br = Math.sin(t * 1.6);
      cloth.scale.set(1 + br * 0.006, 1 + br * 0.004, 1 + br * 0.01);
      head.rotation.x = -0.1 + Math.sin(t * 0.5) * 0.01;
    };
    return group;
  }

  /* ------------------------------------------------------------------
   * 6b. FENÊTRE SUR NEW YORK, VILLE DE NUIT, LAMPE
   * ------------------------------------------------------------------ */
  function skyTexture(w, h) {
    const [c, g] = makeCanvas(w, h);
    const gr = g.createLinearGradient(0, 0, 0, h);
    [[0, "#030714"], [0.28, "#0b1738"], [0.48, "#1b2a63"], [0.62, "#46306b"], [0.74, "#8f4552"], [0.86, "#c96e3e"], [1, "#9c5639"]]
      .forEach(([t, col]) => gr.addColorStop(t, col));
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    const r = rng(5);
    for (let i = 0; i < 180; i++) {
      g.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.7})`;
      g.fillRect(r() * w, r() * h * 0.45, 1 + (r() < 0.14 ? 1 : 0), 1);
    }
    return srgb(new T.CanvasTexture(c));
  }

  function cityTexture(w, h, o) {
    const [c, g] = makeCanvas(w, h);
    const r = rng(o.seed);
    const ppu = w / 44;
    const Yc = (y) => ((23 - y) / 33) * h;
    const warm = [[255, 206, 110], [255, 232, 160], [255, 165, 78], [255, 242, 205]];
    const cool = [[130, 198, 255], [90, 170, 255]];

    const building = (x, bw, topY, tier) => {
      const y0 = Yc(topY), bh = h - y0;
      const gr = g.createLinearGradient(0, y0, 0, h);
      gr.addColorStop(0, o.top);
      gr.addColorStop(1, o.bottom);
      g.fillStyle = gr;
      g.fillRect(x, y0, bw, bh);
      g.fillStyle = "rgba(140,185,255,0.07)";
      g.fillRect(x, y0, Math.max(1, bw * 0.03), bh);
      const cell = o.cell * ppu;
      const office = r() < 0.3;
      const winW = office ? 0.82 : 0.4 + r() * 0.25, winH = office ? 0.36 : 0.45 + r() * 0.2;
      const cols = Math.max(1, Math.floor((bw - 4) / cell)), rows = Math.floor((bh - 6) / cell);
      for (let ry = 0; ry < rows; ry++) {
        const rowP = r() < 0.55 ? o.lit * 1.5 : o.lit * 0.35;
        for (let cx = 0; cx < cols; cx++) {
          if (r() > rowP) continue;
          const col = r() < (office ? 0.6 : 0.08) ? cool[(r() * 2) | 0] : warm[(r() * 4) | 0];
          g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.3 + r() * r() * 0.7})`;
          g.fillRect(x + 2 + cx * cell + cell * 0.18, y0 + 4 + ry * cell + cell * 0.22, cell * winW, cell * winH);
        }
      }
      if (!tier) {
        if (r() < 0.3) {
          const a = ppu * lerp(0.8, 2.6, r());
          g.fillStyle = o.top;
          g.fillRect(x + bw * 0.5, y0 - a, Math.max(1.5, ppu * 0.05), a);
          if (r() < 0.6) {
            g.fillStyle = "rgba(255,55,45,1)";
            g.beginPath();
            g.arc(x + bw * 0.5, y0 - a, Math.max(1.5, ppu * 0.07), 0, Math.PI * 2);
            g.fill();
          }
        }
        if (r() < 0.5 && bw > 3 * ppu) building(x + bw * 0.18, bw * 0.64, topY + lerp(0.8, 3.5, r()), true);
      }
    };

    let x = -r() * 3 * ppu;
    while (x < w) {
      const bw = lerp(o.wMin, o.wMax, r()) * ppu;
      building(x, bw, lerp(o.topMin, o.topMax, r()), false);
      x += bw + r() * o.gap * ppu;
    }

    if (o.landmark) {
      const cx = ((o.landmark + 46) / 44) * w;
      [[3.6, -10, 6.2], [2.6, 6.2, 8.8], [1.8, 8.8, 10.6], [1.1, 10.6, 11.8]].forEach(([tw, ya, yb], i) => {
        const x0 = cx - (tw * ppu) / 2, ytop = Yc(yb), hh = Yc(ya) - ytop;
        g.fillStyle = "#0d1524";
        g.fillRect(x0, ytop, tw * ppu, hh);
        if (i === 0) {
          const cell = 0.5 * ppu;
          for (let ry = 0; ry < Math.floor(hh / cell); ry++)
            for (let cc = 0; cc < Math.floor((tw * ppu - 4) / cell); cc++)
              if (r() < 0.6) {
                g.fillStyle = `rgba(255,216,135,${0.68 + r() * 0.32})`;
                g.fillRect(x0 + 2 + cc * cell + cell * 0.18, ytop + ry * cell + cell * 0.22, cell * 0.62, cell * 0.5);
              }
        } else {
          const fg = g.createLinearGradient(0, ytop, 0, ytop + hh);
          fg.addColorStop(0, "rgba(255,240,195,0.96)");
          fg.addColorStop(1, "rgba(255,190,95,0.9)");
          g.fillStyle = fg;
          g.fillRect(x0 + 2, ytop, tw * ppu - 4, hh);
        }
      });
      g.fillStyle = "rgba(255,242,205,0.98)";
      g.fillRect(cx - ppu * 0.12, Yc(13.4), ppu * 0.24, Yc(11.8) - Yc(13.4));
      g.fillStyle = "rgba(255,55,45,1)";
      g.beginPath();
      g.arc(cx, Yc(13.5), ppu * 0.1, 0, Math.PI * 2);
      g.fill();
    }

    if (o.bokeh) {
      g.save();
      g.globalCompositeOperation = "lighter";
      const bc = [[255, 185, 85], [255, 72, 55], [255, 238, 185], [85, 178, 255]];
      for (let i = 0; i < o.bokeh; i++) {
        const bx = r() * w, by = Yc(lerp(-9.5, -5, r())), br = ppu * lerp(0.14, 0.44, r());
        const col = bc[(r() * 4) | 0];
        const rg = g.createRadialGradient(bx, by, 0, bx, by, br);
        rg.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${0.25 + r() * 0.35})`);
        rg.addColorStop(0.75, `rgba(${col[0]},${col[1]},${col[2]},0.15)`);
        rg.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
        g.fillStyle = rg;
        g.beginPath();
        g.arc(bx, by, br, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }

    g.save();
    g.globalCompositeOperation = "source-atop";
    const hg = g.createLinearGradient(0, 0, 0, h);
    hg.addColorStop(0, `rgba(${o.haze[0]},${o.haze[1]},${o.haze[2]},${o.haze[3] * 0.6})`);
    hg.addColorStop(1, `rgba(${o.haze[0]},${o.haze[1]},${o.haze[2]},${o.haze[3]})`);
    g.fillStyle = hg;
    g.fillRect(0, 0, w, h);
    g.restore();

    const [tc, tg] = makeCanvas(w >> 3, h >> 3);
    tg.drawImage(c, 0, 0, w >> 3, h >> 3);
    g.save();
    g.globalCompositeOperation = "lighter";
    g.globalAlpha = o.bloom;
    g.drawImage(tc, 0, 0, w, h);
    g.restore();

    const tex = srgb(new T.CanvasTexture(c));
    tex.anisotropy = maxAniso;
    return tex;
  }

  function buildCity() {
    const cs = IS_MOBILE ? 0.5 : 1;
    const specs = [
      { z: -80, order: 0, sky: true },
      { z: -58, order: 1, w: 1024, h: 768, o: { seed: 11, top: "#18254a", bottom: "#22325c", wMin: 1.8, wMax: 4.8, topMin: 3, topMax: 15, gap: 0.15, cell: 0.55, lit: 0.38, haze: [48, 66, 116, 0.3], bloom: 0.16 } },
      { z: -40, order: 2, w: 2048, h: 1536, o: { seed: 23, top: "#0f172b", bottom: "#17213b", wMin: 2.2, wMax: 5.5, topMin: 0, topMax: 11, gap: 0.1, cell: 0.5, lit: 0.46, haze: [28, 42, 78, 0.16], bloom: 0.18, landmark: -26 } },
      { z: -22, order: 3, w: 2048, h: 1536, o: { seed: 37, top: "#080d18", bottom: "#0e1524", wMin: 3, wMax: 7, topMin: -4, topMax: 5, gap: 1.2, cell: 0.55, lit: 0.52, haze: [14, 22, 40, 0.07], bloom: 0.18 } },
      { z: -13, order: 4, w: 1536, h: 1152, o: { seed: 41, top: "#05080f", bottom: "#090e18", wMin: 5, wMax: 9, topMin: -9, topMax: -2, gap: 5, cell: 0.6, lit: 0.58, haze: [10, 15, 28, 0.03], bloom: 0.18, bokeh: 45 } },
    ];
    specs.forEach((sp) => {
      const sc = (3.4 - sp.z) / 43.4;
      const tex = sp.sky ? skyTexture(Math.round(512 * cs * 2), Math.round(384 * cs * 2))
        : cityTexture(Math.round(sp.w * cs), Math.round(sp.h * cs), sp.o);
      const mesh = new T.Mesh(
        new T.PlaneGeometry(44 * sc, 33 * sc),
        new T.MeshBasicMaterial({ map: tex, transparent: !sp.sky, depthWrite: !!sp.sky, fog: false, toneMapped: false })
      );
      mesh.position.set(-24 * sc, 1.55 + (6.5 - 1.55) * sc, sp.z);
      mesh.renderOrder = sp.order;
      scene.add(mesh);
    });
  }

  function buildWindowWall() {
    const bump = noiseTexture(256, 65, 1, 21);
    bump.repeat.set(0.14, 0.14);
    const wallMat = std({ color: COLORS.wall, roughness: 0.94, envMapIntensity: 0.18, bumpMap: bump, bumpScale: 0.34 });

    const shape = new T.Shape();
    shape.moveTo(-17, -4);
    shape.lineTo(17, -4);
    shape.lineTo(17, 12);
    shape.lineTo(-17, 12);
    shape.closePath();
    const hole = new T.Path();
    hole.moveTo(WIN.x0, WIN.y0);
    hole.lineTo(WIN.x0, WIN.y1);
    hole.lineTo(WIN.x1, WIN.y1);
    hole.lineTo(WIN.x1, WIN.y0);
    hole.closePath();
    shape.holes.push(hole);
    const wall = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: 0.4, bevelEnabled: false }), wallMat);
    wall.position.z = -3.1;
    wall.castShadow = true;
    wall.receiveShadow = true;
    scene.add(wall);
    loadPBR(ASSETS.wall, wallMat, [0.25, 0.25]);

    const alu = phys({ color: 0x0e1116, metalness: 0.88, roughness: 0.36, clearcoat: 0.12 });
    const ww = WIN.x1 - WIN.x0, wh = WIN.y1 - WIN.y0, t = 0.09, depth = 0.22, zc = -2.9;
    const cx = (WIN.x0 + WIN.x1) / 2, cy = (WIN.y0 + WIN.y1) / 2;
    const bar = (w, h, x, y) => {
      const m = new T.Mesh(roundedBox(w, h, depth, 0.012), alu);
      m.position.set(x, y, zc);
      m.castShadow = true;
      m.receiveShadow = true;
      scene.add(m);
    };
    bar(ww, t, cx, WIN.y0 + t / 2);
    bar(ww, t, cx, WIN.y1 - t / 2);
    bar(t, wh, WIN.x0 + t / 2, cy);
    bar(t, wh, WIN.x1 - t / 2, cy);
    bar(t * 0.8, wh - 2 * t, cx, cy);
    bar(ww - 2 * t, t * 0.8, cx, WIN.y0 + wh * 0.66);

    const gw = ww - 2 * t, gh = wh - 2 * t;
    const glassMat = phys({ color: 0xd8e6ff, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.06, envMapIntensity: 1.2, clearcoat: 0.8, clearcoatRoughness: 0.05, depthWrite: false, fog: false });
    [-2.94, -2.86].forEach((z) => {
      const pane = new T.Mesh(new T.BoxGeometry(gw, gh, 0.018), glassMat);
      pane.position.set(cx, cy, z);
      pane.renderOrder = 6;
      scene.add(pane);
    });
    const [rc, rgc] = makeCanvas(256, 256);
    const gl = rgc.createLinearGradient(0, 0, 256, 256);
    gl.addColorStop(0, "rgba(255,255,255,0.035)");
    gl.addColorStop(0.35, "rgba(255,255,255,0.015)");
    gl.addColorStop(0.6, "rgba(255,255,255,0)");
    gl.addColorStop(1, "rgba(255,185,115,0.04)");
    rgc.fillStyle = gl;
    rgc.fillRect(0, 0, 256, 256);
    const refl = new T.Mesh(
      new T.PlaneGeometry(gw, gh),
      new T.MeshBasicMaterial({ map: new T.CanvasTexture(rc), transparent: true, depthWrite: false, fog: false, toneMapped: false })
    );
    refl.position.set(cx, cy, -2.82);
    refl.renderOrder = 7;
    scene.add(refl);

    const sill = new T.Mesh(roundedBox(ww + 0.3, 0.07, 0.36, 0.015), std({ color: 0x565e6b, roughness: 0.65, bumpMap: noiseTexture(128, 38, 4, 24), bumpScale: 0.1 }));
    sill.position.set(cx, WIN.y0 - 0.035, -2.7 + 0.14);
    sill.castShadow = true;
    sill.receiveShadow = true;
    scene.add(sill);

    buildCity();
  }

  function buildLamp() {
    const lamp = new T.Group();
    const ceramic = phys({ color: 0xb8aea0, roughness: 0.32, clearcoat: 0.32, clearcoatRoughness: 0.25, bumpMap: noiseTexture(128, 22, 4, 29), bumpScale: 0.045 });
    const brass = phys({ color: 0xc2923e, metalness: 0.9, roughness: 0.24 });
    const shadeWeave = weaveTextures(0xe8be82, 12, 6, 31, 0.15);
    const profile = [[0, 0], [0.26, 0], [0.28, 0.03], [0.27, 0.12], [0.2, 0.34], [0.13, 0.5], [0.09, 0.62], [0.06, 0.7], [0, 0.7]]
      .map(([x, y]) => new T.Vector2(x, y));
    lamp.add(new T.Mesh(new T.LatheGeometry(profile, IS_MOBILE ? 24 : 40), ceramic));
    const neck = new T.Mesh(new T.CylinderGeometry(0.03, 0.03, 0.26, 12), brass);
    neck.position.y = 0.82;
    lamp.add(neck);
    const socket = new T.Mesh(new T.CylinderGeometry(0.06, 0.06, 0.1, 16), brass);
    socket.position.y = 1.0;
    lamp.add(socket);
    const bulb = new T.Mesh(
      new T.SphereGeometry(0.11, 20, 16),
      new T.MeshStandardMaterial({ color: 0xffdca8, emissive: 0xff9d36, emissiveIntensity: 2.2, roughness: 0.25 })
    );
    bulb.position.y = 1.15;
    lamp.add(bulb);
    const [gc, gg] = makeCanvas(4, 128);
    const sgr = gg.createLinearGradient(0, 0, 0, 128);
    sgr.addColorStop(0, "#5a4a3a");
    sgr.addColorStop(0.62, "#fff0d8");
    sgr.addColorStop(1, "#8a6a48");
    gg.fillStyle = sgr;
    gg.fillRect(0, 0, 4, 128);
    const shadeGlow = srgb(new T.CanvasTexture(gc));
    const shade = new T.Mesh(
      new T.CylinderGeometry(0.3, 0.5, 0.55, IS_MOBILE ? 28 : 48, 1, true),
      new T.MeshStandardMaterial({
        color: 0xffffff,
        map: shadeWeave.map,
        side: T.DoubleSide,
        emissive: 0xff8c24,
        emissiveIntensity: 0.6,
        emissiveMap: shadeGlow,
        roughness: 0.88,
        bumpMap: shadeWeave.bump,
        bumpScale: 0.28,
      })
    );
    shade.position.y = 1.18;
    lamp.add(shade);

    const [hc, hg] = makeCanvas(128, 128);
    const rg = hg.createRadialGradient(64, 64, 0, 64, 64, 64);
    rg.addColorStop(0, "rgba(255,188,96,0.95)");
    rg.addColorStop(0.35, "rgba(255,140,48,0.34)");
    rg.addColorStop(1, "rgba(255,120,35,0)");
    hg.fillStyle = rg;
    hg.fillRect(0, 0, 128, 128);
    const halo = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(hc), blending: T.AdditiveBlending, depthWrite: false, fog: false, transparent: true, opacity: 0.22 }));
    halo.scale.set(0.9, 0.9, 1);
    halo.position.y = 1.15;
    lamp.add(halo);

    lamp.position.set(-2.6, TOP, -0.95);
    lamp.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = o !== shade && o !== bulb;
        o.receiveShadow = true;
      }
    });
    scene.add(lamp);

    // Source 3 : la lampe de bureau chaleureuse
    const light = new T.PointLight(0xff9636, PHYS ? 8.5 : 2.1, PHYS ? 0 : 12, 2);
    light.position.set(-2.6, TOP + 1.15, -0.95);
    if (!IS_MOBILE) {
      light.castShadow = true;
      light.shadow.mapSize.set(1024, 1024);
      light.shadow.camera.near = 0.15;
      light.shadow.camera.far = 18;
      light.shadow.bias = -0.002;
      light.shadow.normalBias = 0.02;
    }
    scene.add(light);
    return lamp;
  }

  function leafGeometry(L, Wd) {
    const g = new T.PlaneGeometry(1, 1, 8, 20);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getX(i) * 2, s = p.getY(i) + 0.5;
      const w = Math.sin(Math.PI * Math.pow(s, 0.75)) * Wd;
      const z = t * w, y = s * L;
      const rib = Math.abs(t) < 0.01 ? -0.006 : 0;
      const wave = Math.sin(s * 11 + t * 2) * 0.006 * Math.abs(t);
      p.setXYZ(i, 0.55 * y * y / L - Math.abs(z) * 0.35 + rib + wave, y, z + Math.sin(s * 3) * 0.008);
    }
    g.computeVertexNormals();
    return g;
  }

  function buildPlant() {
    const plant = new T.Group();
    const potMat = phys({
      color: 0xa85232,
      roughness: 0.76,
      clearcoat: 0.05,
      bumpMap: noiseTexture(128, 45, 5, 71),
      bumpScale: 0.14,
    });
    const pts = [[0, 0], [0.15, 0], [0.18, 0.02], [0.235, 0.28], [0.245, 0.3], [0.225, 0.3], [0.2, 0.26]].map(([x, y]) => new T.Vector2(x, y));
    const pot = new T.Mesh(new T.LatheGeometry(pts, IS_MOBILE ? 20 : 36), potMat);
    pot.material.side = T.DoubleSide;
    plant.add(pot);
    const soil = new T.Mesh(new T.CircleGeometry(0.215, 24), std({ color: 0x261911, roughness: 1, bumpMap: noiseTexture(128, 95, 7, 72), bumpScale: 0.32 }));
    soil.rotation.x = -Math.PI / 2;
    soil.position.y = 0.255;
    plant.add(soil);

    const r = rng(77);
    const leafGeos = [leafGeometry(0.3, 0.075), leafGeometry(0.36, 0.085), leafGeometry(0.26, 0.07)];
    const leafTex1 = leafTextures("#2b783e", "#63b359", 73);
    const leafTex2 = leafTextures("#1f5e2e", "#509c48", 74);
    const leafMats = [
      phys({ color: 0xffffff, map: leafTex1.map, emissive: 0x2c4a12, emissiveMap: leafTex1.map, emissiveIntensity: 0.12, bumpMap: leafTex1.bump, bumpScale: 0.08, roughness: 0.48, clearcoat: 0.14, clearcoatRoughness: 0.4, side: T.DoubleSide }),
      phys({ color: 0xffffff, map: leafTex2.map, emissive: 0x2c4a12, emissiveMap: leafTex2.map, emissiveIntensity: 0.12, bumpMap: leafTex2.bump, bumpScale: 0.08, roughness: 0.5, clearcoat: 0.12, clearcoatRoughness: 0.42, side: T.DoubleSide }),
    ];
    const stemMat = std({ color: 0x3a7033, roughness: 0.68 });
    const N = IS_MOBILE ? 10 : 15;
    for (let k = 0; k < N; k++) {
      const holder = new T.Group();
      holder.position.y = 0.26;
      holder.rotation.y = (k / N) * Math.PI * 2 + r() * 0.4;
      const st = new T.Group();
      st.rotation.z = -(0.08 + r() * 0.42);
      holder.add(st);
      const Ls = 0.15 + r() * 0.2;
      const stem = new T.Mesh(new T.CylinderGeometry(0.006, 0.009, Ls, 6), stemMat);
      stem.position.y = Ls / 2;
      st.add(stem);
      const leaf = new T.Mesh(leafGeos[k % 3], leafMats[k % 2]);
      leaf.position.y = Ls;
      leaf.rotation.z = -(0.3 + r() * 0.5);
      leaf.rotation.y = (r() - 0.5) * 0.4;
      st.add(leaf);
      plant.add(holder);
    }
    const grainGeo = new T.DodecahedronGeometry(0.016, 0);
    const grainMat = std({ color: 0x3a281b, roughness: 1 });
    for (let k = 0; k < 60; k++) {
      const grain = new T.Mesh(grainGeo, grainMat);
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 0.19;
      grain.position.set(Math.cos(a) * d, 0.258, Math.sin(a) * d);
      grain.rotation.set(r() * 3, r() * 3, r() * 3);
      grain.scale.setScalar(0.4 + r() * 0.8);
      plant.add(grain);
    }
    plant.position.set(2.25, TOP, -0.5);
    plant.rotation.y = 0.4;
    return shadowed(plant);
  }

  function buildProps() {
    const props = new T.Group();
    deskGroup.add(props);

    const mug = new T.Group();
    const mugMat = phys({
      color: 0x1c427d,
      roughness: 0.2,
      metalness: 0.08,
      clearcoat: 0.75,
      clearcoatRoughness: 0.15,
      bumpMap: noiseTexture(128, 16, 4, 81),
      bumpScale: 0.025,
    });
    const mugBody = new T.Mesh(new T.CylinderGeometry(0.13, 0.11, 0.25, 32, 1, true), mugMat);
    mugBody.position.y = 0.125;
    mugMat.side = T.DoubleSide;
    mug.add(mugBody);
    const mugBottom = new T.Mesh(new T.CircleGeometry(0.11, 32), mugMat);
    mugBottom.rotation.x = -Math.PI / 2;
    mugBottom.position.y = 0.006;
    mug.add(mugBottom);
    const mugRim = new T.Mesh(new T.TorusGeometry(0.13, 0.009, 10, 32), mugMat);
    mugRim.rotation.x = Math.PI / 2;
    mugRim.position.y = 0.25;
    mug.add(mugRim);
    const coffee = new T.Mesh(new T.CircleGeometry(0.115, 32), phys({ color: 0x1f0f07, roughness: 0.14, clearcoat: 0.85 }));
    coffee.rotation.x = -Math.PI / 2;
    coffee.position.y = 0.225;
    mug.add(coffee);
    const handle = new T.Mesh(new T.TorusGeometry(0.09, 0.018, 12, 28), mugMat);
    handle.position.set(0.13, 0.14, 0);
    mug.add(handle);
    mug.position.set(-1.45, TOP, -0.8);
    mug.rotation.y = -0.2;
    shadowed(mug);
    props.add(mug);

    const notebook = new T.Group();
    const leather = weaveTextures(0x631e2b, 10, 12, 82, 0.12);
    const book = new T.Mesh(
      new T.BoxGeometry(0.65, 0.035, 0.85),
      phys({ color: 0xffffff, map: leather.map, roughness: 0.72, clearcoat: 0.08, bumpMap: leather.bump, bumpScale: 0.18 })
    );
    book.position.y = 0.018;
    notebook.add(book);
    const pages = new T.Mesh(
      new T.BoxGeometry(0.62, 0.012, 0.81),
      std({ color: 0xb8ae9c, roughness: 0.92, bumpMap: noiseTexture(128, 45, 10, 83), bumpScale: 0.08 })
    );
    pages.position.y = 0.039;
    notebook.add(pages);
    notebook.position.set(1.45, TOP, -0.85);
    notebook.rotation.y = -0.12;
    shadowed(notebook);
    props.add(notebook);

    const pencil = new T.Group();
    const shaft = new T.Mesh(
      new T.CylinderGeometry(0.012, 0.012, 0.65, 8),
      phys({ color: 0xd48e22, roughness: 0.44, clearcoat: 0.15, bumpMap: noiseTexture(128, 28, 4, 84), bumpScale: 0.045 })
    );
    shaft.rotation.z = Math.PI / 2;
    pencil.add(shaft);
    const graphite = new T.Mesh(new T.ConeGeometry(0.012, 0.06, 8), std({ color: 0x1b1e22, roughness: 0.78 }));
    graphite.rotation.z = -Math.PI / 2;
    graphite.position.x = 0.355;
    pencil.add(graphite);
    pencil.position.set(1.45, TOP + 0.06, -0.35);
    pencil.rotation.y = 0.08;
    pencil.rotation.z = 0.03;
    shadowed(pencil);
    props.add(pencil);

    const mouse = new T.Group();
    const mouseMat = phys({
      color: 0x1d232d,
      roughness: 0.3,
      metalness: 0.16,
      clearcoat: 0.2,
      bumpMap: noiseTexture(128, 22, 4, 85),
      bumpScale: 0.035,
    });
    const shell = new T.Mesh(new T.SphereGeometry(1, 28, 20), mouseMat);
    shell.scale.set(0.11, 0.055, 0.16);
    mouse.add(shell);
    const seam = new T.Mesh(new T.BoxGeometry(0.002, 0.003, 0.13), std({ color: 0x0b0e14, roughness: 0.5 }));
    seam.position.set(0, 0.052, -0.015);
    mouse.add(seam);
    const wheel = new T.Mesh(new T.BoxGeometry(0.018, 0.008, 0.03), phys({ color: 0x8b98a8, metalness: 0.68, roughness: 0.24 }));
    wheel.position.set(0, 0.054, -0.025);
    mouse.add(wheel);
    mouse.position.set(1.95, TOP + 0.04, 0.75);
    mouse.rotation.y = -0.25;
    shadowed(mouse);
    props.add(mouse);

    const plant = buildPlant();
    props.add(plant);

    return { mug, notebook, pencil, mouse, plant };
  }

  /* ------------------------------------------------------------------
   * 10b. IPHONE : dos visible, puis retournement et notification
   * ------------------------------------------------------------------ */
  function buildPhone() {
    const W = 0.42, H = 0.86, D = 0.045, X = -1.75, Z = 0.35;
    const Y0 = 0.022 + D / 2, Y1 = Y0 + 0.025;
    const phone = new T.Group();
    phone.position.set(X, Y0, Z);
    deskGroup.add(phone);

    const titanium = phys({ color: 0x8d8a85, metalness: 0.9, roughness: 0.3 });
    const backGlass = phys({ color: 0x23272f, metalness: 0.25, roughness: 0.28, clearcoat: 0.7, clearcoatRoughness: 0.12 });
    const lensGlass = phys({ color: 0x05070c, metalness: 0.4, roughness: 0.06, clearcoat: 1, envMapIntensity: 1.2 });
    const slab = (w, h, d, r, mat, x, y, z) => {
      const m = new T.Mesh(roundedBox(w, h, d, r).rotateX(-Math.PI / 2), mat);
      m.position.set(x, y, z);
      phone.add(m);
      return m;
    };
    slab(W, H, D, 0.07, titanium, 0, 0, 0);
    slab(W - 0.025, H - 0.025, 0.004, 0.06, backGlass, 0, D / 2, 0);
    slab(0.19, 0.19, 0.012, 0.05, backGlass, -0.09, D / 2 + 0.006, -0.31);
    const ringGeo = new T.CylinderGeometry(0.036, 0.036, 0.014, 24);
    const lensGeo = new T.CylinderGeometry(0.026, 0.026, 0.016, 24);
    [[-0.13, -0.352], [-0.13, -0.268], [-0.048, -0.31]].forEach(([x, z]) => {
      const ring = new T.Mesh(ringGeo, titanium);
      ring.position.set(x, D / 2 + 0.015, z);
      const lens = new T.Mesh(lensGeo, lensGlass);
      lens.position.set(x, D / 2 + 0.016, z);
      phone.add(ring, lens);
    });
    shadowed(phone);

    const CW = 512, CH = 1048;
    const face = (draw, y, opacity) => {
      const [c, g] = makeCanvas(CW * 1.5, CH * 1.5);
      g.scale(1.5, 1.5);
      draw(g);
      const tex = srgb(new T.CanvasTexture(c));
      tex.anisotropy = maxAniso;
      const mat = new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, opacity });
      const m = new T.Mesh(new T.PlaneGeometry(W - 0.03, H - 0.03).rotateX(Math.PI / 2).rotateY(Math.PI), mat);
      m.position.y = y;
      phone.add(m);
      return m;
    };
    const wall = face((g) => {
      const gr = g.createLinearGradient(0, 0, CW, CH);
      gr.addColorStop(0, "#1b2b4d");
      gr.addColorStop(1, "#080a12");
      g.fillStyle = gr;
      rr(g, 0, 0, CW, CH, 64);
      g.fill();
      g.fillStyle = "#000";
      rr(g, 181, 22, 150, 42, 21);
      g.fill();
      const UI = '-apple-system,"SF Pro Text","Helvetica Neue",Arial,sans-serif';
      const now = new Date();
      g.fillStyle = g.strokeStyle = "#fff";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.font = `600 128px ${UI}`;
      g.fillText(now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }), CW / 2, 190);
      g.font = `500 30px ${UI}`;
      g.fillText(now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }), CW / 2, 280);
      [8, 13, 18, 23].forEach((hh, i) => g.fillRect(352 + i * 9, 55 - hh, 6, hh));
      g.lineWidth = 3.5;
      [6, 13, 20].forEach((r) => { g.beginPath(); g.arc(410, 54, r, -Math.PI * 0.75, -Math.PI * 0.25); g.stroke(); });
      g.lineWidth = 2;
      rr(g, 434, 33, 44, 22, 6);
      g.stroke();
      rr(g, 437, 36, 30, 16, 3);
      g.fill();
      g.fillRect(480, 40, 3, 8);
      [96, CW - 96].forEach((x) => {
        g.fillStyle = "rgba(255,255,255,0.18)";
        g.beginPath();
        g.arc(x, 940, 48, 0, Math.PI * 2);
        g.fill();
      });
      g.fillStyle = "#fff";
      g.beginPath();
      [[82, 916], [110, 916], [104, 934], [104, 964], [88, 964], [88, 934]].forEach(([x, y]) => g.lineTo(x, y));
      g.fill();
      rr(g, 390, 926, 52, 34, 8);
      g.fill();
      g.fillRect(404, 919, 22, 9);
      g.fillStyle = "#1a2033";
      g.beginPath();
      g.arc(416, 943, 10, 0, Math.PI * 2);
      g.fill();
    }, -D / 2 - 0.001, 1);
    wall.material.color.setScalar(0);
    const note = face((g) => {
      const UI = '-apple-system,"SF Pro Text","Helvetica Neue",Arial,sans-serif';
      g.fillStyle = "rgba(44,48,60,0.88)";
      rr(g, 30, 340, CW - 60, 196, 38);
      g.fill();
      g.fillStyle = "#34c759";
      rr(g, 52, 364, 40, 40, 10);
      g.fill();
      g.fillStyle = "#fff";
      g.beginPath();
      g.ellipse(72, 383, 13, 11, 0, 0, Math.PI * 2);
      g.fill();
      g.textBaseline = "middle";
      g.font = `700 34px ${UI}`;
      g.fillText("Numero Inconnu", 106, 385, CW - 160);
      g.font = `400 30px ${UI}`;
      let line = "", y = 446;
      "T'es prêt, ils vont entrer dans ton mode ?".split(" ").forEach((word) => {
        const next = line ? line + " " + word : word;
        if (line && g.measureText(next).width > CW - 108) {
          g.fillText(line, 52, y);
          line = word;
          y += 42;
        } else line = next;
      });
      g.fillText(line, 52, y);
    }, -D / 2 - 0.002, 0);

    const glow = new T.PointLight(0xbcd4ff, 0, 1.5);
    glow.position.set(X, 0.4, Z);
    deskGroup.add(glow);

    const [sc, sg] = makeCanvas(128, 256);
    sg.shadowColor = "rgba(0,0,0,0.75)";
    sg.shadowBlur = 18;
    sg.shadowOffsetX = 200;
    sg.fillRect(-172, 28, 72, 200);
    const contact = new T.Mesh(
      new T.PlaneGeometry(W * 1.7, H * 1.25),
      new T.MeshBasicMaterial({ map: new T.CanvasTexture(sc), transparent: true, depthWrite: false })
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(X, 0.0225, Z);
    deskGroup.add(contact);

    // poses : posé -> basculé (les doigts passent dessous) -> lecture
    const X_AXIS = new T.Vector3(1, 0, 0), Y_AXIS = new T.Vector3(0, 1, 0);
    const flat = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI);
    const upright = new T.Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2).multiply(flat);
    const reading = new T.Quaternion().setFromAxisAngle(Y_AXIS, 0.3)
      .multiply(new T.Quaternion().setFromAxisAngle(X_AXIS, 1.37)).multiply(flat);
    const pRest = new T.Vector3(X, Y1, Z);
    const pRead = new T.Vector3(-0.78, 0.95, 1.55);
    // pose de la main exprimée dans le repère du téléphone
    const inverseUp = upright.clone().invert();
    const GRIP_Q = inverseUp.clone().multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), Math.PI / 2));
    const GRIP = new T.Vector3(-0.275, -0.18, 0.17).applyQuaternion(inverseUp);

    const h = hands[0];
    scene.updateMatrixWorld(true);
    const elbowRest = h.elbow.getWorldPosition(new T.Vector3());
    const armQ = new T.Quaternion();
    const wristLocal = h.arm.children[1].position.clone();
    const palmWrist = new T.Vector3(0, 0, 0.25);
    const wristRest = new T.Vector3(), restDir = new T.Vector3();
    const thumbRoot = h.thumb.joints[0].parent, thumbRest = thumbRoot.quaternion.clone(), straight = new T.Quaternion();
    const pPos = new T.Vector3(), pQ = new T.Quaternion(), qHand = new T.Quaternion(), qRest = new T.Quaternion();
    const wrist = new T.Vector3(), hand = new T.Vector3(), dir = new T.Vector3(), aim = new T.Quaternion(), inv = new T.Quaternion();
    const curl = [-1.5, -0.05, -0.05];
    const thumbGrip = [0, 0, 0];
    let released = true;

    return {
      update(k) {
        const step = (from, len) => smooth(clamp((k - from) / len, 0, 1));
        const on = step(0.02, 0.08), msg = step(0.08, 0.08);
        const w = step(0.2, 0.15) - step(0.85, 0.15);
        const lift = step(0.37, 0.15) - step(0.66, 0.16);
        const g = step(0.27, 0.09) - step(0.83, 0.09);
        wall.material.color.setScalar(on);
        note.material.opacity = msg;
        note.position.z = (1 - msg) * 0.03;

        phone.position.lerpVectors(pRest, pRead, lift);
        phone.position.y += Math.sin(Math.PI * lift) * 0.12;
        phone.quaternion.slerpQuaternions(flat, reading, lift);
        glow.intensity = (PHYS ? 0.3 : 0.12) * on;
        glow.position.copy(phone.position).y += 0.3;
        contact.material.opacity = 1 - clamp(lift * 4, 0, 1);

        h.busy = w > 0;
        if (w <= 0) {
          if (!released) {
            released = true;
            thumbRoot.quaternion.copy(thumbRest);
            h.hand.position.set(0, 0, 0);
            h.hand.rotation.set(HAND.pitch, 0, 0);
          }
          return;
        }
        released = false;

        // pose visée : la main reste solidaire du téléphone
        deskGroup.updateMatrixWorld();
        pPos.copy(phone.position).applyMatrix4(deskGroup.matrixWorld);
        pQ.copy(phone.quaternion).premultiply(deskGroup.quaternion);
        hand.copy(GRIP).applyQuaternion(pQ).add(pPos);
        pQ.multiply(GRIP_Q);
        wrist.copy(palmWrist).applyQuaternion(pQ).add(hand);
        armQ.copy(h.arm.quaternion);
        wristRest.copy(wristLocal).applyQuaternion(armQ).add(h.arm.position);
        restDir.copy(wristRest).sub(elbowRest).normalize();

        // mélange depuis la position de frappe
        qRest.setFromEuler(h.hand.rotation.set(HAND.pitch, 0, 0)).premultiply(armQ);
        qHand.slerpQuaternions(qRest, pQ, w);
        wrist.lerpVectors(wristRest, wrist, w);
        wrist.y += Math.sin(Math.PI * w) * 0.24;
        wrist.x -= Math.sin(Math.PI * w) * 0.12;

        // l'avant-bras pivote depuis le coude et se raccorde au poignet
        dir.copy(wrist).sub(elbowRest).normalize();
        aim.setFromUnitVectors(restDir, dir);
        h.arm.quaternion.copy(aim).multiply(armQ);
        h.arm.position.copy(wristLocal).applyQuaternion(h.arm.quaternion).negate().add(wrist);
        inv.copy(h.arm.quaternion).invert();
        h.hand.quaternion.copy(inv).multiply(qHand);
        h.hand.position.copy(palmWrist).applyQuaternion(qHand).negate().add(wrist).sub(h.arm.position).applyQuaternion(inv);

        h.fingers.forEach((f) => f.joints.forEach((j, i) => {
          j.rotation.x = lerp(j.rotation.x, curl[i], g);
          if (i === 0) j.rotation.y *= 1 - g;
        }));
        h.thumb.joints.forEach((j, i) => { j.rotation.x = lerp(j.rotation.x, thumbGrip[i], g); });
        thumbRoot.quaternion.slerpQuaternions(thumbRest, straight, w);
      },
    };
  }

  /* ------------------------------------------------------------------
   * 11. ASSEMBLAGE
   * ------------------------------------------------------------------ */
  const codeScreen = createCodeScreen();
  buildDesk();
  const monitor = buildMonitor(codeScreen.texture);
  const keyboard = buildKeyboard();
  const hands = buildHands(keyboard);
  const character = buildCharacter(hands);
  buildProps();
  buildLamp();
  const phone = buildPhone();

  /* ------------------------------------------------------------------
   * 12. ANIMATION DE FRAPPE
   * ------------------------------------------------------------------ */
  const SHIFTED = /[A-Z0-9?.\/§%µ°+>]/;
  function typeChar(c) {
    const ki = keyboard.charKey[c];
    if (ki === undefined) return;
    const key = keyboard.keys[ki], isSpace = ki === keyboard.spaceIndex;
    const left = isSpace ? Math.random() < 0.5 : key.u < 6.6;
    const h = hands[left ? 0 : 1];
    if (h.busy) return;
    if (SHIFTED.test(c)) keyboard.press(left ? keyboard.rShift : keyboard.lShift);
    let f = h.thumb;
    if (!isSpace) {
      const fi = left
        ? key.u < 2.8 ? 3 : key.u < 3.8 ? 2 : key.u < 4.8 ? 1 : 0
        : key.u < 8.8 ? 0 : key.u < 9.8 ? 1 : key.u < 10.8 ? 2 : 3;
      f = h.fingers[fi];
      const dx = keyboard.group.position.x + key.x - ((left ? HAND.xLeft : HAND.xRight) + f.fx);
      h.tx = clamp(dx, left ? -0.4 : -0.5, left ? 0.25 : 0.2);
      h.tz = clamp((key.z - 0.07) * 0.5, -0.14, 0.14);
      f.aim = clamp((h.tx - dx) * 1.4, -0.25, 0.25);
    }
    if (f.pendingKey >= 0) keyboard.press(f.pendingKey);
    f.active = true;
    f.phase = 0.2;
    f.pendingKey = ki;
  }
  codeScreen.onType = typeChar;

  // la main glisse en pivotant autour du coude (la manche reste raccordée)
  const Y_UP = new T.Vector3(0, 1, 0), swing = new T.Quaternion();
  function moveArm(h, dt) {
    if (!h.base) {
      scene.updateMatrixWorld(true);
      h.base = { pos: h.arm.position.clone(), q: h.arm.quaternion.clone(), elbow: h.elbow.getWorldPosition(new T.Vector3()) };
      h.dx = h.dz = h.tx = h.tz = 0;
    }
    const k = 1 - Math.exp(-dt * 8);
    h.dx += (h.tx - h.dx) * k;
    h.dz += (h.tz - h.dz) * k;
    const y = h.arm.position.y, b = h.base;
    swing.setFromAxisAngle(Y_UP, -Math.atan2(h.dx, b.elbow.z - b.pos.z));
    h.arm.position.copy(b.pos).sub(b.elbow).applyQuaternion(swing).add(b.elbow);
    h.arm.position.y = y;
    h.arm.position.z += h.dz;
    h.arm.quaternion.copy(swing).multiply(b.q);
  }

  function advance(f, dt) {
    if (!f.active) return 0;
    f.phase += dt * (7.2 + Math.sin(performance.now() * 0.0017 + (f.seed || 0)) * 0.45);
    if (f.pendingKey >= 0 && f.phase >= 0.4) {
      keyboard.press(f.pendingKey);
      f.pendingKey = -1;
    }
    if (f.phase >= 1) {
      f.active = false;
      f.phase = 0;
      return 0;
    }
    return Math.sin(f.phase * Math.PI);
  }

  function animateTyping(dt, t) {
    hands.forEach((h) => {
      let push = 0;
      h.fingers.forEach((f) => {
        const v = advance(f, dt);
        push = Math.max(push, v);
        const idle = Math.sin(t * 1.3 + f.seed) * 0.02;
        f.joints[0].rotation.x = f.base[0] + idle - 0.3 * v;
        f.joints[1].rotation.x = f.base[1] + idle * 0.6 - 0.2 * v;
        f.joints[2].rotation.x = f.base[2] - 0.1 * v;
        f.joints[0].rotation.y = (f.aim || 0) * v;
      });
      const tv = advance(h.thumb, dt);
      h.thumb.joints[0].rotation.x = h.thumb.base[0] - 0.2 * tv;
      h.thumb.joints[1].rotation.x = h.thumb.base[1] - 0.25 * tv;
      h.thumb.joints[2].rotation.x = h.thumb.base[2];
      h.arm.position.y = HAND.y + Math.sin(t * 1.9 + h.side) * 0.004 - push * 0.006;
      h.hand.rotation.x = HAND.pitch + Math.sin(t * 1.1 + h.side * 2) * 0.01;
      moveArm(h, dt);
    });
  }

  /* ------------------------------------------------------------------
   * 13. CAMÉRA : plan serré + zoom "dans l'écran" au scroll
   * ------------------------------------------------------------------ */
  const LOOK0 = { x: 0, y: 0.8, z: 0 };
  const LOOK1 = { x: 0, y: 1.34, z: -0.68 };
  const POS0 = { x: 0, y: 1.55, z: 3.4 };
  const POS1 = { x: 0, y: 1.34, z: 0.2 };
  const LOOK0T = { x: 0, y: -0.9, z: 1.6 };
  const T_DIST = 13.5, T_EL = 0.4;
  let third = false;
  let fit = 1;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

  function applyCamera(e) {
    let px, py, pz, lx, ly, lz;
    if (third) {
      px = 0; py = LOOK0T.y + T_DIST * Math.sin(T_EL); pz = LOOK0T.z + T_DIST * Math.cos(T_EL);
      lx = LOOK0T.x; ly = LOOK0T.y; lz = LOOK0T.z;
    } else {
      px = 0;
      py = LOOK0.y + (POS0.y - LOOK0.y) * fit;
      pz = LOOK0.z + (POS0.z - LOOK0.z) * fit;
      lx = LOOK0.x; ly = LOOK0.y; lz = LOOK0.z;
    }
    const ez = LOOK1.z + (POS1.z - LOOK1.z) * Math.min(fit, 1.8);
    cam.position.set(
      pointer.sx * (third ? 0.5 : 0.25) * (1 - e),
      lerp(py, POS1.y, e) + pointer.sy * 0.08 * (1 - e),
      lerp(pz, third ? POS1.z : ez, e)
    );
    cam.lookAt(lerp(lx, LOOK1.x, e), lerp(ly, LOOK1.y, e), lerp(lz, LOOK1.z, e));
    const fov = 45 + e * 8;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }

  let fadeA = 1;
  function setCharacterFade(a) {
    if (Math.abs(a - fadeA) < 0.004 && a > 0.004 && a < 0.996) return;
    fadeA = a;
    character.visible = third && a > 0.004;
    character.userData.fadeMats.forEach((m) => {
      m.opacity = a;
      const tr = a < 0.999;
      if (m.transparent !== tr) {
        m.transparent = tr;
        m.needsUpdate = true;
      }
      m.depthWrite = a > 0.6;
      if (m.userData.cut) m.alphaTest = m.userData.cut * a;
    });
  }

  function applyThirdState() {
    character.visible = third && fadeA > 0.004;
    hands.forEach((h) => { h.upMesh.visible = !third; });
    const R = third ? 7 : 4.5;
    Object.assign(key.shadow.camera, { left: -R, right: R, top: R, bottom: -R, far: third ? 30 : 22 });
    key.shadow.camera.updateProjectionMatrix();
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    cam.aspect = w / h;
    fit = clamp(1.05 / cam.aspect, 1, 2.4);
    const was = third;
    third = cam.aspect < 0.9;
    if (third !== was) applyThirdState();
    cam.updateProjectionMatrix();
  }
  let resizeTimer = 0;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 80);
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);
  resize();
  applyThirdState();

  if (!IS_MOBILE) {
    window.addEventListener(
      "pointermove",
      (e) => {
        pointer.x = (e.clientX / innerWidth) * 2 - 1;
        pointer.y = (e.clientY / innerHeight) * 2 - 1;
      },
      { passive: true }
    );
  }

  const progress = () => {
    const r = hero.getBoundingClientRect();
    const range = Math.max(r.height - innerHeight, innerHeight * 0.5);
    return clamp(-r.top / range, 0, 1);
  };

  /* ------------------------------------------------------------------
   * 14. FLASH FINAL
   * ------------------------------------------------------------------ */
  let flashEl = document.querySelector("#flash, #drive-flash, .drive-flash, [data-drive-flash]");
  if (!flashEl) {
    flashEl = document.createElement("div");
    flashEl.id = "scene-flash";
    flashEl.setAttribute("aria-hidden", "true");
    Object.assign(flashEl.style, {
      position: "fixed",
      inset: "0",
      zIndex: "30",
      pointerEvents: "none",
      background: "radial-gradient(circle at 50% 46%, #ffffff 0%, #f4f7fb 55%, #e6ecf3 100%)",
      willChange: "opacity",
    });
    document.body.appendChild(flashEl);
  }
  flashEl.style.animation = "none";
  flashEl.style.transition = "none";
  flashEl.style.opacity = "0";
  const setFlash = (v) => {
    flashEl.style.opacity = v < 0.002 ? "0" : v.toFixed(3);
  };

  /* ------------------------------------------------------------------
   * 15. BOUCLE DE RENDU
   * ------------------------------------------------------------------ */
  let cur = progress(), running = false, raf = 0, last = 0, inView = true;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const t = now / 1000;

    cur += (progress() - cur) * (1 - Math.exp(-dt * 5));
    const story = clamp((cur - 0.06) / 0.5, 0, 1);
    const q = cur < 0.06 ? cur : cur < 0.56 ? 0.06 + story * 0.06 : 0.12 + (cur - 0.56) * (0.88 / 0.44);
    const e = smooth(q);

    setCharacterFade(third ? 1 - smooth(clamp((e - 0.12) / 0.3, 0, 1)) : 1);

    const flash = smooth(clamp((q - 0.66) / 0.2, 0, 1)) * (1 - smooth(clamp((q - 0.88) / 0.12, 0, 1)));
    setFlash(flash);

    const opacity = 1 - clamp((q - 0.82) / 0.12, 0, 1);
    canvas.style.opacity = opacity;
    if (heroText) heroText.style.opacity = Math.max(0, 1 - cur * 3);
    if (opacity <= 0.001) return;

    pointer.sx += (pointer.x - pointer.sx) * 0.05;
    pointer.sy += (pointer.y - pointer.sy) * 0.05;

    animateTyping(dt, t);
    keyboard.update(dt);
    codeScreen.update(dt, t);
    phone.update(story);

    monitor.userData.screenMat.color.setScalar(1 + flash * 2.2);
    renderer.toneMappingExposure = EXPOSURE + flash * 0.9;

    if (character.visible) character.userData.update(t);
    deskGroup.rotation.y = e * 0.035;
    applyCamera(e);
    renderer.render(scene, cam);
  }

  function start() {
    if (running || !inView || document.hidden) return;
    running = true;
    cur = progress();
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() {
    running = false;
    cancelAnimationFrame(raf);
    setFlash(0);
  }

  if ("IntersectionObserver" in window) {
    new IntersectionObserver(
      (entries) => {
        inView = entries[0].isIntersecting;
        inView ? start() : stop();
      },
      { threshold: 0 }
    ).observe(hero);
  }
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  canvas.addEventListener("webglcontextlost", (ev) => {
    ev.preventDefault();
    stop();
  });
  canvas.addEventListener("webglcontextrestored", start);
  window.addEventListener("pagehide", () => {
    stop();
    renderer.dispose();
  });

  start();
})();