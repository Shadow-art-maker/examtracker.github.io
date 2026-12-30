/* ==========================================================================
   FormTrack — 3D Engine & Tactile Motion Controller (Zero Dependencies)
   - Full-viewport 3D projected particle field, floating wireframe cubes,
     orbital deadline rings & breathing horizon grid on <canvas>
   - Spring-damped 3D mouse tilt + specular glare on cards & KPIs
   - Smooth 3D counter roll animation & scroll parallax
   - Respects prefers-reduced-motion & user 3D Motion toggle
   ========================================================================== */

(() => {
  'use strict';

  const MOTION_KEY = 'formtrack_3d_enabled_v1';
  const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let enabled = (() => {
    const saved = localStorage.getItem(MOTION_KEY);
    if (saved !== null) return saved === 'true';
    return !prefersReduced;
  })();

  const pointer = {
    nx: 0, // -1..1 normalized mouse
    ny: 0,
    tx: 0, // target
    ty: 0,
    active: false
  };

  let scrollY = window.scrollY || 0;
  let smoothScroll = scrollY;

  /* ------------------------------------------------------------------------
     Theme-Aware Color Palette
     ------------------------------------------------------------------------ */
  function isDark() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  }

  /* ------------------------------------------------------------------------
     1. 3D Canvas Background Renderer (Custom Perspective Projection)
     ------------------------------------------------------------------------ */
  const canvas = document.getElementById('bg3d');
  const ctx = canvas ? canvas.getContext('2d') : null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;
  let lastTime = 0;

  // 3D Geometry: Unit cube vertices & edges
  const CUBE_VERTS = [
    [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
    [-1, -1,  1], [1, -1,  1], [1, 1,  1], [-1, 1,  1]
  ];
  const CUBE_EDGES = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7]
  ];
  // Octahedron (crystal) vertices & edges
  const OCTA_VERTS = [
    [0, 1.35, 0], [0, -1.35, 0],
    [1, 0, 0], [-1, 0, 0],
    [0, 0, 1], [0, 0, -1]
  ];
  const OCTA_EDGES = [
    [0, 2], [0, 3], [0, 4], [0, 5],
    [1, 2], [1, 3], [1, 4], [1, 5],
    [2, 4], [4, 3], [3, 5], [5, 2]
  ];

  // World objects
  const polyhedra = [];
  const particles = [];

  function initWorld() {
    polyhedra.length = 0;
    particles.length = 0;

    // Floating wireframe glass prisms (spread around edges so center stays airy)
    const count = 9;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const spreadX = side * (320 + Math.random() * 520);
      polyhedra.push({
        kind: i % 3 === 0 ? 'octa' : 'cube',
        x: spreadX,
        y: (Math.random() - 0.5) * 680,
        z: 180 + Math.random() * 760,
        size: 26 + Math.random() * 44,
        rx: Math.random() * Math.PI * 2,
        ry: Math.random() * Math.PI * 2,
        rz: Math.random() * Math.PI * 2,
        vrx: (Math.random() - 0.5) * 0.28,
        vry: (Math.random() - 0.5) * 0.34,
        vrz: (Math.random() - 0.5) * 0.14,
        bobSpeed: 0.4 + Math.random() * 0.65,
        bobAmp: 12 + Math.random() * 20,
        phase: Math.random() * Math.PI * 2,
        hue: i % 3 === 0 ? 'emerald' : (i % 3 === 1 ? 'blue' : 'violet')
      });
    }

    // 3D depth constellation nodes
    const pCount = window.innerWidth < 700 ? 42 : 76;
    for (let i = 0; i < pCount; i++) {
      particles.push({
        x: (Math.random() - 0.5) * 1650,
        y: (Math.random() - 0.5) * 980,
        z: 80 + Math.random() * 1050,
        r: 1.4 + Math.random() * 2.6,
        vx: (Math.random() - 0.5) * 11,
        vy: (Math.random() - 0.5) * 9,
        vz: (Math.random() - 0.5) * 14,
        tone: i % 5 === 0 ? 'emerald' : (i % 7 === 0 ? 'amber' : 'blue')
      });
    }
  }

  function resize() {
    if (!canvas || !ctx) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function rotatePoint(p, rx, ry, rz) {
    let [x, y, z] = p;
    // Rotate X
    const cx = Math.cos(rx), sx = Math.sin(rx);
    let y1 = y * cx - z * sx;
    let z1 = y * sx + z * cx;
    y = y1; z = z1;
    // Rotate Y
    const cy = Math.cos(ry), sy = Math.sin(ry);
    let x1 = x * cy + z * sy;
    z1 = -x * sy + z * cy;
    x = x1; z = z1;
    // Rotate Z
    const cz = Math.cos(rz), sz = Math.sin(rz);
    x1 = x * cz - y * sz;
    y1 = x * sz + y * cz;
    return [x1, y1, z];
  }

  function project(x, y, z, fov = 620) {
    const camX = pointer.nx * 78;
    const camY = pointer.ny * 46 + (smoothScroll * 0.14);
    const dz = z + 260;
    if (dz <= 10) return null;
    const scale = fov / dz;
    return {
      sx: width * 0.5 + (x - camX) * scale,
      sy: height * 0.46 + (y - camY) * scale,
      scale,
      depth: Math.max(0, Math.min(1, 1 - dz / 1380))
    };
  }

  function toneColor(tone, alpha, dark) {
    if (tone === 'emerald') return dark ? `rgba(52, 211, 153, ${alpha})` : `rgba(5, 150, 105, ${alpha})`;
    if (tone === 'violet') return dark ? `rgba(129, 140, 248, ${alpha})` : `rgba(79, 70, 229, ${alpha})`;
    if (tone === 'amber') return dark ? `rgba(251, 191, 36, ${alpha})` : `rgba(217, 119, 6, ${alpha})`;
    return dark ? `rgba(96, 165, 250, ${alpha})` : `rgba(29, 78, 216, ${alpha})`;
  }

  function drawHorizonGrid(t, dark) {
    const cols = 14;
    const rows = 10;
    const spacingX = 155;
    const spacingZ = 105;
    const floorY = 390;
    const zOffset = (t * 28) % spacingZ;

    ctx.lineWidth = 1;
    // Perspective Z-lines
    for (let c = -cols / 2; c <= cols / 2; c++) {
      const wx = c * spacingX;
      const p1 = project(wx, floorY, 60);
      const p2 = project(wx, floorY, rows * spacingZ + 60);
      if (!p1 || !p2) continue;
      const edgeFade = 1 - Math.abs(c) / (cols / 2 + 1);
      const alpha = (dark ? 0.14 : 0.085) * edgeFade;
      const grad = ctx.createLinearGradient(p1.sx, p1.sy, p2.sx, p2.sy);
      grad.addColorStop(0, dark ? `rgba(59,130,246,${alpha})` : `rgba(29,78,216,${alpha})`);
      grad.addColorStop(1, 'rgba(59,130,246,0)');
      ctx.strokeStyle = grad;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
    }

    // Horizontal depth lines scrolling forward
    for (let r = 0; r < rows; r++) {
      const wz = r * spacingZ + (spacingZ - zOffset) + 40;
      const pL = project((-cols / 2) * spacingX, floorY, wz);
      const pR = project((cols / 2) * spacingX, floorY, wz);
      if (!pL || !pR) continue;
      const fade = Math.max(0, 1 - r / rows);
      const alpha = (dark ? 0.13 : 0.075) * fade * fade;
      ctx.strokeStyle = dark ? `rgba(99,102,241,${alpha})` : `rgba(37,99,235,${alpha})`;
      ctx.beginPath();
      ctx.moveTo(pL.sx, pL.sy);
      ctx.lineTo(pR.sx, pR.sy);
      ctx.stroke();
    }
  }

  function drawFrame(now) {
    if (!ctx) return;
    if (!lastTime) lastTime = now;
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;
    const t = now * 0.001;
    const dark = isDark();

    // Smooth pointer & scroll damping
    pointer.nx += (pointer.tx - pointer.nx) * Math.min(1, dt * 4.5);
    pointer.ny += (pointer.ty - pointer.ny) * Math.min(1, dt * 4.5);
    smoothScroll += (scrollY - smoothScroll) * Math.min(1, dt * 6);

    ctx.clearRect(0, 0, width, height);

    // Subtle atmospheric glow blobs rendered inside canvas
    const g1x = width * 0.18 + pointer.nx * 35;
    const g1y = height * 0.2 + pointer.ny * 25;
    const g1 = ctx.createRadialGradient(g1x, g1y, 10, g1x, g1y, Math.max(width, height) * 0.42);
    g1.addColorStop(0, dark ? 'rgba(37, 99, 235, 0.16)' : 'rgba(59, 130, 246, 0.11)');
    g1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, width, height);

    const g2x = width * 0.84 - pointer.nx * 28;
    const g2y = height * 0.18 + pointer.ny * 22;
    const g2 = ctx.createRadialGradient(g2x, g2y, 10, g2x, g2y, Math.max(width, height) * 0.36);
    g2.addColorStop(0, dark ? 'rgba(16, 185, 129, 0.11)' : 'rgba(14, 165, 233, 0.09)');
    g2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, width, height);

    // 3D Horizon Grid
    drawHorizonGrid(t, dark);

    // Update & project constellation particles
    const projectedPts = [];
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (enabled) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (p.x > 840) p.x = -840;
        if (p.x < -840) p.x = 840;
        if (p.y > 500) p.y = -500;
        if (p.y < -500) p.y = 500;
        if (p.z > 1150) p.z = 80;
        if (p.z < 80) p.z = 1150;
      }
      const pr = project(p.x, p.y, p.z);
      if (pr && pr.sx > -40 && pr.sx < width + 40 && pr.sy > -40 && pr.sy < height + 40) {
        projectedPts.push({ p, pr });
      }
    }

    // Subtle 3D constellation links
    ctx.lineWidth = 0.85;
    for (let i = 0; i < projectedPts.length; i++) {
      const a = projectedPts[i];
      for (let j = i + 1; j < projectedPts.length; j++) {
        const b = projectedPts[j];
        const dx = a.pr.sx - b.pr.sx;
        const dy = a.pr.sy - b.pr.sy;
        const distSq = dx * dx + dy * dy;
        if (distSq < 135 * 135) {
          const proximity = 1 - Math.sqrt(distSq) / 135;
          const alpha = proximity * Math.min(a.pr.depth, b.pr.depth) * (dark ? 0.24 : 0.13);
          ctx.strokeStyle = toneColor('blue', alpha.toFixed(3), dark);
          ctx.beginPath();
          ctx.moveTo(a.pr.sx, a.pr.sy);
          ctx.lineTo(b.pr.sx, b.pr.sy);
          ctx.stroke();
        }
      }
    }

    // Draw nodes
    for (let i = 0; i < projectedPts.length; i++) {
      const { p, pr } = projectedPts[i];
      const radius = Math.max(0.9, p.r * pr.scale * 1.1);
      const alpha = (dark ? 0.65 : 0.42) * pr.depth;
      ctx.fillStyle = toneColor(p.tone, alpha.toFixed(3), dark);
      ctx.beginPath();
      ctx.arc(pr.sx, pr.sy, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw floating 3D wireframe polyhedra
    for (let i = 0; i < polyhedra.length; i++) {
      const obj = polyhedra[i];
      if (enabled) {
        obj.rx += obj.vrx * dt;
        obj.ry += obj.vry * dt;
        obj.rz += obj.vrz * dt;
      }
      const bobY = Math.sin(t * obj.bobSpeed + obj.phase) * obj.bobAmp;
      const verts = obj.kind === 'octa' ? OCTA_VERTS : CUBE_VERTS;
      const edges = obj.kind === 'octa' ? OCTA_EDGES : CUBE_EDGES;

      const pts2d = verts.map(v => {
        const rv = rotatePoint([v[0] * obj.size, v[1] * obj.size, v[2] * obj.size], obj.rx, obj.ry, obj.rz);
        return project(obj.x + rv[0], obj.y + bobY + rv[1], obj.z + rv[2]);
      });

      const depthAlpha = pts2d[0] ? pts2d[0].depth : 0.4;
      ctx.strokeStyle = toneColor(obj.hue, ((dark ? 0.36 : 0.22) * depthAlpha).toFixed(3), dark);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (const [e0, e1] of edges) {
        const a = pts2d[e0];
        const b = pts2d[e1];
        if (!a || !b) continue;
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
      }
      ctx.stroke();

      // Tiny glowing vertex dots
      ctx.fillStyle = toneColor(obj.hue, ((dark ? 0.55 : 0.32) * depthAlpha).toFixed(3), dark);
      for (const pt of pts2d) {
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(1.2, 2.2 * pt.scale), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (enabled) {
      rafId = requestAnimationFrame(drawFrame);
    } else {
      rafId = null;
    }
  }

  function startLoop() {
    if (!ctx) return;
    if (rafId !== null) cancelAnimationFrame(rafId);
    lastTime = 0;
    rafId = requestAnimationFrame(drawFrame);
  }

  function renderStaticFrame() {
    if (!ctx) return;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    drawFrame(performance.now());
  }

  /* ------------------------------------------------------------------------
     2. Interactive 3D Tilt + Dynamic Specular Glare for Cards & Hero Stage
     ------------------------------------------------------------------------ */
  function attachTiltListeners() {
    let activeCard = null;

    document.addEventListener('pointermove', e => {
      // Normalized viewport coords for canvas parallax + hero 3D diorama
      pointer.tx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      pointer.ty = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;

      if (!enabled) return;

      // Drive Hero 3D diorama subtle tilt
      const diorama = document.getElementById('hero3dStage');
      if (diorama) {
        diorama.style.setProperty('--hx', `${(-pointer.ty * 11).toFixed(2)}deg`);
        diorama.style.setProperty('--hy', `${(pointer.tx * 15).toFixed(2)}deg`);
      }

      // Check hovered tiltable card
      const card = e.target.closest('.tilt-card');
      if (activeCard && activeCard !== card) {
        resetCardTilt(activeCard);
        activeCard = null;
      }
      if (!card) return;
      activeCard = card;

      const rect = card.getBoundingClientRect();
      const px = (e.clientX - rect.left) / Math.max(1, rect.width);
      const py = (e.clientY - rect.top) / Math.max(1, rect.height);
      const maxTilt = card.classList.contains('hero-card') ? 2.4 : (card.classList.contains('stat-card') ? 8 : 6.5);
      const rx = (0.5 - py) * 2 * maxTilt;
      const ry = (px - 0.5) * 2 * maxTilt;

      card.classList.add('is-tilting');
      card.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
      card.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
      card.style.setProperty('--mx', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--my', `${(py * 100).toFixed(1)}%`);
    }, { passive: true });

    document.addEventListener('pointerleave', () => {
      pointer.tx = 0;
      pointer.ty = 0;
      if (activeCard) {
        resetCardTilt(activeCard);
        activeCard = null;
      }
    });

    document.addEventListener('mouseout', e => {
      if (activeCard && e.relatedTarget === null) {
        resetCardTilt(activeCard);
        activeCard = null;
      }
    });
  }

  function resetCardTilt(card) {
    card.classList.remove('is-tilting');
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--ry', '0deg');
  }

  /* ------------------------------------------------------------------------
     3. Scroll Progress Depth Bar
     ------------------------------------------------------------------------ */
  function updateScrollBar() {
    scrollY = window.scrollY || 0;
    const bar = document.getElementById('scrollProgressBar');
    if (!bar) return;
    const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const pct = Math.min(1, Math.max(0, scrollY / max));
    bar.style.transform = `scaleX(${pct.toFixed(4)})`;
  }

  /* ------------------------------------------------------------------------
     4. Smooth Animated Counter (used by app.js KPI updates)
     ------------------------------------------------------------------------ */
  function animateValue(node, targetVal) {
    if (!node) return;
    const end = Number(targetVal) || 0;
    const start = Number(node.dataset.currentVal ?? node.textContent) || 0;
    node.dataset.currentVal = String(end);

    if (!enabled || start === end) {
      node.textContent = String(end);
      return;
    }

    const duration = 380;
    const t0 = performance.now();
    const tick = now => {
      const p = Math.min(1, (now - t0) / duration);
      // easeOutCubic
      const eased = 1 - Math.pow(1 - p, 3);
      node.textContent = String(Math.round(start + (end - start) * eased));
      if (p < 1) requestAnimationFrame(tick);
      else node.textContent = String(end);
    };
    requestAnimationFrame(tick);
  }

  /* ------------------------------------------------------------------------
     5. Toggle Control & Public API
     ------------------------------------------------------------------------ */
  function applyMotionClass() {
    document.body.classList.toggle('motion-3d-off', !enabled);
    const btn = document.getElementById('motionToggle');
    if (btn) {
      btn.setAttribute('aria-pressed', String(enabled));
      btn.classList.toggle('active', enabled);
      const label = btn.querySelector('.motion-label');
      if (label) label.textContent = enabled ? '3D On' : '3D Off';
    }
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    localStorage.setItem(MOTION_KEY, String(enabled));
    applyMotionClass();
    if (enabled) {
      startLoop();
    } else {
      document.querySelectorAll('.tilt-card').forEach(resetCardTilt);
      renderStaticFrame();
    }
  }

  function init() {
    resize();
    initWorld();
    applyMotionClass();
    attachTiltListeners();
    updateScrollBar();

    window.addEventListener('resize', () => {
      resize();
      if (!enabled) renderStaticFrame();
    }, { passive: true });

    window.addEventListener('scroll', updateScrollBar, { passive: true });

    const btn = document.getElementById('motionToggle');
    if (btn) {
      btn.addEventListener('click', () => setEnabled(!enabled));
    }

    if (enabled) startLoop();
    else renderStaticFrame();
  }

  // Expose tiny helper for app.js
  window.FormTrack3D = {
    isEnabled: () => enabled,
    animateValue,
    refreshTheme: () => {
      if (!enabled) renderStaticFrame();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
