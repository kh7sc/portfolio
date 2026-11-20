/* =====================================================================
 * animation-3d.js — Portfolio "Warm Code"
 * Scène 3D : bureau en bois, plante, écran façon Mac avec fenêtre d'éditeur
 * de code animée, clavier détaillé, bras et mains articulés qui tapent.
 * Zoom avant au scroll jusque "dans" l'écran (flash lumineux uniquement
 * à la toute fin, pendant la transition vers À propos).
 * Prérequis HTML : <canvas id="scene3d"> + section #drive (hauteur > 100vh,
 * canvas en position sticky/fixed) + éventuellement .drive-text.
 * Three.js (global THREE) chargé avant ce script (r128 → r16x compatibles).
 * ===================================================================== */
(() => {
  "use strict";
  const canvas = document.getElementById("scene3d");
  if (!canvas || !window.THREE) return;
  const T = window.THREE;
  const hero = document.getElementById("drive") || canvas.parentElement;
  const heroText = document.querySelector(".drive-text");

  /* ------------------------------------------------------------------
   * 1. CONFIGURATION (tout le réglage fin est ici)
   * ------------------------------------------------------------------ */
  const IS_MOBILE =
    window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 768;

  const Q = IS_MOBILE
    ? { dpr: 1.5, shadow: 1024, radial: 8, screenW: 768, screenH: 432, wood: [768, 384], aa: (devicePixelRatio || 1) < 2 }
    : { dpr: 2, shadow: 2048, radial: 14, screenW: 1280, screenH: 720, wood: [1536, 768], aa: true };

  const COLORS = {
    fog: 0x131a26,
    wall: 0x8e939a,
    skin: 0xc08650,    // caramel doré, sous-tons chauds (base ; la texture de peau affine les nuances)
    sleeve: 0xd9d3c8,  // pull blanc cassé (contraste avec la peau et les cheveux sombres)
    cuff: 0xc4bdb0,
    trousers: 0x2c3138,
  };

  // Placement des mains (unité : 1 = ~19 cm). À ajuster si besoin.
  // xLeft / xRight : mains écartées d'environ une largeur de paume ; y : hauteur du poignet
  const HAND = { y: 0.5, z: 1.12, pitch: -0.15, yaw: 0.12, xLeft: -0.55, xRight: 0.55 };
  const KEYBOARD_POS = { x: 0, y: 0, z: 0.55 };
  const TOP = 0; // hauteur de la surface du bureau
  const FLOOR_Y = -3.85; // sol (bureau à ~73 cm de hauteur)
  // Ouverture de la fenêtre dans le mur (mur à z = -2,7), partie gauche de la pièce
  const WIN = { x0: -4.7, x1: -1.7, y0: 0.35, y1: 3.95 };
  const PHYS = (parseInt(T.REVISION, 10) || 0) >= 155; // unités d'éclairage physiques (candela) sur Three récent
  // Textures PBR externes (Poly Haven / ambientCG). Laisser "" = matériaux procéduraux intégrés.
  // Exemple : floor: "assets/textures/wood_floor/wood_floor" charge wood_floor_diff_2k.jpg, _nor_gl_2k.jpg, _rough_2k.jpg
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

  // Bruit de valeur 2D (lissé, périodique) pour les textures procédurales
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

  function makeCanvas(w, h) {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return [c, c.getContext("2d")];
  }

  // Rectangle à coins arrondis (chemin Canvas 2D)
  function rr(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  // Compatible anciennes (encoding) et nouvelles (colorSpace) versions de Three
  function srgb(tex) {
    if ("colorSpace" in tex) tex.colorSpace = T.SRGBColorSpace;
    else tex.encoding = T.sRGBEncoding;
    return tex;
  }

  const std = (o) => new T.MeshStandardMaterial(Object.assign({ envMapIntensity: 0.55 }, o));
  const phys = (o) => new T.MeshPhysicalMaterial(Object.assign({ envMapIntensity: 0.65 }, o));

  function shadowed(obj, cast = true, receive = true) {
    obj.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = cast;
        o.receiveShadow = receive;
      }
    });
    return obj;
  }

  // Boîte aux arêtes arrondies (ExtrudeGeometry biseautée) — dimensions exactes w×h×d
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
   * 3. TEXTURES PROCÉDURALES
   * ------------------------------------------------------------------ */

  // Parquet / plateau en chêne : lames, veinage, fibres, pores, nœuds, joints
  function woodTextures(w, h, maxAniso) {
    const [c, g] = makeCanvas(w, h);
    const [bc, bg] = makeCanvas(w, h);
    const img = g.createImageData(w, h);
    const bimg = bg.createImageData(w, h);
    const n1 = valueNoise(7), n2 = valueNoise(19), n3 = valueNoise(31);
    const r = rng(42);
    const PL = 6, ph = h / PL, s = w / 1536; // s : échelle selon la résolution
    const tones = [[176, 128, 84], [160, 114, 72], [186, 138, 92], [150, 106, 66], [170, 122, 78], [180, 132, 88]];
    const planks = tones.map((t) => ({ tone: t, shade: 0.9 + r() * 0.2, off: r() * 100, joint: r() * w }));

    for (let y = 0; y < h; y++) {
      const pi = Math.min(PL - 1, Math.floor(y / ph));
      const P = planks[pi];
      const v = (y - pi * ph) / ph;
      for (let x = 0; x < w; x++) {
        const warp = n1(x * 0.0022 / s + P.off, y * 0.018 / s);
        const g1 = 0.5 + 0.5 * Math.sin((y * 0.13 / s) + warp * 11 + P.off);
        const g2 = 0.5 + 0.5 * Math.sin((y * 0.31 / s) + warp * 5);
        const fib = n2(x * 0.01 / s, y * 0.9 / s);
        const pore = n3(x * 0.12 / s, y * 1.6 / s) > 0.78 ? 0.8 : 1;
        let k = (0.8 + 0.17 * g1 + 0.06 * g2 + 0.12 * (fib - 0.5)) * P.shade * pore;
        let b = 0.5 + 0.25 * (g1 - 0.5) + 0.2 * (fib - 0.5);
        if (v < 0.01 || v > 0.99 || Math.abs(x - P.joint) < 1.2 * s + 0.4) {
          k *= 0.45;
          b = 0;
        }
        const i = (y * w + x) * 4;
        img.data[i] = Math.min(255, P.tone[0] * k);
        img.data[i + 1] = Math.min(255, P.tone[1] * k);
        img.data[i + 2] = Math.min(255, P.tone[2] * k);
        img.data[i + 3] = 255;
        const bv = b * 255;
        bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = bv;
        bimg.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    bg.putImageData(bimg, 0, 0);

    // Quelques nœuds du bois (cernes elliptiques)
    for (let k = 0; k < 3; k++) {
      const cx = r() * w, cy = (0.15 + r() * 0.7) * h;
      for (let i = 2; i < 16; i += 2) {
        g.strokeStyle = `rgba(62,38,20,${0.42 - i * 0.02})`;
        g.lineWidth = 1.3 * s + 0.4;
        g.beginPath();
        g.ellipse(cx, cy, i * 2.6 * s, i * 0.95 * s, 0, 0, Math.PI * 2);
        g.stroke();
      }
    }
    const map = srgb(new T.CanvasTexture(c));
    map.anisotropy = maxAniso;
    const bump = new T.CanvasTexture(bc);
    bump.anisotropy = maxAniso;
    return { map, bump };
  }


  // Peau basanée : mouchetures de teinte, pores, rugosité variable (évite l'aspect plastique)
  function skinTextures(aniso) {
    const S = 256;
    const [c, g] = makeCanvas(S, S);
    const [bc, bg] = makeCanvas(S, S);
    const [rc, rgx] = makeCanvas(S, S);
    const img = g.createImageData(S, S), bimg = bg.createImageData(S, S), rimg = rgx.createImageData(S, S);
    const n1 = valueNoise(101), n2 = valueNoise(202), n3 = valueNoise(303);
    const r = rng(404);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const low = n1(x / 42, y / 42) - 0.5;
        const mid = n2(x / 11, y / 11) - 0.5;
        const fine = n3(x / 2.4, y / 2.4) - 0.5;
        const pore = r() < 0.02 ? 1 : 0;
        const k = 1 + low * 0.16 + mid * 0.07 + fine * 0.05 - pore * 0.12;
        const warm = 1 + low * 0.12; // zones plus rosées / plus ocre
        const i = (y * S + x) * 4;
        img.data[i] = clamp(192 * k * warm, 0, 255);
        img.data[i + 1] = clamp(134 * k, 0, 255);
        img.data[i + 2] = clamp(80 * k * (2 - warm), 0, 255);
        img.data[i + 3] = 255;
        const b = clamp(128 + fine * 110 + mid * 40 - pore * 70, 0, 255);
        bimg.data[i] = bimg.data[i + 1] = bimg.data[i + 2] = b;
        bimg.data[i + 3] = 255;
        const rv = clamp(150 + low * 80 + mid * 30, 90, 200); // rugosité effective ≈ 0,35–0,78
        rimg.data[i] = rimg.data[i + 1] = rimg.data[i + 2] = rv;
        rimg.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
    bg.putImageData(bimg, 0, 0);
    rgx.putImageData(rimg, 0, 0);
    const wrap = (t) => {
      t.wrapS = t.wrapT = T.MirroredRepeatWrapping; // pas de couture visible
      t.repeat.set(2, 2);
      t.anisotropy = aniso;
      return t;
    };
    return { map: wrap(srgb(new T.CanvasTexture(c))), bump: wrap(new T.CanvasTexture(bc)), rough: wrap(new T.CanvasTexture(rc)) };
  }

  function skinMaterial() {
    const t = skinTextures(maxAniso);
    return phys({
      color: 0xffffff, map: t.map, bumpMap: t.bump, bumpScale: 0.5,
      roughnessMap: t.rough, roughness: 1, metalness: 0,
      clearcoat: 0.08, clearcoatRoughness: 0.5,
      emissive: 0x4a1d0a, emissiveIntensity: 0.2, // léger "sous-cutané" chaud dans les ombres
      envMapIntensity: 0.4,
    });
  }

  // Cheveux noir châtain : base brun très sombre + reflets châtain en mèches fines

  function hairTexture() {
    const size = 1024;
    const [c, g] = makeCanvas(size, size);

    const r = rng(909);

    // Fond naturel brun foncé
    g.fillStyle = "#21150f";
    g.fillRect(0, 0, size, size);

    // Nuances naturelles des cheveux
    const palette = [
      "#120b08",
      "#1c100b",
      "#29180f",
      "#382317",
      "#493020",
      "#59402c"
    ];

    // Fibres naturelles, très fines et irrégulières
    for (let i = 0; i < 42000; i++) {
      const x = r() * size;
      const y = r() * size;
      const len = 20 + r() * 160;

      const wave = (r() - 0.5) * 5;
      const color = palette[(r() * palette.length) | 0];

      g.beginPath();
      g.moveTo(x, y);

      g.bezierCurveTo(
        x + wave,
        y + len * 0.33,
        x - wave * 0.6,
        y + len * 0.66,
        x + wave * 0.3,
        y + len
      );

      g.strokeStyle = color;
      g.globalAlpha = 0.08 + r() * 0.18;
      g.lineWidth = 0.25 + r() * 0.45;
      g.stroke();
    }

    // Reflets subtils et diffus
    for (let i = 0; i < 8000; i++) {
      const x = r() * size;
      const y = r() * size;
      const len = 15 + r() * 100;

      g.beginPath();
      g.moveTo(x, y);

      g.bezierCurveTo(
        x + 1,
        y + len * 0.3,
        x - 1,
        y + len * 0.7,
        x,
        y + len
      );

      g.strokeStyle = r() > 0.5 ? "#876044" : "#a07852";
      g.globalAlpha = 0.015 + r() * 0.045;
      g.lineWidth = 0.3 + r() * 0.4;
      g.stroke();
    }

    // Grain photographique très léger
    for (let i = 0; i < 18000; i++) {
      const x = r() * size;
      const y = r() * size;

      g.fillStyle = r() > 0.5 ? "#c3a080" : "#080503";
      g.globalAlpha = 0.015 + r() * 0.025;
      g.fillRect(x, y, 1, 1);
    }

    g.globalAlpha = 1;

    const t = srgb(new T.CanvasTexture(c));

    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.repeat.set(3, 1);
    t.anisotropy = maxAniso;
    t.colorSpace = T.SRGBColorSpace;
    t.needsUpdate = true;

    return t;
  }

  // Charge un jeu de textures PBR (Poly Haven / ambientCG) sur un matériau, si un chemin est fourni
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
    for (let i = 0; i < size * size; i++) {
      const v = 128 + (r() - 0.5) * amp;
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
      img.data[i * 4 + 3] = 255;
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
  const EXPOSURE = 1.0; // exposition normale (augmentée seulement pendant le flash final)
  renderer.toneMappingExposure = EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), IS_MOBILE ? 4 : 8);

  const scene = new T.Scene();
  scene.fog = new T.Fog(COLORS.fog, 22, 75);

  const cam = new T.PerspectiveCamera(45, 1, 0.05, 260);

  // Environnement procédural (réflexions réalistes sans fichier HDR)
  function buildEnvironment() {
    if (!T.PMREMGenerator) return null;
    try {
      const env = new T.Scene();
      const [c, g] = makeCanvas(8, 256);
      const gr = g.createLinearGradient(0, 0, 0, 256);
      gr.addColorStop(0, "#2a3858");
      gr.addColorStop(0.45, "#1a2440");
      gr.addColorStop(0.55, "#0f1522");
      gr.addColorStop(1, "#06080d");
      g.fillStyle = gr;
      g.fillRect(0, 0, 8, 256);
      const mapTex = new T.CanvasTexture(c);
      const dome = new T.Mesh(
        new T.SphereGeometry(30, 24, 16),
        new T.MeshBasicMaterial({ map: mapTex, side: T.BackSide })
      );
      env.add(dome);
      const softbox = (w, h, x, y, z, k, col = [0.6, 0.75, 1]) => {
        const m = new T.Mesh(
          new T.PlaneGeometry(w, h),
          new T.MeshBasicMaterial({ color: new T.Color(col[0], col[1], col[2]).multiplyScalar(k), side: T.DoubleSide })
        );
        m.position.set(x, y, z);
        m.lookAt(0, 0, 0);
        env.add(m);
      };
      softbox(6, 8, -14, 4, -4, 3.2); // lumière froide de la ville (fenêtre)
      softbox(4, 4, -9, 2, 3, 2.2, [1, 0.66, 0.34]); // lampe chaude (~2700 K)
      softbox(12, 3, 4, 14, 6, 1.4);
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

  // Éclairage studio chaleureux
  scene.add(new T.HemisphereLight(0x5f7399, 0x1d1a1a, 0.5));

  const key = new T.DirectionalLight(0xa9bbdc, 0.62);
  key.position.set(3.5, 5.5, 4.5);
  key.target.position.set(0, 0.4, 0.5);
  key.castShadow = true;
  key.shadow.mapSize.set(Q.shadow, Q.shadow);
  Object.assign(key.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 1, far: 22 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);

  const rim = new T.DirectionalLight(0x8aa0cc, 0.32);
  rim.position.set(-4, 3.5, -3);
  scene.add(rim);

  const fill = new T.DirectionalLight(0x5d6f93, 0.18);
  fill.position.set(-5, 2, 3);
  scene.add(fill);

  // Lueur de l'écran sur le clavier et les mains
  const screenLight = new T.PointLight(0xc8d8ff, PHYS ? 3 : 0.9, 6);
  screenLight.position.set(0, 1.2, 0.15);
  scene.add(screenLight);

  // Lumière froide de la ville : entre par la fenêtre (sur desktop, l'ouverture du mur découpe vraiment l'ombre)
  const winCenter = new T.Vector3((WIN.x0 + WIN.x1) / 2, (WIN.y0 + WIN.y1) / 2, -2.7);
  const cityDir = new T.Vector3(0.277, -0.282, 0.92).normalize();
  const cityLight = new T.DirectionalLight(0x7ea2e6, 0.75);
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

  // Matériaux partagés des touches
  const MAT = {
    key: std({ color: 0x4a5058, roughness: 0.55, metalness: 0.05 }),
    keyDark: std({ color: 0x2b3036, roughness: 0.55, metalness: 0.05 }),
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
    const [sc, sg] = makeCanvas(W, H); // décor : fond d'écran, barre des menus, Dock, fenêtre d'arrière-plan
    const [wc, wg] = makeCanvas(W, H); // cadre de la fenêtre de l'éditeur
    const tex = srgb(new T.CanvasTexture(cv));
    tex.minFilter = T.LinearFilter;
    tex.generateMipmaps = false;
    tex.anisotropy = maxAniso;

    const UI = '-apple-system,"SF Pro Text","Helvetica Neue",Arial,sans-serif';
    const MONO = '"JetBrains Mono","Fira Code","SF Mono",Menlo,Consolas,"Courier New",monospace';
    const COL = {
      bg: "#171b20", gutter: "#6b7580", plain: "#d4d9df", comment: "#7f8a96",
      string: "#b8c6a4", keyword: "#91a9c4", number: "#c2ad8a", func: "#d4dce5", type: "#a8b7c8",
      punct: "#9ba4ae", cursor: "#dbe4ed", active: "#1f252c",
    };

    // Géométrie de l'interface
    const menuH = P(24), tbH = P(30), tabH = P(26), sbH = P(22), dockH = P(54);
    const ww = Math.round(W * 0.67), wh = Math.round(H * 0.69);
    const wx = Math.round(W * 0.14), wy = menuH + P(34);
    const sideW = Math.round(ww * 0.2);
    const ex = wx + sideW, ey = wy + tbH + tabH, ew = ww - sideW, eh = wh - tbH - tabH - sbH;
    const fs = P(14), lh = Math.round(fs * 1.55);
    const gutterW = Math.round(fs * 3.2);
    const font = `${fs}px ${MONO}`;
    const maxLines = Math.floor((eh - lh * 0.4) / lh);

    /* --- Décor statique (redessiné seulement quand la minute change) --- */
    function blob(s, x, y, r, c) {
      const rg = s.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, c);
      rg.addColorStop(1, c.replace(/[\d.]+\)$/, "0)"));
      s.fillStyle = rg;
      s.fillRect(0, 0, W, H);
    }

    function dockIcon(s, i, x, y, z) {
      const defs = [
        ["#69c9ff", "#1c7fe3"], ["#59b8ff", "#2b6fe0"], ["#5fb8ff", "#2672e8"], ["#2a3340", "#141a22"],
        ["#2a2d33", "#15171b"], ["#ffe37f", "#f4c13f"], ["#ffffff", "#e7eaee"], ["#aeb6bf", "#7c858f"],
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
      if (i === 0) { // Finder
        s.fillStyle = "#f4f8fc";
        rr(s, x + z * 0.2, y + z * 0.2, z * 0.6, z * 0.6, z * 0.18);
        s.fill();
        s.fillStyle = "#26364a";
        s.fillRect(x + z * 0.36, y + z * 0.36, z * 0.05, z * 0.14);
        s.fillRect(x + z * 0.59, y + z * 0.36, z * 0.05, z * 0.14);
        s.strokeStyle = "#26364a";
        s.lineWidth = z * 0.04;
        s.beginPath();
        s.arc(x + z * 0.5, y + z * 0.5, z * 0.17, 0.25 * Math.PI, 0.75 * Math.PI);
        s.stroke();
      } else if (i === 1) { // Navigateur
        s.strokeStyle = "#ffffff";
        s.lineWidth = z * 0.06;
        s.beginPath();
        s.arc(x + z * 0.5, y + z * 0.5, z * 0.3, 0, Math.PI * 2);
        s.stroke();
        s.fillStyle = "#ff6b61";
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
      } else if (i === 2) { // Mail
        s.fillStyle = "#ffffff";
        rr(s, x + z * 0.2, y + z * 0.28, z * 0.6, z * 0.44, z * 0.06);
        s.fill();
        s.strokeStyle = "#3c86e8";
        s.lineWidth = z * 0.04;
        s.beginPath();
        s.moveTo(x + z * 0.22, y + z * 0.32);
        s.lineTo(x + z * 0.5, y + z * 0.54);
        s.lineTo(x + z * 0.78, y + z * 0.32);
        s.stroke();
      } else if (i === 3) { // Éditeur de code (actif)
        s.fillStyle = "#8db4e2";
        s.font = `700 ${z * 0.36}px ${MONO}`;
        s.textAlign = "center";
        s.textBaseline = "middle";
        s.fillText("</>", x + z / 2, y + z * 0.52);
      } else if (i === 4) { // Terminal
        s.fillStyle = "#d6dde5";
        s.font = `700 ${z * 0.34}px ${MONO}`;
        s.textAlign = "center";
        s.textBaseline = "middle";
        s.fillText(">_", x + z / 2, y + z * 0.52);
      } else if (i === 5) { // Notes
        s.fillStyle = "#fffdf5";
        s.fillRect(x, y + z * 0.28, z, z * 0.72);
        s.strokeStyle = "#e1d9b5";
        s.lineWidth = z * 0.025;
        for (let k = 0; k < 3; k++) {
          s.beginPath();
          s.moveTo(x + z * 0.16, y + z * (0.48 + k * 0.17));
          s.lineTo(x + z * 0.84, y + z * (0.48 + k * 0.17));
          s.stroke();
        }
      } else if (i === 6) { // Calendrier
        s.fillStyle = "#ff5d55";
        s.fillRect(x, y, z, z * 0.3);
        s.fillStyle = "#2a2f36";
        s.font = `600 ${z * 0.42}px ${UI}`;
        s.textAlign = "center";
        s.textBaseline = "middle";
        s.fillText(String(new Date().getDate()), x + z / 2, y + z * 0.65);
      } else { // Réglages
        s.strokeStyle = "#f2f4f6";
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
      // Fond d'écran : dégradé graphite avec lueurs douces
      const gr = s.createLinearGradient(0, 0, W, H);
      gr.addColorStop(0, "#1a222c");
      gr.addColorStop(0.55, "#2c3947");
      gr.addColorStop(1, "#4a4f57");
      s.fillStyle = gr;
      s.fillRect(0, 0, W, H);
      blob(s, W * 0.18, H * 0.95, H * 0.75, "rgba(214,196,168,0.34)");
      blob(s, W * 0.86, H * 0.12, H * 0.8, "rgba(130,162,196,0.30)");
      blob(s, W * 0.55, H * 0.55, H * 0.55, "rgba(90,104,122,0.25)");
      s.fillStyle = "rgba(255,255,255,0.045)";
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

      // Fenêtre d'arrière-plan (navigateur, inactif)
      const bw = Math.round(W * 0.4), bh = Math.round(H * 0.52);
      const bx = Math.round(W * 0.56), by = menuH + P(62);
      s.save();
      s.shadowColor = "rgba(0,0,0,0.4)";
      s.shadowBlur = P(24);
      s.shadowOffsetY = P(10);
      s.fillStyle = "#eceff2";
      rr(s, bx, by, bw, bh, P(10));
      s.fill();
      s.restore();
      s.save();
      rr(s, bx, by, bw, bh, P(10));
      s.clip();
      s.fillStyle = "#dcdfe4";
      s.fillRect(bx, by, bw, P(34));
      ["#c3c7cd", "#c3c7cd", "#c3c7cd"].forEach((c, i) => {
        s.fillStyle = c;
        s.beginPath();
        s.arc(bx + P(16) + i * P(20), by + P(17), P(6), 0, Math.PI * 2);
        s.fill();
      });
      s.fillStyle = "#f7f8fa";
      rr(s, bx + bw * 0.22, by + P(7), bw * 0.56, P(20), P(7));
      s.fill();
      s.fillStyle = "#8a929c";
      s.font = `${P(11)}px ${UI}`;
      s.textAlign = "center";
      s.textBaseline = "middle";
      s.fillText("localhost:3000", bx + bw * 0.5, by + P(17.5));
      s.fillStyle = "#2b3139";
      rr(s, bx + bw * 0.1, by + P(62), bw * 0.5, P(14), P(4));
      s.fill();
      s.fillStyle = "#b9bfc7";
      for (let k = 0; k < 4; k++) {
        rr(s, bx + bw * 0.1, by + P(92 + k * 16), bw * (0.7 - (k % 2) * 0.18), P(7), P(3));
        s.fill();
      }
      s.fillStyle = "#3b4350";
      rr(s, bx + bw * 0.1, by + P(170), bw * 0.24, P(26), P(8));
      s.fill();
      s.restore();

      // Barre des menus
      s.fillStyle = "rgba(14,18,24,0.5)";
      s.fillRect(0, 0, W, menuH);
      s.fillStyle = "rgba(255,255,255,0.08)";
      s.fillRect(0, menuH - 1, W, 1);
      const my = menuH / 2 + 0.5;
      s.fillStyle = "#f2f4f7"; // pomme stylisée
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
      s.font = `${P(12.5)}px ${UI}`;
      let mx = P(40) + s.measureText("Code").width + P(0);
      s.font = `700 ${P(12.5)}px ${UI}`;
      mx = P(40) + s.measureText("Code").width + P(18);
      s.font = `${P(12.5)}px ${UI}`;
      ["Fichier", "Édition", "Sélection", "Présentation", "Aller", "Fenêtre", "Aide"].forEach((m) => {
        s.fillText(m, mx, my);
        mx += s.measureText(m).width + P(18);
      });
      // Droite : batterie, wifi, date, heure
      const hh = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
      const dd = d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "");
      s.textAlign = "right";
      s.fillText(hh, W - P(14), my);
      const dw = s.measureText(hh).width;
      s.fillText(dd, W - P(14) - dw - P(12), my);
      const dateW = s.measureText(dd).width;
      let rx = W - P(14) - dw - P(12) - dateW - P(18);
      s.strokeStyle = "#f2f4f7";
      s.lineWidth = Math.max(1, P(1.1));
      rr(s, rx - P(22), my - P(5), P(20), P(10), P(2.6));
      s.stroke();
      s.fillStyle = "#f2f4f7";
      rr(s, rx - P(20), my - P(3), P(13), P(6), P(1.4));
      s.fill();
      s.fillRect(rx - P(1.5), my - P(2), P(1.6), P(4));
      rx -= P(40);
      s.lineWidth = Math.max(1.2, P(1.5));
      s.lineCap = "round";
      for (let k = 1; k <= 3; k++) {
        s.beginPath();
        s.arc(rx - P(8), my + P(4.5), P(2.7 * k), -Math.PI * 0.8, -Math.PI * 0.2);
        s.stroke();
      }

      // Dock
      const z = P(40), gap = P(10), n = 8;
      const dw2 = n * z + (n + 1) * gap;
      const dx = Math.round((W - dw2) / 2), dy = H - dockH - P(8) + P(4);
      s.fillStyle = "rgba(235,240,246,0.16)";
      rr(s, dx, dy, dw2, dockH - P(4), P(16));
      s.fill();
      s.strokeStyle = "rgba(255,255,255,0.22)";
      s.lineWidth = 1;
      rr(s, dx + 0.5, dy + 0.5, dw2 - 1, dockH - P(4) - 1, P(16));
      s.stroke();
      for (let i = 0; i < n; i++) {
        const ix = dx + gap + i * (z + gap), iy = dy + P(5);
        dockIcon(s, i, ix, iy, z);
        if (i === 3 || i === 1) { // applications ouvertes
          s.fillStyle = "rgba(255,255,255,0.85)";
          s.beginPath();
          s.arc(ix + z / 2, dy + dockH - P(8), P(1.8), 0, Math.PI * 2);
          s.fill();
        }
      }
    }

    /* --- Fenêtre de l'éditeur (cadre statique) --- */
    function drawWindow() {
      const s = wg;
      s.clearRect(0, 0, W, H);
      s.save();
      s.shadowColor = "rgba(0,0,0,0.55)";
      s.shadowBlur = P(36);
      s.shadowOffsetY = P(14);
      s.fillStyle = "#171b20";
      rr(s, wx, wy, ww, wh, P(10));
      s.fill();
      s.restore();

      s.save();
      rr(s, wx, wy, ww, wh, P(10));
      s.clip();
      s.fillStyle = COL.bg;
      s.fillRect(wx, wy, ww, wh);

      // Barre de titre + boutons de fenêtre
      const tg = s.createLinearGradient(0, wy, 0, wy + tbH);
      tg.addColorStop(0, "#2d333b");
      tg.addColorStop(1, "#23282f");
      s.fillStyle = tg;
      s.fillRect(wx, wy, ww, tbH);
      s.fillStyle = "rgba(0,0,0,0.4)";
      s.fillRect(wx, wy + tbH - 1, ww, 1);
      ["#ff5f57", "#febc2e", "#28c840"].forEach((c, i) => {
        s.fillStyle = c;
        s.beginPath();
        s.arc(wx + P(16) + i * P(20), wy + tbH / 2, P(6), 0, Math.PI * 2);
        s.fill();
      });
      s.fillStyle = "#aab2bc";
      s.font = `500 ${P(12)}px ${UI}`;
      s.textAlign = "center";
      s.textBaseline = "middle";
      s.fillText("portfolio.js — warm-code", wx + ww / 2, wy + tbH / 2 + 0.5);

      // Barre latérale (explorateur)
      s.fillStyle = "#13171c";
      s.fillRect(wx, wy + tbH, sideW, wh - tbH - sbH);
      s.fillStyle = "rgba(255,255,255,0.06)";
      s.fillRect(wx + sideW - 1, wy + tbH, 1, wh - tbH - sbH);
      s.textAlign = "left";
      s.fillStyle = "#7d8793";
      s.font = `600 ${P(9.5)}px ${UI}`;
      s.fillText("EXPLORATEUR", wx + P(12), wy + tbH + P(16));
      const files = [["▾ warm-code", 0, false], ["index.html", 1, false], ["style.css", 1, false], ["portfolio.js", 1, true], ["animation-3d.js", 1, false]];
      files.forEach(([name, lvl, act], i) => {
        const fy = wy + tbH + P(38) + i * P(21);
        if (act) {
          s.fillStyle = "#232a33";
          s.fillRect(wx, fy - P(10), sideW - 1, P(21));
        }
        s.fillStyle = act ? "#e3e8ee" : "#9aa4af";
        s.font = `${P(11.5)}px ${UI}`;
        s.fillText(name, wx + P(14) + lvl * P(12), fy);
      });

      // Onglets
      s.fillStyle = "#11151a";
      s.fillRect(ex, wy + tbH, ew, tabH);
      s.fillStyle = COL.bg;
      s.fillRect(ex, wy + tbH, P(132), tabH);
      s.fillStyle = "#d9b86a";
      s.beginPath();
      s.arc(ex + P(14), wy + tbH + tabH / 2, P(3.5), 0, Math.PI * 2);
      s.fill();
      s.fillStyle = "#dfe4ea";
      s.font = `${P(11.5)}px ${UI}`;
      s.fillText("portfolio.js", ex + P(26), wy + tbH + tabH / 2 + 0.5);
      s.fillStyle = "#7d8793";
      s.fillText("style.css", ex + P(148), wy + tbH + tabH / 2 + 0.5);

      // Barre d'état
      s.fillStyle = "#0f1318";
      s.fillRect(wx, wy + wh - sbH, ww, sbH);
      s.fillStyle = "#8a94a0";
      s.font = `${P(10.5)}px ${UI}`;
      s.fillText("main", wx + P(12), wy + wh - sbH / 2 + 0.5);
      s.restore();

      s.strokeStyle = "rgba(255,255,255,0.14)";
      s.lineWidth = 1;
      rr(s, wx + 0.5, wy + 0.5, ww - 1, wh - 1, P(10));
      s.stroke();
    }

    /* --- Frappe du code --- */
    let idx = 0, lines = [], total = 0, chars = 0, hold = 0, lastKey = "", minuteKey = -1;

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
        g.fillStyle = li === last ? "#a9b3be" : COL.gutter;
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

      g.fillStyle = "#8a94a0";
      g.font = `${P(10.5)}px ${UI}`;
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(`Ln ${last + 1}, Col ${lastCol + 1}     UTF-8     JavaScript`, wx + ww - P(12), wy + wh - sbH / 2 + 0.5);
      tex.needsUpdate = true;
    }

    function update(dt, now) {
      const m = Math.floor(Date.now() / 60000);
      if (m !== minuteKey) { // l'horloge de la barre des menus avance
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
      const k = `${Math.floor(chars)}|${Math.floor(now * 1.8) % 2}|${idx}|${m}`;
      if (k !== lastKey) {
        lastKey = k;
        draw(now);
      }
    }

    drawWindow();
    update(0, 0);
    return { texture: tex, update };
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
        map: wood.map, bumpMap: wood.bump, bumpScale: 0.6,
        roughness: 0.6, metalness: 0.0, clearcoat: 0.12, clearcoatRoughness: 0.55,
      })
    );
    loadPBR(ASSETS.desk, top.material, [1, 1]);
    top.position.set(0, -0.07, 0);
    top.castShadow = true;
    top.receiveShadow = true;
    deskGroup.add(top);

    const matBump = noiseTexture(128, 40, 6, 11);
    const mat = new T.Mesh(
      roundedBox(4.2, 1.5, 0.02, 0.04).rotateX(-Math.PI / 2),
      std({ color: 0x33383e, roughness: 0.92, bumpMap: matBump, bumpScale: 0.12 })
    );
    mat.position.set(0, 0.011, 0.6);
    mat.receiveShadow = true;
    deskGroup.add(mat);

    buildWindowWall(); // mur percé d'une vraie fenêtre + vue sur New York

    // Sol et pieds du bureau (visibles dans la vue de dos en portrait)
    const floorMap = wood.map.clone(); // parquet en lames
    floorMap.wrapS = floorMap.wrapT = T.RepeatWrapping;
    floorMap.repeat.set(8, 10);
    floorMap.needsUpdate = true;
    const floorMat = phys({ color: 0x8a7e72, map: floorMap, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4, envMapIntensity: 0.5 });
    loadPBR(ASSETS.floor, floorMat, [8, 10]);
    const floor = new T.Mesh(new T.PlaneGeometry(40, 30), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, FLOOR_Y, 4);
    floor.receiveShadow = true;
    scene.add(floor);
    const legMat = phys({ color: 0x2a2f35, metalness: 0.6, roughness: 0.45 });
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
    const alu = phys({ color: 0x8d969f, metalness: 0.72, roughness: 0.42, clearcoat: 0.08, clearcoatRoughness: 0.6 });

    const g = new T.Group();
    g.position.set(0, 1.34, -0.7);
    g.rotation.x = -0.045;

    const body = new T.Mesh(roundedBox(2.7, 1.58, 0.05, 0.03, 3), alu);
    g.add(body);

    const bezel = new T.Mesh(new T.PlaneGeometry(2.64, 1.52), std({ color: 0x050403, roughness: 0.25, metalness: 0.2 }));
    bezel.position.z = 0.0255;
    g.add(bezel);

    const screenMat = new T.MeshBasicMaterial({ map: screenTex, toneMapped: false });
    const screen = new T.Mesh(new T.PlaneGeometry(2.56, 1.44), screenMat);
    screen.position.z = 0.0265;
    g.add(screen);

    // Reflet discret sur la vitre
    const [rc, rg] = makeCanvas(256, 144);
    const gl = rg.createLinearGradient(0, 0, 256, 144);
    gl.addColorStop(0, "rgba(255,255,255,0.10)");
    gl.addColorStop(0.4, "rgba(255,255,255,0.02)");
    gl.addColorStop(0.7, "rgba(255,255,255,0)");
    gl.addColorStop(1, "rgba(255,255,255,0.04)");
    rg.fillStyle = gl;
    rg.fillRect(0, 0, 256, 144);
    const glass = new T.Mesh(
      new T.PlaneGeometry(2.56, 1.44),
      new T.MeshBasicMaterial({ map: new T.CanvasTexture(rc), transparent: true, depthWrite: false, toneMapped: false })
    );
    glass.position.z = 0.0275;
    g.add(glass);

    // Webcam discrète
    const camDot = new T.Mesh(new T.CircleGeometry(0.009, 16), new T.MeshBasicMaterial({ color: 0x111820 }));
    camDot.position.set(0, 0.755, 0.028);
    g.add(camDot);

    // Pied : le socle repose sur le bureau (y monde ≈ 0)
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
  function buildKeyboard() {
    const kb = new T.Group();
    kb.position.set(KEYBOARD_POS.x, KEYBOARD_POS.y, KEYBOARD_POS.z);
    kb.rotation.x = -0.025;
    scene.add(kb);

    const base = new T.Mesh(
      roundedBox(2.95, 0.095, 1.05, 0.045),
      phys({ color: 0x30353b, metalness: 0.42, roughness: 0.52 })
    );
    base.position.y = 0.065;
    kb.add(base);

    const plate = new T.Mesh(
      roundedBox(2.9, 0.025, 1.0, 0.035),
      std({ color: 0x777f87, metalness: 0.5, roughness: 0.42 })
    );
    plate.position.y = 0.12;
    kb.add(plate);
    shadowed(base);

    const keyW = 0.165, keyD = 0.155, gap = 0.018;
    const pitchX = keyW + gap, pitchZ = keyD + gap;
    const keys = [];
    const geoCache = {};
    const keyGeo = (w, h, d) => {
      const id = `${w.toFixed(3)}|${h}|${d}`;
      return geoCache[id] || (geoCache[id] = roundedBox(w, h, d, 0.018));
    };

    function addKey(x, z, w, h, mat, y, ch) {
      const mesh = new T.Mesh(keyGeo(w, h, keyD), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      kb.add(mesh);
      let label = null;
      if (ch) {
        const [kc, kg] = makeCanvas(128, 128);
        kg.fillStyle = "#e2e5e8";
        kg.font = "bold 54px monospace";
        kg.textAlign = "center";
        kg.textBaseline = "middle";
        kg.fillText(ch, 64, 64);
        const kt = srgb(new T.CanvasTexture(kc));
        kt.anisotropy = maxAniso;
        label = new T.Mesh(
          new T.PlaneGeometry(w * 0.72, keyD * 0.72),
          new T.MeshBasicMaterial({ map: kt, transparent: true, depthWrite: false })
        );
        label.rotation.x = -Math.PI / 2;
        label.position.set(x, y + h / 2 + 0.001, z);
        kb.add(label);
      }
      const k = { mesh, label, x, z, baseY: y, labelY: label ? label.position.y : 0, depth: 0, typing: !!ch };
      keys.push(k);
      return k;
    }

    const rows = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];
    const rowOffsets = [0, 0.08, 0.19];
    const EDGE = 1.4;

    function addRow(str, z, offset, mat, h, y) {
      const totalW = str.length * pitchX - gap;
      const startX = -totalW / 2 + offset;
      for (let i = 0; i < str.length; i++) addKey(startX + i * pitchX, z, keyW, h, mat, y, str[i]);
      // touches de modification de chaque côté (remplissent la largeur du clavier)
      const endX = startX + totalW;
      const lw = startX - gap + EDGE, rw = EDGE - (endX + gap);
      if (lw > 0.1) addKey(-EDGE + lw / 2, z, lw, h, MAT.keyDark, y, null);
      if (rw > 0.1) addKey(EDGE - rw / 2, z, rw, h, MAT.keyDark, y, null);
    }

    addRow("1234567890", -2 * pitchZ, 0, MAT.keyDark, 0.06, 0.165);
    rows.forEach((row, ri) => addRow(row, (ri - 1) * pitchZ, rowOffsets[ri], MAT.key, 0.065, 0.17));

    // Rangée basse : barre d'espace + touches latérales
    const space = addKey(0, 2 * pitchZ, 0.82, 0.065, MAT.key, 0.17, null);
    const sideW = 0.5;
    addKey(-0.41 - gap - sideW / 2 - 0.2, 2 * pitchZ, sideW, 0.065, MAT.keyDark, 0.17, null);
    addKey(0.41 + gap + sideW / 2 + 0.2, 2 * pitchZ, sideW, 0.065, MAT.keyDark, 0.17, null);
    const spaceIndex = keys.indexOf(space);

    let active = [];
    return {
      group: kb,
      keys,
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
          k.mesh.position.y = k.baseY - 0.03 * k.depth;
          if (k.label) k.label.position.y = k.labelY - 0.03 * k.depth;
          return k.depth > 0;
        });
      },
    };
  }

  /* ------------------------------------------------------------------
   * 9. BRAS ET MAINS (palme organique, doigts à 3 phalanges, pouce, ongles)
   * ------------------------------------------------------------------ */
  function organicPalm() {
    const g = new T.SphereGeometry(1, 28, 20);
    const p = g.attributes.position;
    const e = 0.55;
    const sg = (v) => Math.sign(v) * Math.pow(Math.abs(v), e); // super-ellipsoïde : paume "carrée" douce
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      x = sg(x);
      z = sg(z);
      const t = z * 0.5 + 0.5; // 0 = jointures, 1 = poignet
      if (y < 0) y *= 0.7;
      p.setXYZ(i, x * 0.21 * (1 - 0.26 * t), y * 0.06 * (1 + 0.25 * (1 - Math.abs(x))), z * 0.26);
    }
    g.computeVertexNormals();
    return g;
  }

  function buildFinger(lengths, radii, skin, nailMat) {
    const root = new T.Group();
    const joints = [];
    let parent = root;
    const rs = Q.radial, rsV = Math.max(6, (Q.radial * 0.7) | 0);
    lengths.forEach((len, i) => {
      const j = new T.Group();
      if (i > 0) j.position.z = -lengths[i - 1];
      parent.add(j);
      joints.push(j);
      const geo = new T.CylinderGeometry(radii[i + 1], radii[i], len, rs, 1);
      geo.rotateX(-Math.PI / 2); // l'axe pointe vers -z (vers l'écran)
      geo.translate(0, 0, -len / 2);
      const seg = new T.Mesh(geo, skin);
      seg.scale.y = 0.9;
      j.add(seg);
      const knuckle = new T.Mesh(new T.SphereGeometry(radii[i] * 1.02, rs, rsV), skin);
      knuckle.scale.y = 0.9;
      j.add(knuckle);
      parent = j;
    });
    const last = joints[joints.length - 1];
    const lLen = lengths[lengths.length - 1], rTip = radii[radii.length - 1];
    const tip = new T.Mesh(new T.SphereGeometry(rTip, rs, rsV), skin);
    tip.position.z = -lLen;
    tip.scale.y = 0.9;
    last.add(tip);
    const nail = new T.Mesh(new T.SphereGeometry(1, 12, 8), nailMat);
    nail.scale.set(rTip * 0.75, rTip * 0.22, lLen * 0.38);
    nail.position.set(0, rTip * 0.78, -lLen * 0.62);
    last.add(nail);
    return { root, joints };
  }

  function buildArm(side, mats) {
    // side : +1 = main gauche (pouce côté +x), -1 = main droite
    const arm = new T.Group();
    arm.rotation.y = -side * HAND.yaw; // mains légèrement tournées vers l'intérieur
    const hand = new T.Group();
    hand.rotation.x = HAND.pitch;
    arm.add(hand);

    const palm = new T.Mesh(organicPalm(), mats.skin);
    hand.add(palm);
    const thenar = new T.Mesh(new T.SphereGeometry(1, 16, 12), mats.skin);
    thenar.scale.set(0.09, 0.055, 0.14);
    thenar.position.set(side * 0.14, -0.005, 0.07);
    thenar.rotation.y = side * 0.35;
    hand.add(thenar);

    // 4 doigts (index → auriculaire)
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
      f.root.rotation.y = -side * (1.2 - i) * 0.04; // léger écartement
      hand.add(f.root);
      return { joints: f.joints, base: d.base, fx, active: false, phase: 0, pendingKey: -1, keys: [], seed: i * 1.7 + side };
    });

    // Pouce
    const th = buildFinger([0.15, 0.13, 0.11], [0.054, 0.049, 0.044, 0.038], mats.skin, mats.nail);
    th.root.position.set(side * 0.15, -0.015, 0.06);
    th.root.rotation.set(-0.2, -side * 0.6, side * 0.12);
    hand.add(th.root);
    const thumb = { joints: th.joints, base: [-0.05, -0.12, -0.08], active: false, phase: 0, pendingKey: -1 };

    // Avant-bras : peau (poignet) + manche en maille, coudes écartés vers l'extérieur
    const wristY = -0.25 * Math.sin(HAND.pitch), wristZ = 0.25 * Math.cos(HAND.pitch);
    const fore = new T.Group();
    fore.position.set(0, wristY, wristZ);
    fore.rotation.set(-0.05, -side * 0.2, 0);
    arm.add(fore);

    const rs = Q.radial + 4;
    const skinLen = 0.46;
    const skinGeo = new T.CylinderGeometry(0.118, 0.1, skinLen, rs, 1);
    skinGeo.rotateX(Math.PI / 2); // axe vers +z (vers le coude)
    skinGeo.translate(0, 0, skinLen / 2);
    fore.add(new T.Mesh(skinGeo, mats.skin));

    const sleeveStart = 0.4, sleeveLen = 1.2;
    const sleeveGeo = new T.CylinderGeometry(0.19, 0.14, sleeveLen, rs + 4, 1, true);
    sleeveGeo.rotateX(Math.PI / 2);
    sleeveGeo.translate(0, 0, sleeveStart + sleeveLen / 2);
    const sleeve = new T.Mesh(sleeveGeo, mats.sleeve);
    sleeve.material.side = T.DoubleSide;
    fore.add(sleeve);
    const cuff = new T.Mesh(new T.TorusGeometry(0.142, 0.026, 8, rs + 8), mats.cuff);
    cuff.position.z = sleeveStart;
    fore.add(cuff);

    // Coude et bras (le reste du corps sort du cadre)
    const elbowZ = sleeveStart + sleeveLen;
    const elbow = new T.Mesh(new T.SphereGeometry(0.19, rs, rsHalf(rs)), mats.sleeve);
    elbow.position.z = elbowZ;
    fore.add(elbow);
    const upper = new T.Group();
    upper.position.z = elbowZ;
    upper.rotation.set(-0.95, side * 0.15, 0);
    fore.add(upper);
    const upLen = 1.5;
    const upGeo = new T.CylinderGeometry(0.21, 0.19, upLen, rs + 4, 1, true);
    upGeo.rotateX(Math.PI / 2);
    upGeo.translate(0, 0, upLen / 2);
    const upMesh = new T.Mesh(upGeo, mats.sleeveUp);
    upper.add(upMesh);
    const shoulder = new T.Object3D(); // point d'attache de l'épaule (sert à placer le personnage)
    shoulder.position.z = upLen;
    upper.add(shoulder);

    shadowed(arm);
    return { side, arm, hand, fingers, thumb, shoulder, elbow: upper, upMesh };
  }
  function rsHalf(rs) { return Math.max(6, (rs * 0.7) | 0); }

  function buildHands(kb) {
    const mats = {
      skin: skinMaterial(),
      nail: std({ color: 0xd8ad98, roughness: 0.32 }),
      sleeve: std({ color: COLORS.sleeve, roughness: 0.95, bumpMap: noiseTexture(128, 60, 14, 5), bumpScale: 0.25 }),
      cuff: std({ color: COLORS.cuff, roughness: 0.9 }),
    };
    mats.sleeveUp = mats.sleeve.clone(); // bras/buste : matériau séparé (fondu au zoom en vue de dos)
    mats.sleeveUp.side = T.DoubleSide;
    const hands = [buildArm(1, mats), buildArm(-1, mats)];
    hands[0].arm.position.set(HAND.xLeft, HAND.y, HAND.z);
    hands[1].arm.position.set(HAND.xRight, HAND.y, HAND.z);
    hands.forEach((h) => scene.add(h.arm));

    // Attribution des touches : chaque touche revient au doigt le plus proche de sa main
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
   * 10. ACCESSOIRES : mug, carnet, crayon, souris, PLANTE
   * ------------------------------------------------------------------ */
  /* ------------------------------------------------------------------
   * 9b. PERSONNAGE (vue de dos) : développeuse assise sur une chaise de bureau
   * Visible uniquement en portrait ; se fond quand la caméra avance dans l'écran.
   * Les épaules sont calées sur le bout des bras déjà construits.
   * ------------------------------------------------------------------ */
  /* ---- Surfaces implicites (SDF) + Surface Nets : un corps continu, sans pièces collées ---- */
  const sdLen = (x, y, z) => Math.sqrt(x * x + y * y + z * z);
  const smin = (a, b, k) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25; // union lisse : les volumes fusionnent sans couture
  };
  function sdEll(px, py, pz, cx, cy, cz, rx, ry, rz) {
    const x = px - cx, y = py - cy, z = pz - cz;
    const k0 = sdLen(x / rx, y / ry, z / rz);
    const k1 = sdLen(x / (rx * rx), y / (ry * ry), z / (rz * rz));
    return k1 < 1e-6 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  }
  function sdCone(px, py, pz, ax, ay, az, bx, by, bz, r1, r2) { // capsule effilée (membres, cou, torse)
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
    // normales = gradient du champ de distance → ombrage lisse et organique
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
    g.setAttribute("normal", new T.BufferAttribute(nor, 3));
    g.setAttribute("uv", new T.BufferAttribute(uv, 2));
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

    const skinF = M.skin.clone(); // peau du cou/oreilles (matériau propre : fondu au zoom)
    const trouser = std({ color: COLORS.trousers, roughness: 0.9, bumpMap: noiseTexture(128, 60, 10, 17), bumpScale: 0.2 });
    const shoe = std({ color: 0xe4e0d8, roughness: 0.6 });
    const frame = phys({ color: 0x2a2f35, metalness: 0.55, roughness: 0.45 });
    const fabric = std({ color: 0x3a4047, roughness: 0.95, bumpMap: noiseTexture(128, 70, 8, 9), bumpScale: 0.3 });

    /* --- Géométrie du buste (légèrement penché vers l'écran) --- */
    const seatTop = FLOOR_Y + 2.4;
    const hip = new T.Vector3(0, seatTop + 0.25, S.z + 0.4);
    const top = new T.Vector3(0, S.y - 0.02, S.z + 0.06);
    const L = hip.distanceTo(top);
    const tilt = Math.atan2(hip.z - top.z, top.y - hip.y);
    const topR = halfW * 0.82, botR = halfW * 0.68, depthK = 0.56;
    const cth = Math.cos(tilt), sth = Math.sin(tilt);

    // Pull : torse + épaules + bassin + bras fusionnés en UN seul volume lisse
    const clothSdf = (x, y, z) => {
      const dx = x - hip.x, dy = y - hip.y, dz = z - hip.z;
      const ly = dy * cth - dz * sth, lz = dy * sth + dz * cth;
      let d = sdCone(dx, ly, lz / depthK, 0, 0, 0, 0, L, 0, botR, topR) * depthK;
      d = smin(d, sdEll(dx, ly, lz, 0, L - 0.12, 0, halfW * 0.9, 0.42, topR * depthK + 0.03), 0.2);
      d = smin(d, sdEll(dx, ly, lz, 0, -0.02, 0, botR * 1.08, 0.38, botR * 0.62), 0.2);
      for (let i = 0; i < 2; i++)
        d = smin(d, sdCone(x, y, z, sp[i].x, sp[i].y, sp[i].z, ep[i].x, ep[i].y, ep[i].z, 0.22, 0.19), 0.22);
      return d;
    };
    const cloth = meshFromSDF(
      clothSdf,
      new T.Vector3(-1.7, hip.y - 1.0, 2.55),
      new T.Vector3(1.7, S.y + 0.55, hip.z + 1.0),
      cell, M.sleeveUp, 0.7, hip.clone()
    );
    group.add(cloth);
    const collar = new T.Mesh(new T.TorusGeometry(0.25, 0.07, 10, 24), M.sleeveUp);

    /* --- Cou + tête : un seul volume de peau (repère local de la tête) --- */
    const head = new T.Group();
    head.position.set(0, S.y + 0.1, S.z + 0.02);
    head.rotation.x = -0.1;
    group.add(head);
    const skinSdf = (x, y, z) => {
      let d = sdCone(x, y, z, 0, -0.12, 0, 0, 0.62, 0, 0.21, 0.17);
      d = smin(d, sdEll(x, y, z, 0, 1.05, -0.04, 0.41, 0.58, 0.5), 0.16); // crâne
      d = smin(d, sdEll(x, y, z, 0, 0.78, -0.2, 0.3, 0.3, 0.3), 0.14); // mâchoire
      d = smin(d, sdEll(x, y, z, 0.43, 0.98, -0.02, 0.05, 0.12, 0.08), 0.05); // oreilles
      d = smin(d, sdEll(x, y, z, -0.43, 0.98, -0.02, 0.05, 0.12, 0.08), 0.05);
      return d;
    };
    head.add(meshFromSDF(skinSdf, new T.Vector3(-0.65, -0.4, -0.8), new T.Vector3(0.65, 1.75, 0.65), IS_MOBILE ? 0.05 : 0.035, skinF, 1.0, null));
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.05;
    head.add(collar);

    /* --- Cheveux longs, raides, lâchés : mèches en rubans qui retombent et épousent le corps --- */
    const hc = Math.cos(0.1), hs = Math.sin(0.1);
    const hp = head.position;
    const dome = (x, y, z) => sdEll(x, y, z, 0, 1.08, -0.01, 0.445, 0.6, 0.54);
    const bodySdf = (x, y, z) => {
      const dx = x - hp.x, dy = y - hp.y, dz = z - hp.z;
      const ly = dy * hc - dz * hs, lz = dy * hs + dz * hc; // monde → repère de la tête
      return Math.min(clothSdf(x, y, z), skinSdf(dx, ly, lz), dome(dx, ly, lz));
    };
    const domeMat = std({ color: 0x1f140e, roughness: 0.55 });
    const scalp = new T.Mesh(new T.SphereGeometry(1, IS_MOBILE ? 20 : 32, 20), domeMat);
    scalp.scale.set(0.447, 0.602, 0.542);
    scalp.position.set(0, 1.08, -0.01);
    head.add(scalp);

    const hairMat = phys({ vertexColors: true, color: 0xffffff, roughness: 0.38, clearcoat: 0.45, clearcoatRoughness: 0.3, metalness: 0, side: T.DoubleSide, envMapIntensity: 0.7 });
    const strands = IS_MOBILE ? 200 : 340, NSEG = 20, DS = 0.16;
    const hr = rng(2026);
    const hPos = [], hNor = [], hCol = [], hIdx = [];
    const camFace = new T.Vector3(0, 0.35, 1).normalize();
    const palette = [[27, 17, 12], [38, 24, 17], [50, 32, 22], [66, 42, 29], [84, 55, 38]]; // noir châtain
    for (let st = 0; st < strands; st++) {
      const cosT = lerp(Math.cos(0.12), Math.cos(1.95), hr());
      const sinT = Math.sqrt(1 - cosT * cosT);
      const phi = lerp(-0.3, Math.PI + 0.3, hr());
      const lx = sinT * Math.cos(phi) * 0.445 * 1.02, ly = 1.08 + cosT * 0.6 * 1.02, lz = -0.01 + sinT * Math.sin(phi) * 0.54 * 1.02;
      const p0 = new T.Vector3(hp.x + lx, hp.y + ly * hc + lz * hs, hp.z - ly * hs + lz * hc);
      const pts = [p0.clone()];
      const p = p0.clone();
      const off0 = 0.035 + hr() * 0.05, phase = hr() * 6.28, wob = 0.01 + hr() * 0.015;
      const minY = 0.95 + hr() * 0.35;
      for (let j = 1; j <= NSEG; j++) {
        p.y -= DS;
        p.x += Math.sin(j * 0.55 + phase) * wob + (p.x - hp.x) * 0.012; // légère ondulation, éventail vers les épaules
        p.z += Math.cos(j * 0.5 + phase) * wob * 0.5;
        const off = off0 * (1 - 0.4 * (j / NSEG));
        for (let it = 0; it < 3; it++) { // collision : la mèche glisse sur le crâne, la nuque, les épaules
          const d = bodySdf(p.x, p.y, p.z) - off;
          if (d >= 0) break;
          const e = 0.02;
          let gx = bodySdf(p.x + e, p.y, p.z) - bodySdf(p.x - e, p.y, p.z);
          let gy = bodySdf(p.x, p.y + e, p.z) - bodySdf(p.x, p.y - e, p.z);
          let gz = bodySdf(p.x, p.y, p.z + e) - bodySdf(p.x, p.y, p.z - e);
          const gl = sdLen(gx, gy, gz) || 1;
          p.x -= (gx / gl) * d; p.y -= (gy / gl) * d; p.z -= (gz / gl) * d;
        }
        if (p.y < minY) break; // les pointes s'arrêtent au milieu du dos (au-dessus du dossier)
        pts.push(p.clone());
      }
      const n = pts.length;
      if (n < 4) continue;
      let col = palette[(hr() * palette.length * 0.999) | 0];
      if (hr() < 0.08) col = [102, 68, 46]; // quelques reflets châtain clair
      const wRoot = 0.042 * (0.8 + hr() * 0.4);
      const base = hPos.length / 3;
      for (let j = 0; j < n; j++) {
        const a = pts[Math.max(0, j - 1)], b = pts[Math.min(n - 1, j + 1)];
        const t = new T.Vector3().subVectors(b, a).normalize();
        const sv = new T.Vector3().crossVectors(t, camFace).normalize();
        const nv = new T.Vector3().crossVectors(sv, t).normalize();
        if (nv.dot(camFace) < 0) nv.negate();
        const u = j / (n - 1);
        const w = wRoot * (1 - 0.5 * u) * (1 - smooth(clamp((u - 0.82) / 0.18, 0, 1)));
        const shade = (0.85 + 0.3 * u) / 255;
        for (const sd of [-1, 1]) {
          hPos.push(pts[j].x + sv.x * sd * w, pts[j].y + sv.y * sd * w, pts[j].z + sv.z * sd * w);
          const nn = new T.Vector3().copy(nv).addScaledVector(sv, sd * 0.9).normalize(); // arrondi du cylindre de mèche
          hNor.push(nn.x, nn.y, nn.z);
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
    hg.setIndex(hIdx);
    const hair = new T.Mesh(hg, hairMat);
    group.add(hair);

    /* --- Jambes : bassin + cuisses + genoux + tibias fusionnés en un seul volume --- */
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

    /* --- Chaise de bureau (assise, dossier, vérin, piètement 5 branches) --- */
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
    hair.receiveShadow = false; // évite l'auto-ombrage parasite entre mèches
    scene.add(group);

    // Matériaux concernés par le fondu (le buste et les bras partagent M.sleeveUp)
    const set = new Set([M.sleeveUp]);
    group.traverse((o) => { if (o.isMesh) set.add(o.material); });
    group.userData.fadeMats = [...set];

    // Respiration et micro-mouvements de la tête
    group.userData.update = (t) => {
      const br = Math.sin(t * 1.6);
      cloth.scale.set(1 + br * 0.006, 1 + br * 0.004, 1 + br * 0.01);
      head.rotation.x = -0.1 + Math.sin(t * 0.5) * 0.01;
    };
    return group;
  }


  /* ------------------------------------------------------------------
   * 6b. FENÊTRE SUR NEW YORK (mur réellement percé), VILLE DE NUIT, LAMPE
   * ------------------------------------------------------------------ */
  function skyTexture(w, h) {
    const [c, g] = makeCanvas(w, h);
    const gr = g.createLinearGradient(0, 0, 0, h);
    [[0, "#04070f"], [0.3, "#0a1226"], [0.5, "#161f45"], [0.62, "#352b55"], [0.74, "#74494f"], [0.86, "#b06f4e"], [1, "#8a5a48"]]
      .forEach(([t, col]) => gr.addColorStop(t, col));
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
    const r = rng(5);
    for (let i = 0; i < 160; i++) {
      g.fillStyle = `rgba(255,255,255,${0.2 + r() * 0.6})`;
      g.fillRect(r() * w, r() * h * 0.45, 1 + (r() < 0.1 ? 1 : 0), 1);
    }
    return srgb(new T.CanvasTexture(c));
  }

  // Calque de gratte-ciel : bâtiments, fenêtres allumées, antennes, halo lumineux, brume atmosphérique
  function cityTexture(w, h, o) {
    const [c, g] = makeCanvas(w, h);
    const r = rng(o.seed);
    const ppu = w / 44; // pixels par unité (cadre de référence)
    const Yc = (y) => ((23 - y) / 33) * h;
    const warm = [[255, 214, 150], [255, 236, 190], [255, 186, 116], [255, 246, 224]];
    const cool = [[190, 216, 255], [150, 196, 255]];

    const building = (x, bw, topY, tier) => {
      const y0 = Yc(topY), bh = h - y0;
      const gr = g.createLinearGradient(0, y0, 0, h);
      gr.addColorStop(0, o.top);
      gr.addColorStop(1, o.bottom);
      g.fillStyle = gr;
      g.fillRect(x, y0, bw, bh);
      g.fillStyle = "rgba(160,190,255,0.05)";
      g.fillRect(x, y0, Math.max(1, bw * 0.03), bh);
      const cell = o.cell * ppu;
      const cols = Math.max(1, Math.floor((bw - 4) / cell)), rows = Math.floor((bh - 6) / cell);
      for (let ry = 0; ry < rows; ry++) {
        const rowP = r() < 0.55 ? o.lit * 1.5 : o.lit * 0.35; // étages entiers allumés ou éteints
        for (let cx = 0; cx < cols; cx++) {
          if (r() > rowP) continue;
          const col = r() < 0.15 ? cool[(r() * 2) | 0] : warm[(r() * 4) | 0];
          g.fillStyle = `rgba(${col[0]},${col[1]},${col[2]},${0.55 + r() * 0.45})`;
          g.fillRect(x + 2 + cx * cell + cell * 0.18, y0 + 4 + ry * cell + cell * 0.22, cell * 0.62, cell * 0.5);
        }
      }
      if (!tier) {
        if (r() < 0.3) {
          const a = ppu * lerp(0.8, 2.6, r());
          g.fillStyle = o.top;
          g.fillRect(x + bw * 0.5, y0 - a, Math.max(1.5, ppu * 0.05), a);
          if (r() < 0.6) {
            g.fillStyle = "rgba(255,70,60,0.95)";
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

    if (o.landmark) { // silhouette façon Empire State Building, éclairée
      const cx = ((o.landmark + 46) / 44) * w;
      [[3.6, -10, 6.2], [2.6, 6.2, 8.8], [1.8, 8.8, 10.6], [1.1, 10.6, 11.8]].forEach(([tw, ya, yb], i) => {
        const x0 = cx - (tw * ppu) / 2, ytop = Yc(yb), hh = Yc(ya) - ytop;
        g.fillStyle = "#0e1522";
        g.fillRect(x0, ytop, tw * ppu, hh);
        if (i === 0) {
          const cell = 0.5 * ppu;
          for (let ry = 0; ry < Math.floor(hh / cell); ry++)
            for (let cc = 0; cc < Math.floor((tw * ppu - 4) / cell); cc++)
              if (r() < 0.6) {
                g.fillStyle = `rgba(255,224,160,${0.6 + r() * 0.4})`;
                g.fillRect(x0 + 2 + cc * cell + cell * 0.18, ytop + ry * cell + cell * 0.22, cell * 0.62, cell * 0.5);
              }
        } else {
          const fg = g.createLinearGradient(0, ytop, 0, ytop + hh);
          fg.addColorStop(0, "rgba(255,244,214,0.92)");
          fg.addColorStop(1, "rgba(255,206,130,0.85)");
          g.fillStyle = fg;
          g.fillRect(x0 + 2, ytop, tw * ppu - 4, hh);
        }
      });
      g.fillStyle = "rgba(255,244,214,0.95)";
      g.fillRect(cx - ppu * 0.12, Yc(13.4), ppu * 0.24, Yc(11.8) - Yc(13.4));
      g.fillStyle = "rgba(255,70,60,0.95)";
      g.beginPath();
      g.arc(cx, Yc(13.5), ppu * 0.1, 0, Math.PI * 2);
      g.fill();
    }

    if (o.bokeh) { // lumières de rue floues au premier plan
      g.save();
      g.globalCompositeOperation = "lighter";
      const bc = [[255, 190, 110], [255, 90, 70], [255, 240, 210], [120, 190, 255]];
      for (let i = 0; i < o.bokeh; i++) {
        const bx = r() * w, by = Yc(lerp(-9.5, -5, r())), br = ppu * lerp(0.12, 0.4, r());
        const col = bc[(r() * 4) | 0];
        const rg = g.createRadialGradient(bx, by, 0, bx, by, br);
        rg.addColorStop(0, `rgba(${col[0]},${col[1]},${col[2]},${0.18 + r() * 0.3})`);
        rg.addColorStop(0.75, `rgba(${col[0]},${col[1]},${col[2]},0.12)`);
        rg.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},0)`);
        g.fillStyle = rg;
        g.beginPath();
        g.arc(bx, by, br, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
    }

    // brume atmosphérique (uniquement sur les pixels déjà dessinés)
    g.save();
    g.globalCompositeOperation = "source-atop";
    const hg = g.createLinearGradient(0, 0, 0, h);
    hg.addColorStop(0, `rgba(${o.haze[0]},${o.haze[1]},${o.haze[2]},${o.haze[3] * 0.6})`);
    hg.addColorStop(1, `rgba(${o.haze[0]},${o.haze[1]},${o.haze[2]},${o.haze[3]})`);
    g.fillStyle = hg;
    g.fillRect(0, 0, w, h);
    g.restore();

    // halo des fenêtres allumées (flou par réduction/agrandissement)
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
      { z: -58, order: 1, w: 1024, h: 768, o: { seed: 11, top: "#1a2440", bottom: "#222d4c", wMin: 1.8, wMax: 4.8, topMin: 3, topMax: 15, gap: 0.15, cell: 0.55, lit: 0.32, haze: [50, 66, 108, 0.5], bloom: 0.4 } },
      { z: -40, order: 2, w: 2048, h: 1536, o: { seed: 23, top: "#0f1522", bottom: "#161d2e", wMin: 2.2, wMax: 5.5, topMin: 0, topMax: 11, gap: 0.1, cell: 0.5, lit: 0.4, haze: [30, 42, 72, 0.3], bloom: 0.5, landmark: -26 } },
      { z: -22, order: 3, w: 2048, h: 1536, o: { seed: 37, top: "#090c14", bottom: "#0d1119", wMin: 3, wMax: 7, topMin: -4, topMax: 5, gap: 1.2, cell: 0.55, lit: 0.45, haze: [14, 20, 34, 0.12], bloom: 0.5 } },
      { z: -13, order: 4, w: 1536, h: 1152, o: { seed: 41, top: "#06080d", bottom: "#0a0d13", wMin: 5, wMax: 9, topMin: -9, topMax: -2, gap: 5, cell: 0.6, lit: 0.5, haze: [10, 14, 24, 0.05], bloom: 0.5, bokeh: 70 } },
    ];
    specs.forEach((sp) => {
      // Calques mis à l'échelle depuis la caméra de bureau : alignés en vue normale, parallaxe quand la caméra bouge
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
    const bump = noiseTexture(256, 50, 1, 21);
    bump.repeat.set(0.12, 0.12);
    const wallMat = std({ color: COLORS.wall, roughness: 0.95, envMapIntensity: 0.25, bumpMap: bump, bumpScale: 0.25 });

    // Mur extrudé avec une vraie ouverture (retombées d'épaisseur 0,4)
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
    wall.position.z = -3.1; // face avant à z = -2,7
    wall.castShadow = true;
    wall.receiveShadow = true;
    scene.add(wall);
    loadPBR(ASSETS.wall, wallMat, [0.25, 0.25]);

    // Cadre en aluminium noir mat
    const alu = phys({ color: 0x111214, metalness: 0.85, roughness: 0.42, clearcoat: 0.1 });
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
    bar(t * 0.8, wh - 2 * t, cx, cy); // meneau vertical
    bar(ww - 2 * t, t * 0.8, cx, WIN.y0 + wh * 0.66); // traverse

    // Double vitrage : deux vitres fines séparées par une lame d'air, reflets de l'environnement
    const gw = ww - 2 * t, gh = wh - 2 * t;
    const glassMat = phys({ color: 0xdfe9ff, metalness: 0, roughness: 0.03, transparent: true, opacity: 0.13, envMapIntensity: 2.4, clearcoat: 1, clearcoatRoughness: 0.03, depthWrite: false, fog: false });
    [-2.94, -2.86].forEach((z) => {
      const pane = new T.Mesh(new T.BoxGeometry(gw, gh, 0.018), glassMat);
      pane.position.set(cx, cy, z);
      pane.renderOrder = 6;
      scene.add(pane);
    });
    const [rc, rgc] = makeCanvas(256, 256);
    const gl = rgc.createLinearGradient(0, 0, 256, 256);
    gl.addColorStop(0, "rgba(255,255,255,0.10)");
    gl.addColorStop(0.35, "rgba(255,255,255,0.02)");
    gl.addColorStop(0.6, "rgba(255,255,255,0)");
    gl.addColorStop(1, "rgba(255,200,140,0.05)"); // reflet diffus de la lampe
    rgc.fillStyle = gl;
    rgc.fillRect(0, 0, 256, 256);
    const refl = new T.Mesh(
      new T.PlaneGeometry(gw, gh),
      new T.MeshBasicMaterial({ map: new T.CanvasTexture(rc), transparent: true, depthWrite: false, fog: false, toneMapped: false })
    );
    refl.position.set(cx, cy, -2.82);
    refl.renderOrder = 7;
    scene.add(refl);

    // Appui de fenêtre en pierre
    const sill = new T.Mesh(roundedBox(ww + 0.3, 0.07, 0.36, 0.015), std({ color: 0xcfc9bd, roughness: 0.6 }));
    sill.position.set(cx, WIN.y0 - 0.035, -2.7 + 0.14);
    sill.castShadow = true;
    sill.receiveShadow = true;
    scene.add(sill);

    buildCity();
  }

  // Lampe de chevet / de table : abat-jour tissu, ampoule 2700 K, vraie source de lumière
  function buildLamp() {
    const lamp = new T.Group();
    const ceramic = phys({ color: 0xe6e0d4, roughness: 0.32, clearcoat: 0.35, clearcoatRoughness: 0.25 });
    const brass = phys({ color: 0xb8925a, metalness: 0.9, roughness: 0.28 });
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
      new T.MeshStandardMaterial({ color: 0xffe2b8, emissive: 0xffb468, emissiveIntensity: 2.2, roughness: 0.3 })
    );
    bulb.position.y = 1.15;
    lamp.add(bulb);
    const shade = new T.Mesh(
      new T.CylinderGeometry(0.3, 0.5, 0.55, IS_MOBILE ? 28 : 48, 1, true),
      new T.MeshStandardMaterial({ color: 0xf1e4cc, side: T.DoubleSide, emissive: 0xffa24d, emissiveIntensity: 0.55, roughness: 0.9, bumpMap: noiseTexture(128, 50, 6, 31), bumpScale: 0.2 })
    );
    shade.position.y = 1.18;
    lamp.add(shade);

    // Halo lumineux autour de l'ampoule
    const [hc, hg] = makeCanvas(128, 128);
    const rg = hg.createRadialGradient(64, 64, 0, 64, 64, 64);
    rg.addColorStop(0, "rgba(255,200,130,0.9)");
    rg.addColorStop(0.35, "rgba(255,160,80,0.28)");
    rg.addColorStop(1, "rgba(255,140,60,0)");
    hg.fillStyle = rg;
    hg.fillRect(0, 0, 128, 128);
    const halo = new T.Sprite(new T.SpriteMaterial({ map: new T.CanvasTexture(hc), blending: T.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
    halo.scale.set(1.9, 1.9, 1);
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

    // Source réelle : blanc chaud ~2700 K (≈ #ffa957)
    const light = new T.PointLight(0xffa957, PHYS ? 7 : 1.7, PHYS ? 0 : 12, 2);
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
    const g = new T.PlaneGeometry(1, 1, 4, 10);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const t = p.getX(i) * 2, s = p.getY(i) + 0.5;
      const w = Math.sin(Math.PI * Math.pow(s, 0.75)) * Wd; // pointe effilée
      const z = t * w, y = s * L;
      p.setXYZ(i, 0.55 * y * y / L - Math.abs(z) * 0.35, y, z); // courbure + pli central
    }
    g.computeVertexNormals();
    return g;
  }

  function buildPlant() {
    const plant = new T.Group();
    const potMat = std({ color: 0xe2ddd3, roughness: 0.72 });
    const pts = [[0, 0], [0.15, 0], [0.18, 0.02], [0.235, 0.28], [0.245, 0.3], [0.225, 0.3], [0.2, 0.26]].map(([x, y]) => new T.Vector2(x, y));
    const pot = new T.Mesh(new T.LatheGeometry(pts, IS_MOBILE ? 20 : 36), potMat);
    pot.material.side = T.DoubleSide;
    plant.add(pot);
    const soil = new T.Mesh(new T.CircleGeometry(0.215, 24), std({ color: 0x2a211b, roughness: 1 }));
    soil.rotation.x = -Math.PI / 2;
    soil.position.y = 0.255;
    plant.add(soil);

    const r = rng(77);
    const leafGeos = [leafGeometry(0.3, 0.075), leafGeometry(0.36, 0.085), leafGeometry(0.26, 0.07)];
    const leafMats = [std({ color: 0x4a7550, roughness: 0.55, side: T.DoubleSide }), std({ color: 0x3d6745, roughness: 0.55, side: T.DoubleSide })];
    const stemMat = std({ color: 0x5a7a52, roughness: 0.7 });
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
    plant.position.set(2.25, TOP, -0.5);
    plant.rotation.y = 0.4;
    return shadowed(plant);
  }

  function buildProps() {
    const props = new T.Group();
    deskGroup.add(props);

    // Mug
    const mug = new T.Group();
    const mugMat = phys({ color: 0x292d35, roughness: 0.22, metalness: 0.18, clearcoat: 0.7 });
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
    const coffee = new T.Mesh(new T.CircleGeometry(0.115, 32), std({ color: 0x24160f, roughness: 0.18 }));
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

    // Carnet
    const notebook = new T.Group();
    const book = new T.Mesh(new T.BoxGeometry(0.65, 0.035, 0.85), std({ color: 0x202630, roughness: 0.82 }));
    book.position.y = 0.018;
    notebook.add(book);
    const pages = new T.Mesh(new T.BoxGeometry(0.62, 0.012, 0.81), std({ color: 0xd6d0c4, roughness: 0.95 }));
    pages.position.y = 0.039;
    notebook.add(pages);
    notebook.position.set(1.45, TOP, -0.85);
    notebook.rotation.y = -0.12;
    shadowed(notebook);
    props.add(notebook);

    // Crayon
    const pencil = new T.Group();
    const shaft = new T.Mesh(new T.CylinderGeometry(0.012, 0.012, 0.65, 8), std({ color: 0xd6a35b, roughness: 0.48 }));
    shaft.rotation.z = Math.PI / 2;
    pencil.add(shaft);
    const graphite = new T.Mesh(new T.ConeGeometry(0.012, 0.06, 8), std({ color: 0x252525, roughness: 0.8 }));
    graphite.rotation.z = -Math.PI / 2;
    graphite.position.x = 0.355;
    pencil.add(graphite);
    pencil.position.set(1.45, TOP + 0.06, -0.35);
    pencil.rotation.y = 0.08;
    pencil.rotation.z = 0.03;
    shadowed(pencil);
    props.add(pencil);

    // Souris (à droite du clavier, sur le tapis)
    const mouse = new T.Group();
    const mouseMat = phys({ color: 0x252a32, roughness: 0.28, metalness: 0.12 });
    const shell = new T.Mesh(new T.SphereGeometry(1, 28, 20), mouseMat);
    shell.scale.set(0.11, 0.055, 0.16);
    mouse.add(shell);
    const seam = new T.Mesh(new T.BoxGeometry(0.002, 0.003, 0.13), std({ color: 0x111318, roughness: 0.5 }));
    seam.position.set(0, 0.052, -0.015);
    mouse.add(seam);
    const wheel = new T.Mesh(new T.BoxGeometry(0.018, 0.008, 0.03), std({ color: 0x6b707a, metalness: 0.35, roughness: 0.25 }));
    wheel.position.set(0, 0.054, -0.025);
    mouse.add(wheel);
    mouse.position.set(1.95, TOP + 0.04, 0.75);
    mouse.rotation.y = -0.25;
    shadowed(mouse);
    props.add(mouse);

    // Plante d'intérieur, sur le côté droit du bureau
    const plant = buildPlant();
    props.add(plant);

    return { mug, notebook, pencil, mouse, plant };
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

  /* ------------------------------------------------------------------
   * 12. ANIMATION DE FRAPPE
   * ------------------------------------------------------------------ */
  let tapTimer = 0;
  const FINGER_WEIGHT = [0.9, 1, 0.9, 0.5];

  function scheduleTap() {
    const h = hands[Math.random() < 0.5 ? 0 : 1];
    if (Math.random() < 0.06 && !h.thumb.active) {
      h.thumb.active = true;
      h.thumb.phase = 0;
      h.thumb.pendingKey = keyboard.spaceIndex;
      return;
    }
    let r = Math.random() * 3.3, fi = 0;
    for (; fi < 3; fi++) {
      r -= FINGER_WEIGHT[fi];
      if (r <= 0) break;
    }
    const f = h.fingers[fi];
    if (f.active) return;
    f.active = true;
    f.phase = 0;
    f.pendingKey = f.keys[(Math.random() * f.keys.length) | 0];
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
    tapTimer -= dt;
    while (tapTimer <= 0) {
      scheduleTap();
      tapTimer += 0.085 + Math.random() * 0.19;
    }
    hands.forEach((h) => {
      let push = 0;
      h.fingers.forEach((f) => {
        const v = advance(f, dt);
        push = Math.max(push, v);
        const idle = Math.sin(t * 1.3 + f.seed) * 0.02;
        f.joints[0].rotation.x = f.base[0] + idle - 0.3 * v;
        f.joints[1].rotation.x = f.base[1] + idle * 0.6 - 0.2 * v;
        f.joints[2].rotation.x = f.base[2] - 0.1 * v;
      });
      const tv = advance(h.thumb, dt);
      h.thumb.joints[0].rotation.x = h.thumb.base[0] - 0.2 * tv;
      h.thumb.joints[1].rotation.x = h.thumb.base[1] - 0.25 * tv;
      h.thumb.joints[2].rotation.x = h.thumb.base[2];
      // Micro-mouvements du poignet
      h.arm.position.y = HAND.y + Math.sin(t * 1.9 + h.side) * 0.004 - push * 0.006;
      h.hand.rotation.x = HAND.pitch + Math.sin(t * 1.1 + h.side * 2) * 0.01;
    });
  }

  /* ------------------------------------------------------------------
   * 13. CAMÉRA : plan serré + zoom "dans l'écran" au scroll
   * ------------------------------------------------------------------ */
  const LOOK0 = { x: 0, y: 0.8, z: 0 };
  const LOOK1 = { x: 0, y: 1.34, z: -0.68 };
  const POS0 = { x: 0, y: 1.55, z: 3.4 };
  const POS1 = { x: 0, y: 1.34, z: 0.2 };
  // Portrait : vue de dos, caméra reculée et surélevée (on voit la développeuse, la chaise, le bureau et l'écran)
  const LOOK0T = { x: 0, y: -0.9, z: 1.6 };
  const T_DIST = 13.5, T_EL = 0.4;
  let third = false; // true en portrait (aspect < 0.9)
  let fit = 1; // recul supplémentaire en format paysage étroit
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

  // Fondu du personnage pendant le zoom (la caméra traverse sa position)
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
    });
  }

  function applyThirdState() {
    character.visible = third && fadeA > 0.004;
    hands.forEach((h) => { h.upMesh.visible = !third; }); // en vue de dos, le pull du personnage fournit les bras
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
   * 14. FLASH FINAL (uniquement à la fin, quand on entre dans l'écran)
   * Si un élément #flash / #drive-flash / .drive-flash / [data-drive-flash]
   * existe dans le HTML, il est piloté ici ; sinon un calque est créé.
   * Il reste à opacité 0 tant que le scroll n'approche pas de la fin.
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
  flashEl.style.animation = "none"; // neutralise tout flash d'intro défini en CSS
  flashEl.style.transition = "none";
  flashEl.style.opacity = "0";
  const setFlash = (v) => {
    flashEl.style.opacity = v < 0.002 ? "0" : v.toFixed(3);
  };

  /* ------------------------------------------------------------------
   * 15. BOUCLE DE RENDU (suspendue hors écran / onglet masqué)
   * ------------------------------------------------------------------ */
  let cur = progress(), running = false, raf = 0, last = 0, inView = true; // cur initial = scroll réel : aucune transition au chargement

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    const t = now / 1000;

    cur += (progress() - cur) * (1 - Math.exp(-dt * 5));
    const e = smooth(cur);

    // Vue de dos (portrait) : la développeuse se fond entre 12 % et 42 % du zoom
    setCharacterFade(third ? 1 - smooth(clamp((e - 0.12) / 0.3, 0, 1)) : 1);

    // Flash : monte entre 66 % et 86 % du scroll, retombe entre 88 % et 100 %
    const flash = smooth(clamp((cur - 0.66) / 0.2, 0, 1)) * (1 - smooth(clamp((cur - 0.88) / 0.12, 0, 1)));
    setFlash(flash);

    const opacity = 1 - clamp((cur - 0.82) / 0.12, 0, 1);
    canvas.style.opacity = opacity;
    if (heroText) heroText.style.opacity = Math.max(0, 1 - cur * 3);
    if (opacity <= 0.001) return; // entré dans l'écran : on ne rend plus rien

    pointer.sx += (pointer.x - pointer.sx) * 0.05;
    pointer.sy += (pointer.y - pointer.sy) * 0.05;

    animateTyping(dt, t);
    keyboard.update(dt);
    codeScreen.update(dt, t);

    // L'écran "s'embrase" avec le flash final (exposition normale le reste du temps)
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