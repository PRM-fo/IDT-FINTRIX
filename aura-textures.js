/**
 * AURA AR — Procedural PBR Texture, Bump, Roughness & Environment Map Generator
 * Generates high-detail architectural materials purely in canvas (zero external assets).
 */
(function (global) {
  'use strict';

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return { c, ctx: c.getContext('2d') };
  }

  function setupTex(canvas, rx, ry, isColor) {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
    tex.anisotropy = 8;
    if (isColor && THREE.sRGBEncoding) {
      tex.encoding = THREE.sRGBEncoding;
    }
    return tex;
  }

  /**
   * Generates a rich PMREM environment map so metals, glass, polished marble,
   * and wet cobblestones reflect warm skylight & boutique light sources.
   */
  function buildEnvMap(renderer, mode) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();

    const envScene = new THREE.Scene();
    const isStreet = mode === 'street';
    envScene.background = new THREE.Color(isStreet ? 0x0b1122 : 0x1e2530);

    // Overhead skylight / night sky band
    const topLight = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshBasicMaterial({ color: isStreet ? 0x1e2e5c : 0xdce8f8, side: THREE.DoubleSide })
    );
    topLight.rotation.x = Math.PI / 2;
    topLight.position.y = 12;
    envScene.add(topLight);

    // Warm horizon bounce cards
    const cardSpecs = isStreet
      ? [
          { pos: [-14, 3, 0], rot: Math.PI / 2, col: 0x0ea5e9, s: [18, 6] },
          { pos: [14, 3, 0], rot: -Math.PI / 2, col: 0xf43f5e, s: [18, 6] },
          { pos: [0, 5, -14], rot: 0, col: 0xfbbf24, s: [22, 4] },
          { pos: [0, 4, 14], rot: Math.PI, col: 0x6366f1, s: [18, 5] }
        ]
      : [
          { pos: [-14, 4, 0], rot: Math.PI / 2, col: 0xfff0d0, s: [24, 8] },
          { pos: [14, 4, 0], rot: -Math.PI / 2, col: 0xd0e9ff, s: [24, 8] },
          { pos: [0, 6, -14], rot: 0, col: 0xf8e7c8, s: [26, 6] },
          { pos: [0, -8, 0], rot: -Math.PI / 2, col: 0x6b655c, s: [36, 36] }
        ];

    cardSpecs.forEach((sp) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(sp.s[0], sp.s[1]),
        new THREE.MeshBasicMaterial({ color: sp.col, side: THREE.DoubleSide })
      );
      m.position.set(sp.pos[0], sp.pos[1], sp.pos[2]);
      if (sp.pos[1] < 0) {
        m.rotation.x = sp.rot;
      } else {
        m.rotation.y = sp.rot;
      }
      envScene.add(m);
    });

    // Warm ceiling downlight strips
    if (!isStreet) {
      [-6, 0, 6].forEach((x) => {
        const strip = new THREE.Mesh(
          new THREE.PlaneGeometry(1.2, 24),
          new THREE.MeshBasicMaterial({ color: 0xfff6e0, side: THREE.DoubleSide })
        );
        strip.rotation.x = Math.PI / 2;
        strip.position.set(x, 11.4, 0);
        envScene.add(strip);
      });
    }

    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    return rt.texture;
  }

  /**
   * Polished Italian Terrazzo + Marble Veining + Brass Inlay Grout (map + bump + roughness)
   */
  function createTerrazzoPBR() {
    const rand = mulberry32(404);
    const S = 1024;
    const diff = makeCanvas(S, S);
    const rough = makeCanvas(S, S);
    const bump = makeCanvas(S, S);

    // Warm travertine/cream marble base
    const grad = diff.ctx.createLinearGradient(0, 0, S, S);
    grad.addColorStop(0, '#c8c1b6');
    grad.addColorStop(0.5, '#d5cfc4');
    grad.addColorStop(1, '#c3bbb0');
    diff.ctx.fillStyle = grad;
    diff.ctx.fillRect(0, 0, S, S);

    // Polished stone roughness (low = glossy ~0.16)
    rough.ctx.fillStyle = '#333333';
    rough.ctx.fillRect(0, 0, S, S);
    bump.ctx.fillStyle = '#b0b0b0';
    bump.ctx.fillRect(0, 0, S, S);

    // Soft cloudy marble variation
    for (let i = 0; i < 80; i++) {
      const x = rand() * S, y = rand() * S, r = 40 + rand() * 130;
      const g = diff.ctx.createRadialGradient(x, y, 2, x, y, r);
      const tone = rand() > 0.5 ? 'rgba(245,241,234,0.16)' : 'rgba(130,122,110,0.14)';
      g.addColorStop(0, tone); g.addColorStop(1, 'rgba(0,0,0,0)');
      diff.ctx.fillStyle = g;
      diff.ctx.beginPath(); diff.ctx.arc(x, y, r, 0, Math.PI * 2); diff.ctx.fill();

      rough.ctx.fillStyle = rand() > 0.5 ? 'rgba(80,80,80,0.12)' : 'rgba(22,22,22,0.12)';
      rough.ctx.beginPath(); rough.ctx.arc(x, y, r, 0, Math.PI * 2); rough.ctx.fill();
    }

    // Subtle organic marble veins
    for (let v = 0; v < 26; v++) {
      let x = rand() * S, y = rand() * S;
      diff.ctx.strokeStyle = v % 3 === 0 ? 'rgba(250,247,240,0.32)' : 'rgba(110,104,95,0.16)';
      diff.ctx.lineWidth = 1 + rand() * 2.5;
      diff.ctx.beginPath(); diff.ctx.moveTo(x, y);
      for (let step = 0; step < 12; step++) {
        x += (rand() - 0.35) * 90;
        y += (rand() - 0.5) * 70;
        diff.ctx.lineTo(x, y);
      }
      diff.ctx.stroke();
    }

    // Fine aggregate terrazzo flecks
    const flecks = ['#6b655c', '#8c8070', '#a69888', '#4b5563', '#b5944a', '#ece7de'];
    for (let i = 0; i < 2400; i++) {
      const fx = rand() * S, fy = rand() * S;
      const fw = 1.5 + rand() * 5.5, fh = 1.5 + rand() * 5.5;
      diff.ctx.fillStyle = flecks[Math.floor(rand() * flecks.length)];
      diff.ctx.globalAlpha = 0.28 + rand() * 0.36;
      diff.ctx.save();
      diff.ctx.translate(fx, fy);
      diff.ctx.rotate(rand() * Math.PI);
      diff.ctx.fillRect(-fw / 2, -fh / 2, fw, fh);
      diff.ctx.restore();

      rough.ctx.fillStyle = rand() > 0.5 ? '#555555' : '#262626';
      rough.ctx.fillRect(fx, fy, fw, fh);
    }
    diff.ctx.globalAlpha = 1;

    // 4x4 tile grid with thin recessed matte grout + thin brushed brass divider
    const step = S / 2;
    [diff, rough, bump].forEach((layer, idx) => {
      const ctx = layer.ctx;
      ctx.strokeStyle = idx === 0 ? 'rgba(90,82,70,0.58)' : idx === 1 ? '#cccccc' : '#404040';
      ctx.lineWidth = idx === 0 ? 4 : 6;
      for (let p = 0; p <= S; p += step) {
        ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, S); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(S, p); ctx.stroke();
      }
      if (idx === 0) {
        ctx.strokeStyle = 'rgba(195,160,82,0.45)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(2, 2, S - 4, S - 4);
      }
    });

    return {
      map: setupTex(diff.c, 7, 9, true),
      roughnessMap: setupTex(rough.c, 7, 9, false),
      bumpMap: setupTex(bump.c, 7, 9, false)
    };
  }

  /**
   * Wet Night Basalt Cobblestone Road with Puddle Roughness Map
   */
  function createWetCobblePBR() {
    const rand = mulberry32(909);
    const S = 1024;
    const diff = makeCanvas(S, S);
    const rough = makeCanvas(S, S);
    const bump = makeCanvas(S, S);

    diff.ctx.fillStyle = '#0e131d';
    diff.ctx.fillRect(0, 0, S, S);
    rough.ctx.fillStyle = '#c8c8c8'; // damp mortar is rough
    rough.ctx.fillRect(0, 0, S, S);
    bump.ctx.fillStyle = '#202020';
    bump.ctx.fillRect(0, 0, S, S);

    const rows = 20, cols = 10;
    const rh = S / rows, cw = S / cols;
    for (let r = 0; r < rows; r++) {
      const off = (r % 2) * (cw * 0.5);
      for (let col = -1; col <= cols; col++) {
        const x = col * cw + off + 3;
        const y = r * rh + 3;
        const w = cw - 6;
        const h = rh - 6;
        const v = 30 + Math.floor(rand() * 26);
        const warm = rand() > 0.7 ? 5 : 0;
        diff.ctx.fillStyle = `rgb(${v + warm}, ${v + 4}, ${v + 12})`;
        diff.ctx.beginPath();
        diff.ctx.roundRect(x, y, w, h, 6);
        diff.ctx.fill();

        // Subtle stone speckle
        for (let k = 0; k < 6; k++) {
          diff.ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.14)';
          diff.ctx.fillRect(x + rand() * w, y + rand() * h, 4, 4);
        }

        const rVal = 65 + Math.floor(rand() * 85);
        rough.ctx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
        rough.ctx.beginPath(); rough.ctx.roundRect(x, y, w, h, 6); rough.ctx.fill();

        const bVal = 150 + Math.floor(rand() * 80);
        bump.ctx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
        bump.ctx.beginPath(); bump.ctx.roundRect(x, y, w, h, 6); bump.ctx.fill();
      }
    }

    // Glossy rain puddles (dark roughness = mirror-like reflection!)
    for (let p = 0; p < 14; p++) {
      const px = rand() * S, py = rand() * S;
      const pr = 45 + rand() * 115;
      const g = rough.ctx.createRadialGradient(px, py, 8, px, py, pr);
      g.addColorStop(0, 'rgba(10,10,10,0.92)');
      g.addColorStop(0.7, 'rgba(18,18,18,0.65)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      rough.ctx.fillStyle = g;
      rough.ctx.beginPath(); rough.ctx.arc(px, py, pr, 0, Math.PI * 2); rough.ctx.fill();

      const dg = diff.ctx.createRadialGradient(px, py, 8, px, py, pr);
      dg.addColorStop(0, 'rgba(8,14,24,0.45)');
      dg.addColorStop(1, 'rgba(0,0,0,0)');
      diff.ctx.fillStyle = dg;
      diff.ctx.beginPath(); diff.ctx.arc(px, py, pr, 0, Math.PI * 2); diff.ctx.fill();
    }

    return {
      map: setupTex(diff.c, 3, 9, true),
      roughnessMap: setupTex(rough.c, 3, 9, false),
      bumpMap: setupTex(bump.c, 3, 9, false)
    };
  }

  /**
   * Architectural Fluted Travertine / Warm Stone Wall Texture
   */
  function createFlutedStonePBR(baseHex = '#2a3342', rx = 4, ry = 2) {
    const rand = mulberry32(123);
    const { c: diffC, ctx: dCtx } = makeCanvas(512, 512);
    const { c: bumpC, ctx: bCtx } = makeCanvas(512, 512);
    dCtx.fillStyle = baseHex;
    dCtx.fillRect(0, 0, 512, 512);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, 512, 512);

    // Subtle stone grain
    for (let i = 0; i < 900; i++) {
      dCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
      dCtx.fillRect(rand() * 512, rand() * 512, 2 + rand() * 24, 1 + rand() * 2);
    }
    // Vertical architectural flutes/slats
    for (let x = 0; x < 512; x += 16) {
      dCtx.fillStyle = 'rgba(0,0,0,0.18)'; dCtx.fillRect(x, 0, 3, 512);
      dCtx.fillStyle = 'rgba(255,255,255,0.05)'; dCtx.fillRect(x + 3, 0, 2, 512);
      bCtx.fillStyle = '#202020'; bCtx.fillRect(x, 0, 4, 512);
      bCtx.fillStyle = '#e0e0e0'; bCtx.fillRect(x + 4, 0, 10, 512);
    }
    // Horizontal panel seams
    for (let y = 0; y < 512; y += 128) {
      dCtx.fillStyle = 'rgba(0,0,0,0.28)'; dCtx.fillRect(0, y, 512, 3);
      bCtx.fillStyle = '#151515'; bCtx.fillRect(0, y, 512, 4);
    }

    return {
      map: setupTex(diffC, rx, ry, true),
      bumpMap: setupTex(bumpC, rx, ry, false)
    };
  }

  /**
   * Warm Walnut Wood Slats (Roma Bar / Chai Cart / Benches)
   */
  function createWoodPBR(base = '#4a2e1b', rx = 2, ry = 1) {
    const rand = mulberry32(555);
    const { c: diffC, ctx: dCtx } = makeCanvas(512, 256);
    const { c: bumpC, ctx: bCtx } = makeCanvas(512, 256);
    dCtx.fillStyle = base;
    dCtx.fillRect(0, 0, 512, 256);
    bCtx.fillStyle = '#909090';
    bCtx.fillRect(0, 0, 512, 256);

    for (let y = 0; y < 256; y += 2) {
      dCtx.fillStyle = rand() > 0.5 ? 'rgba(255,215,175,0.06)' : 'rgba(15,8,4,0.14)';
      dCtx.fillRect(0, y, 512, 1.5);
    }
    // Vertical slat grooves
    for (let x = 0; x < 512; x += 24) {
      dCtx.fillStyle = 'rgba(12,6,3,0.48)'; dCtx.fillRect(x, 0, 5, 256);
      dCtx.fillStyle = 'rgba(255,220,180,0.08)'; dCtx.fillRect(x + 5, 0, 2, 256);
      bCtx.fillStyle = '#181818'; bCtx.fillRect(x, 0, 5, 256);
      bCtx.fillStyle = '#dcdcdc'; bCtx.fillRect(x + 5, 0, 17, 256);
    }
    return {
      map: setupTex(diffC, rx, ry, true),
      bumpMap: setupTex(bumpC, rx, ry, false)
    };
  }

  /**
   * Brick / Plastered Urban Building Facade with Realistic Warm Windows & Curtains
   */
  function createBuildingFacadePBR(seed, tintHex) {
    const rand = mulberry32(seed);
    const S = 512;
    const { c: diffC, ctx: dCtx } = makeCanvas(S, S);
    const { c: emC, ctx: eCtx } = makeCanvas(S, S);
    const { c: bumpC, ctx: bCtx } = makeCanvas(S, S);

    dCtx.fillStyle = tintHex;
    dCtx.fillRect(0, 0, S, S);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, S, S);
    bCtx.fillStyle = '#b0b0b0';
    bCtx.fillRect(0, 0, S, S);

    // Subtle weathered concrete/brick horizontal courses
    for (let y = 0; y < S; y += 14) {
      dCtx.fillStyle = 'rgba(0,0,0,0.1)';
      dCtx.fillRect(0, y, S, 2);
      bCtx.fillStyle = '#7c7c7c';
      bCtx.fillRect(0, y, S, 2);
    }
    for (let i = 0; i < 1200; i++) {
      dCtx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.08)';
      dCtx.fillRect(rand() * S, rand() * S, 3 + rand() * 8, 2 + rand() * 4);
    }

    // Recessed window bays (3 cols x 3 rows)
    const cols = 3, rows = 3;
    const marginX = 34, marginY = 38;
    const cellW = (S - marginX * 2) / cols;
    const cellH = (S - marginY * 2) / rows;
    for (let r = 0; r < rows; r++) {
      for (let col = 0; col < cols; col++) {
        const wx = marginX + col * cellW + 18;
        const wy = marginY + r * cellH + 16;
        const ww = cellW - 36;
        const wh = cellH - 38;

        // Concrete lintel & sill
        dCtx.fillStyle = 'rgba(10,12,18,0.6)'; dCtx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
        dCtx.fillStyle = '#475569'; dCtx.fillRect(wx - 6, wy + wh + 2, ww + 12, 8);
        bCtx.fillStyle = '#252525'; bCtx.fillRect(wx, wy, ww, wh);

        const lit = rand() > 0.36;
        if (lit) {
          const isCool = rand() > 0.72;
          const wg = dCtx.createLinearGradient(wx, wy, wx, wy + wh);
          wg.addColorStop(0, isCool ? '#7dd3fc' : '#fde68a');
          wg.addColorStop(0.65, isCool ? '#0284c7' : '#d97706');
          wg.addColorStop(1, '#1e1b2e');
          dCtx.fillStyle = wg; dCtx.fillRect(wx, wy, ww, wh);
          eCtx.fillStyle = wg; eCtx.fillRect(wx, wy, ww, wh);
        } else {
          dCtx.fillStyle = '#141a28'; dCtx.fillRect(wx, wy, ww, wh);
        }
        // Dark window mullions
        dCtx.fillStyle = '#0f172a';
        dCtx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
        dCtx.fillRect(wx, wy + wh * 0.55 - 2, ww, 4);
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(wx + ww / 2 - 2, wy, 4, wh);
        eCtx.fillRect(wx, wy + wh * 0.55 - 2, ww, 4);
      }
    }

    return {
      map: setupTex(diffC, 1, 1, true),
      emissiveMap: setupTex(emC, 1, 1, true),
      bumpMap: setupTex(bumpC, 1, 1, false)
    };
  }

  /**
   * Fabric Striped Canopy Texture (Street Market Stalls)
   */
  function createAwningTexture(colA, colB) {
    const { c, ctx } = makeCanvas(256, 256);
    for (let x = 0; x < 256; x += 32) {
      ctx.fillStyle = (x / 32) % 2 === 0 ? colA : colB;
      ctx.fillRect(x, 0, 32, 256);
    }
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(0,0,0,0.22)');
    g.addColorStop(0.5, 'rgba(255,255,255,0.06)');
    g.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    return setupTex(c, 2, 1, true);
  }

  /**
   * Soft Radial Glow Sprite Texture (streetlamps, pendant lights, Edison bulbs, light pools)
   */
  function createGlowTexture(rgbaInner = 'rgba(255,232,175,0.95)', rgbaMid = 'rgba(255,195,95,0.32)') {
    const { c, ctx } = makeCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    g.addColorStop(0, rgbaInner);
    g.addColorStop(0.35, rgbaMid);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    return tex;
  }

  /**
   * Soft Contact Shadow Blob Texture (grounds shoppers, kiosks, pedestals)
   */
  function createContactShadowTexture() {
    const { c, ctx } = makeCanvas(128, 128);
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    g.addColorStop(0, 'rgba(0,0,0,0.52)');
    g.addColorStop(0.55, 'rgba(0,0,0,0.2)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  /**
   * Leaf Cluster Alpha Sprite Texture (realistic layered indoor trees instead of blobby spheres)
   */
  function createFoliageTexture() {
    const rand = mulberry32(77);
    const { c, ctx } = makeCanvas(256, 256);
    ctx.clearRect(0, 0, 256, 256);
    const greens = ['#14532d', '#166534', '#15803d', '#1e5f36', '#2a6f40'];
    for (let i = 0; i < 36; i++) {
      const a = rand() * Math.PI * 2;
      const d = rand() * 68;
      const lx = 128 + Math.cos(a) * d;
      const ly = 128 + Math.sin(a) * d;
      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(rand() * Math.PI * 2);
      ctx.fillStyle = greens[Math.floor(rand() * greens.length)];
      ctx.beginPath();
      ctx.ellipse(0, 0, 22 + rand() * 14, 9 + rand() * 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(134,239,172,0.22)';
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(-18, 0); ctx.lineTo(18, 0); ctx.stroke();
      ctx.restore();
    }
    const tex = new THREE.CanvasTexture(c);
    if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  /**
   * Gradient Twilight Sky Dome with Distant Illuminated City Skyline Silhouette
   */
  function createTwilightSkyTexture() {
    const rand = mulberry32(2026);
    const { c, ctx } = makeCanvas(1024, 512);
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0.0, '#040712');
    g.addColorStop(0.32, '#0c1530');
    g.addColorStop(0.55, '#1b2648');
    g.addColorStop(0.76, '#383052');
    g.addColorStop(0.92, '#4f3a4a');
    g.addColorStop(1.0, '#1c1d2c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 512);

    // Subtle stars near zenith
    for (let i = 0; i < 140; i++) {
      ctx.fillStyle = `rgba(255,255,255,${0.25 + rand() * 0.65})`;
      const s = rand() > 0.85 ? 2 : 1.2;
      ctx.fillRect(rand() * 1024, rand() * 220, s, s);
    }

    // Distant city skyline silhouette along horizon
    let x = 0;
    while (x < 1024) {
      const bw = 20 + Math.floor(rand() * 44);
      const bh = 38 + Math.floor(rand() * 98);
      const by = 432 - bh;
      ctx.fillStyle = '#0c1222';
      ctx.fillRect(x, by, bw, bh + 80);
      // Tiny illuminated windows
      for (let wy = by + 8; wy < 428; wy += 10) {
        for (let wx = x + 5; wx < x + bw - 6; wx += 8) {
          if (rand() > 0.52) {
            ctx.fillStyle = rand() > 0.25 ? 'rgba(253,224,71,0.58)' : 'rgba(125,211,252,0.5)';
            ctx.fillRect(wx, wy, 3, 4);
          }
        }
      }
      x += bw - 2;
    }

    const tex = new THREE.CanvasTexture(c);
    if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  /**
   * High-Resolution Luxury Storefront Signage (crisp serif/sans typography + brass hairline border)
   */
  function createSignTexture(title, subtitle, bgHex, accentHex, glow = true) {
    const { c, ctx } = makeCanvas(1024, 256);
    const g = ctx.createLinearGradient(0, 0, 1024, 256);
    g.addColorStop(0, bgHex);
    g.addColorStop(1, '#090d14');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 256);

    ctx.strokeStyle = accentHex;
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 6;
    ctx.strokeRect(18, 18, 988, 220);
    ctx.globalAlpha = 1;

    if (glow) {
      ctx.shadowColor = accentHex;
      ctx.shadowBlur = 20;
    }
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 84px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 512, 134);

    ctx.shadowBlur = 8;
    ctx.fillStyle = accentHex;
    ctx.font = '600 30px JetBrains Mono, monospace';
    ctx.fillText(subtitle, 512, 196);
    ctx.shadowBlur = 0;

    const tex = new THREE.CanvasTexture(c);
    tex.anisotropy = 8;
    if (THREE.sRGBEncoding) tex.encoding = THREE.sRGBEncoding;
    return tex;
  }

  global.AuraTextures = {
    buildEnvMap,
    createTerrazzoPBR,
    createWetCobblePBR,
    createFlutedStonePBR,
    createWoodPBR,
    createBuildingFacadePBR,
    createAwningTexture,
    createGlowTexture,
    createContactShadowTexture,
    createFoliageTexture,
    createTwilightSkyTexture,
    createSignTexture
  };
})(window);
