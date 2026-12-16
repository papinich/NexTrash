/* NEXTRASH 3D Smart Bin Engine (NexTrash) & Spatial Glass Motion Controller */
(() => {
  const prefersReducedMotion = () =>
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------------------------------------------------
     1. Mouse Specular Glare + Smooth Inertia Scroll (No 3D Tilt)
     --------------------------------------------------------- */
  function initNextrashMotion() {
    if (prefersReducedMotion()) return;

    let rafMotion = null;
    let lastEvt = null;

    document.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerType !== "mouse") return;
        lastEvt = e;
        if (rafMotion) return;
        rafMotion = requestAnimationFrame(() => {
          rafMotion = null;
          if (!lastEvt) return;
          const glass = lastEvt.target && lastEvt.target.closest ? lastEvt.target.closest(".glass-surface") : null;
          if (glass) {
            const r = glass.getBoundingClientRect();
            const gx = ((lastEvt.clientX - r.left) / Math.max(1, r.width)) * 100;
            const gy = ((lastEvt.clientY - r.top) / Math.max(1, r.height)) * 100;
            glass.style.setProperty("--mx", `${gx.toFixed(1)}%`);
            glass.style.setProperty("--my", `${gy.toFixed(1)}%`);
          }
        });
      },
      { passive: true }
    );

    // Lightweight Lenis-inspired smooth wheel easing inside drawer & wide modal
    const attachSmoothScroll = (el) => {
      if (!el || el.dataset.nxSmooth) return;
      el.dataset.nxSmooth = "1";
      let targetScroll = el.scrollTop;
      let animId = null;

      el.addEventListener(
        "wheel",
        (e) => {
          if (e.target && e.target.closest && e.target.closest(".bin3d-stage")) return;
          if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
          if (el.scrollHeight <= el.clientHeight) return;
          e.preventDefault();
          if (!animId) targetScroll = el.scrollTop;
          targetScroll = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, targetScroll + e.deltaY * 0.88));
          const tick = () => {
            const diff = targetScroll - el.scrollTop;
            if (Math.abs(diff) < 0.5) {
              el.scrollTop = targetScroll;
              animId = null;
              return;
            }
            el.scrollTop += diff * 0.14;
            animId = requestAnimationFrame(tick);
          };
          if (!animId) animId = requestAnimationFrame(tick);
        },
        { passive: false }
      );
    };

    attachSmoothScroll(document.getElementById("drawer-body"));
    attachSmoothScroll(document.getElementById("wide-modal-body"));

    // Spring HUD entrance using Motion library (graceful fallback if offline)
    const M = window.Motion;
    if (M && typeof M.animate === "function") {
      const hudEls = document.querySelectorAll(".hud-top-left, .hud-top-right, .hud-right-rail, .hud-bottom-right");
      hudEls.forEach((el, i) => {
        M.animate(
          el,
          { opacity: [0, 1], transform: ["translateY(-10px) scale(0.96)", "translateY(0px) scale(1)"] },
          { duration: 0.48, delay: 0.05 * i, easing: [0.22, 1, 0.36, 1] }
        );
      });

      // Tactile spring rebound on interactive buttons
      document.addEventListener("pointerdown", (e) => {
        const btn = e.target && e.target.closest
          ? e.target.closest(".btn-solid, .btn-outline, .hud-btn, .hud-rail-btn, .mnav-btn, .dnav-btn")
          : null;
        if (!btn || btn.disabled) return;
        M.animate(btn, { transform: ["scale(1)", "scale(0.95)", "scale(1)"] }, { duration: 0.28, easing: [0.34, 1.56, 0.64, 1] });
      });
    }
  }

  let drawerScrollObserver = null;

  function animateNextrashDrawer() {
    if (drawerScrollObserver) {
      drawerScrollObserver.disconnect();
      drawerScrollObserver = null;
    }
    if (prefersReducedMotion()) return;
    const body = document.getElementById("drawer-body");
    if (!body) return;

    const items = Array.from(body.querySelectorAll(":scope > .bin-card, :scope > .section-box, :scope > .state-box, #tong-list-host > .bin-card"));
    if (!items.length) return;

    const bodyRect = body.getBoundingClientRect();
    const M = window.Motion;
    let visibleIdx = 0;

    // 1) Stagger-animate items currently visible in the scroll viewport
    // 2) Queue below-the-fold items for silky scroll-reveal via IntersectionObserver
    const scrollTargets = [];
    items.forEach((el) => {
      const r = el.getBoundingClientRect();
      const inInitialView = r.top < bodyRect.bottom + 24;
      if (inInitialView) {
        if (M && typeof M.animate === "function") {
          M.animate(
            el,
            { opacity: [0, 1], transform: ["translateY(16px) scale(0.98)", "translateY(0px) scale(1)"] },
            { duration: 0.38, delay: Math.min(visibleIdx, 6) * 0.042, easing: [0.22, 1, 0.36, 1] }
          );
        }
        visibleIdx++;
      } else {
        el.classList.add("nx-scroll-item");
        scrollTargets.push(el);
      }
    });

    if (scrollTargets.length && "IntersectionObserver" in window) {
      drawerScrollObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-in-view");
              drawerScrollObserver.unobserve(entry.target);
            }
          });
        },
        { root: body, threshold: 0.06, rootMargin: "0px 0px -8px 0px" }
      );
      scrollTargets.forEach((el) => drawerScrollObserver.observe(el));
    }
  }

  /* ---------------------------------------------------------
     2. Interactive 3D Smart Bin (ESP32, GPS NEO-6M, 3x HC-SR04,
        Physical Touching Organik & Anorganik Probes -> fallback B3)
     --------------------------------------------------------- */
  function mountNextrash3D(container, opts = {}) {
    if (!container) return null;
    const isLarge = Boolean(opts.large);

    container.innerHTML = `
      <div class="bin3d-wrap ${isLarge ? "large" : ""}">
        <div class="bin3d-stage">
          <canvas class="bin3d-canvas" aria-label="Model 3D interaktif NexTrash"></canvas>
          <div class="bin3d-hotspot-card" hidden role="status" aria-live="polite"></div>
        </div>

        <div class="bin3d-controls">
          <div class="filter-grid-2">
            <div class="field-group">
              <label>Mode tampilan</label>
              <select class="field-select glass-select bin3d-mode-sel" aria-label="Mode tampilan 3D">
                <option value="solid">Bodi</option>
                <option value="glass" selected>Transparan</option>
                <option value="hidden">Rangka</option>
                <option value="sensor">Sensor</option>
              </select>
            </div>
            <div class="field-group">
              <label>Sudut kamera</label>
              <select class="field-select glass-select bin3d-view-sel" aria-label="Sudut kamera 3D">
                <option value="iso" selected>3D</option>
                <option value="front">Depan</option>
                <option value="side">Samping</option>
                <option value="top">Atas</option>
              </select>
            </div>
          </div>

          <div class="bin3d-status">Tarik untuk memutar model 3D. Klik titik lingkaran pada sensor untuk zoom dan melihat detail komponen.</div>

          <div class="bin3d-action-row">
            <select class="field-select glass-select bin3d-select" aria-label="Pilih kategori sampah atau full sistem">
              <option value="full">Full Sistem</option>
              <option value="0">Organik</option>
              <option value="1">Anorganik</option>
              <option value="2">B3</option>
            </select>
            <button type="button" class="btn-solid sm bin3d-run-btn">Jalankan siklus</button>
          </div>

          <div class="row between wrap" style="margin-top:4px">
            <label class="row" style="font-size:12px;font-weight:600">
              <input type="checkbox" class="bin3d-spin-chk" ${prefersReducedMotion() ? "" : "checked"}>
              Putar otomatis
            </label>
            <label class="row" style="font-size:12px;font-weight:600">
              <input type="checkbox" class="bin3d-label-chk" checked>
              Titik sensor
            </label>
          </div>
        </div>
      </div>
    `;

    const canvas = container.querySelector(".bin3d-canvas");
    const ctx = canvas.getContext("2d");
    const hotspotCard = container.querySelector(".bin3d-hotspot-card");
    const statusEl = container.querySelector(".bin3d-status");
    const modeSel = container.querySelector(".bin3d-mode-sel");
    const viewSel = container.querySelector(".bin3d-view-sel");
    const sampleSel = container.querySelector(".bin3d-select");
    const runBtn = container.querySelector(".bin3d-run-btn");
    const spinChk = container.querySelector(".bin3d-spin-chk");
    const labelChk = container.querySelector(".bin3d-label-chk");

    const names = ["Organik", "Anorganik", "B3"];
    const s = {
      w: 75,
      d: 45,
      h: 85,
      body: "#f3f6f4",
      accent: "#5b6e2c",
      colors: ["#5b6e2c", "#3b6e5c", "#ff5a22"],
      levels: [38, 62, 22],
      mode: "glass",
      alpha: 0.26,
      yaw: -0.52,
      elev: 0.56,
      zoom: 1,
      panX: 0,
      panY: 0,
      labels: true,
      autoSpin: !prefersReducedMotion(),
      busy: false,
      scanning: false,
      probe: 0, // 0 = retracted, 1 = physically touching waste sample
      selectedHotspot: null,
      token: 0,
      camToken: 0,
      gate: 0,
      travel: 0,
      open: 0,
      tilt: 0,
      fall: 0,
      target: 0,
      sample: false,
    };

    let faces = [];
    let hotspots = [];
    let screenHotspots = [];
    let hoveredHotspot = null;
    const hoverScale = {};
    let guidedCard = null;
    let W = 0;
    let H = 0;
    let k = 1;
    let destroyed = false;
    let spinRaf = null;
    let pointer = null;
    let pointerMoved = false;

    const clamp = (x, a, b) => Math.max(a, Math.min(x, b));
    const I = (x) => x;
    const sub = (a, b) => a.map((x, i) => x - b[i]);
    const dot = (a, b) => a.reduce((t, x, i) => t + x * b[i], 0);
    const cross = (a, b) => [
      a[1] * b[2] - a[2] * b[1],
      a[2] * b[0] - a[0] * b[2],
      a[0] * b[1] - a[1] * b[0],
    ];
    const norm = (a) => {
      const m = Math.hypot(...a) || 1;
      return a.map((x) => x / m);
    };

    function face(v, col, n, layer = "struct", group = "") {
      faces.push({ v, col, n, layer, group });
    }
    function box(x, y, z, w, d, h, col, n, layer = "struct", tf = I, group = "") {
      if (Math.min(w, d, h) <= 0) return;
      const v = [
        [-1, -1, -1],
        [1, -1, -1],
        [1, 1, -1],
        [-1, 1, -1],
        [-1, -1, 1],
        [1, -1, 1],
        [1, 1, 1],
        [-1, 1, 1],
      ].map((p) => tf([x + (p[0] * w) / 2, y + (p[1] * d) / 2, z + (p[2] * h) / 2]));
      for (const f of [
        [0, 3, 2, 1],
        [0, 1, 5, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 0, 4, 7],
        [4, 5, 6, 7],
      ]) {
        face(
          f.map((i) => v[i]),
          col,
          n,
          layer,
          group
        );
      }
    }
    function ring(w, d, r, z, x = 0, y = 0) {
      const a = [];
      r = Math.min(r, w / 2 - 0.01, d / 2 - 0.01);
      for (const [cx, cy, b] of [
        [w / 2 - r, d / 2 - r, 0],
        [-w / 2 + r, d / 2 - r, 90],
        [-w / 2 + r, -d / 2 + r, 180],
        [w / 2 - r, -d / 2 + r, 270],
      ]) {
        for (let i = 0; i <= 5; i++) {
          const t = ((b + i * 18) * Math.PI) / 180;
          a.push([x + cx + r * Math.cos(t), y + cy + r * Math.sin(t), z]);
        }
      }
      return a;
    }
    function join(a, b, col, n, layer, group = "") {
      for (let i = 0; i < a.length; i++) {
        const j = (i + 1) % a.length;
        face([a[i], a[j], b[j], b[i]], col, n, layer, group);
      }
    }
    function round(x, y, z, w, d, h, r, col, n, layer = "struct", group = "") {
      const a = ring(w, d, r, z - h / 2, x, y);
      const b = ring(w, d, r, z + h / 2, x, y);
      join(a, b, col, n, layer, group);
      face(a.slice().reverse(), col, n, layer, group);
      face(b, col, n, layer, group);
    }
    function addHotspot(id, p, title, desc, cam) {
      hotspots.push({ id, p, title, desc, cam });
    }

    function buildModel() {
      faces = [];
      hotspots = [];
      const { w, d, h } = s;
      const q = w / 3;
      const R = Math.min(5, w * 0.08, d * 0.14);
      const z = h - 1.2;
      const ty = -d * 0.1;
      const tw = Math.min(q - 4, 20);
      const td = d * 0.39;
      const mw = tw - 1.5;
      const md = td - 1.5;
      const tz = h * 0.8;
      const bh = h * 0.55;
      const top = 5 + bh;
      const dark = "#222b14";
      const steel = "#9ca894";

      // Base & feet
      round(0, 0, 3, w - 1, d - 1, 4, R, dark, "Base", "struct");
      for (const x of [-w / 2 + 5, w / 2 - 5]) {
        for (const y of [-d / 2 + 5, d / 2 - 5]) {
          round(x, y, 0.8, 5, 5, 1.6, 1, dark, "Feet", "struct");
        }
      }

      // Outer body shell
      const rs = [
        [w - 2, d - 2, R - 1, 4],
        [w, d, R, 7],
        [w, d, R, 12],
        [w, d, R, 13],
        [w, d, R, z - 2],
        [w - 1, d - 1, R, z],
      ];
      const cs = [dark, dark, s.accent, s.body, dark];
      for (let i = 0; i < rs.length - 1; i++) {
        join(ring(...rs[i]), ring(...rs[i + 1]), cs[i], "Shell", "shell");
      }

      // Roof with rectangular inlet
      const outer = ring(w - 1, d - 1, R, z);
      const inner = [
        [mw / 2, ty + md / 2, z],
        [-mw / 2, ty + md / 2, z],
        [-mw / 2, ty - md / 2, z],
        [mw / 2, ty - md / 2, z],
      ];
      const angles = [...outer, ...inner].map((p) => Math.atan2(p[1] - ty, p[0])).sort((a, b) => a - b);
      const hit = (polyPts, a) => {
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        for (let i = 0; i < polyPts.length; i++) {
          const p = polyPts[i];
          const p2 = polyPts[(i + 1) % polyPts.length];
          const ex = p2[0] - p[0];
          const ey = p2[1] - p[1];
          const px = p[0];
          const py = p[1] - ty;
          const det = dx * ey - dy * ex;
          if (Math.abs(det) < 1e-8) continue;
          const r = (px * ey - py * ex) / det;
          const u = (px * dy - py * dx) / det;
          if (r >= 0 && u >= -1e-6 && u <= 1.000001) return [r * dx, ty + r * dy, z];
        }
        return [0, ty, z];
      };
      for (let i = 0; i < angles.length; i++) {
        const a = angles[i];
        const b = angles[(i + 1) % angles.length];
        face([hit(outer, a), hit(outer, b), hit(inner, b), hit(inner, a)], dark, "Roof", "shell");
      }

      // Inlet throat & sliding lid + hand proximity sensor
      for (const x of [-mw / 2 - 0.4, mw / 2 + 0.4]) box(x, ty, z - 2.5, 0.8, md + 1.6, 5, "#1e2d12", "Throat", "shell");
      for (const y of [ty - md / 2 - 0.4, ty + md / 2 + 0.4]) box(0, y, z - 2.5, mw, 0.8, 5, "#1e2d12", "Throat", "shell");
      const slide = md + 0.8;
      const ly = ty + slide * s.gate;
      round(0, ly, h - 0.55, mw + 1.5, md + 1.4, 1.1, 1.5, s.body, "Sliding_lid", "shell");
      for (const x of [-mw / 2 - 1.3, mw / 2 + 1.3]) round(x, ty + slide / 2, z + 0.25, 0.55, md + slide + 1.5, 0.4, 0.2, steel, "Lid_rail", "shell");
      const hx = mw / 2 + 7;
      const hy = ty - md / 2 + 2;
      round(hx, hy, z + 0.35, 5, 4, 0.7, 1, "#1e2d12", "Hand_sensor", "sensor", "hand");
      round(hx, hy, z + 0.75, 1.8, 1.8, 0.2, 0.8, s.gate > 0.05 ? "#7d8d39" : "#ff5a22", "Hand_sensor_lens", "sensor", "hand");
      box(mw / 2 + 3, ty + md / 2, z - 3, 4, 4, 4, "#5b6e2c", "Lid_servo", "struct");

      addHotspot(
        "hand",
        [hx, hy, h + 1],
        "Sensor Tangan IR",
        "Mendeteksi tangan pengguna di atas inlet untuk menggeser tutup atas otomatis.",
        { yaw: -0.35, elev: 0.78, zoom: 1.48 }
      );

      // 3 independent compartments + Detailed 3x Ultrasonic HC-SR04 sensors
      for (let i = 0; i < 3; i++) {
        const x = (i - 1) * q;
        const bw = q - 3;
        const bd = d - 7;
        const col = s.colors[i];
        box(x, 0, 5.6, bw, bd, 1.2, col, "Bin_bottom_" + i, "struct");
        for (const side of [-1, 1]) box(x + side * (bw / 2 - 0.35), 0, 5 + bh / 2, 0.7, bd, bh, col, "Bin_side_" + i, "struct");
        box(x, bd / 2 - 0.35, 5 + bh / 2, bw - 1.4, 0.7, bh, col, "Bin_back_" + i, "struct");
        box(x, -bd / 2 + 0.35, 5 + bh / 2, bw - 1.4, 0.7, bh, col, "Bin_front_" + i, "struct");
        const o = i === s.target ? s.open : 0;
        box(x, bd / 2 - 1, top + 1, bw, 3, 3, dark, "Roller_" + i, "struct");
        const stepP = (bd - 2) / 10;
        for (let j = 0; j < 10; j++) {
          const a = -bd / 2 + j * stepP + (bd - 2) * o;
          const b = Math.min(a + stepP - 0.08, bd / 2 - 2);
          if (b > a) box(x, (a + b) / 2, top + 0.45, bw - 0.4, b - a, 0.65, col, "Cover_" + i, "struct");
        }

        // Detailed HC-SR04 Ultrasonic Sensor
        const uy = bd / 2 - 4.5;
        const uz = top - 0.8;
        const uGroup = "ultrasonic_" + i;
        box(x, uy, uz, 7.6, 3.2, 0.5, "#5b6e2c", "HCSR04_pcb_" + i, "sensor", I, uGroup);
        box(x, uy + 0.8, uz + 0.4, 2.2, 0.8, 0.45, "#cbd5e1", "HCSR04_xtal_" + i, "sensor", I, uGroup);
        for (const dx of [-2.1, 2.1]) {
          round(x + dx, uy, uz - 1.1, 2.5, 2.5, 1.8, 1.2, "#cbd5e1", "HCSR04_drum_" + i, "sensor", uGroup);
          round(x + dx, uy, uz - 2.05, 1.6, 1.6, 0.15, 0.75, "#334155", "HCSR04_mesh_" + i, "sensor", uGroup);
        }

        if (s.levels[i] > 0) {
          const fillH = ((bh - 4) * s.levels[i]) / 100;
          box(x, 0, 6 + fillH / 2, bw - 2, bd - 2, fillH, ["#7d8d39", "#3b6e5c", "#ff5a22"][i], "Waste_" + i, "struct");
        }
        if (s.mode !== "solid") {
          addHotspot(
            uGroup,
            [x, uy, uz - 1],
            "Ultrasonik HC-SR04",
            `Sensor jarak ultrasonik di atas kompartemen ${names[i]} untuk mengukur persentase isi secara real-time.`,
            { yaw: [-0.62, 0, 0.62][i], elev: 0.44, zoom: 1.52 }
          );
        }
      }

      // Moving inspection tray
      for (const y of [ty - td / 2 - 1.4, ty + td / 2 + 1.4]) box(0, y, tz - 1.5, w - 4, 1.2, 1.2, steel, "Tray_rail", "struct");
      const tx = (s.target - 1) * q * s.travel;
      const ang = s.tilt * 1.35;
      for (const sign of [-1, 1]) {
        const hx2 = sign * (tw / 2);
        const tf = (p) => [
          tx + hx2 + p[0] * Math.cos(ang) + sign * p[2] * Math.sin(ang),
          ty + p[1],
          tz + sign * p[0] * Math.sin(ang) + p[2] * Math.cos(ang),
        ];
        box((-sign * tw) / 4, 0, 0, tw / 2 - 0.1, td, 0.7, "#cbd5e1", "Tray_floor", "struct", tf);
        box(tx + hx2, ty, tz + 1, 0.7, td, 2, steel, "Tray_side", "struct");
      }

      // PHYSICAL SENSOR 1: Sensor Organik (Kelembapan/Kapasitif) — slides INWARD (s.probe) to physically touch waste!
      const probeStroke = 6.2 * s.probe;
      const oxBase = -mw / 2 - 3.6;
      const ox = oxBase + probeStroke;
      const oy = ty;
      const oz = tz + 2.8;
      const orgActive = s.scanning && s.target === 0;
      // Linear actuator rod behind Sensor Organik
      box(oxBase - 1.5 + probeStroke / 2, oy, oz, 3.2 + probeStroke, 1.0, 1.0, steel, "Org_rod", "struct");
      box(ox, oy, oz, 2.2, 5.6, 3.2, "#5b6e2c", "Org_pcb", "sensor", I, "organic");
      box(ox + 2.4, oy - 1.1, oz - 0.3, 3.0, 0.7, 0.45, "#d4a017", "Org_prong_1", "sensor", I, "organic");
      box(ox + 2.4, oy + 1.1, oz - 0.3, 3.0, 0.7, 0.45, "#d4a017", "Org_prong_2", "sensor", I, "organic");
      round(ox, oy, oz + 1.8, 1.2, 1.2, 0.4, 0.55, orgActive ? "#a3c653" : "#7d8d39", "Org_led", "sensor", "organic");

      // PHYSICAL SENSOR 2: Sensor Anorganik (Induktif) — slides INWARD (s.probe) to physically touch waste!
      const axBase = mw / 2 + 3.8;
      const ax = axBase - probeStroke;
      const ay = ty;
      const az = tz + 2.8;
      const anorgActive = s.scanning && s.target === 1;
      // Linear actuator rod behind Sensor Anorganik
      box(axBase + 1.5 - probeStroke / 2, ay, az, 3.2 + probeStroke, 1.0, 1.0, steel, "Anorg_rod", "struct");
      round(ax, ay, az, 4.4, 3.0, 3.0, 1.4, "#cbd5e1", "Anorg_barrel", "sensor", "inorganic");
      round(ax - 2.4, ay, az, 1.1, 2.6, 2.6, 1.2, "#ff5a22", "Anorg_tip", "sensor", "inorganic");
      box(ax + 2.5, ay, az, 1.4, 2.4, 2.4, "#222b14", "Anorg_cap", "sensor", I, "inorganic");
      round(ax + 2.5, ay, az + 1.35, 1.1, 1.1, 0.35, 0.5, anorgActive ? "#ff5a22" : "#6b7a58", "Anorg_led", "sensor", "inorganic");

      // DETAILED ESP32 DEVKIT
      const ex = w / 2 - 11;
      const ey = d / 2 - 6.5;
      const ez = z - 7;
      box(ex, ey, ez, 12.5, 6.4, 0.7, "#0f2d26", "ESP32_pcb", "sensor", I, "esp32");
      box(ex - 1.4, ey, ez + 0.9, 5.4, 4.4, 1.1, "#cbd5e1", "ESP32_shield", "sensor", I, "esp32");
      box(ex - 4.9, ey, ez + 0.45, 1.6, 3.6, 0.2, "#eab308", "ESP32_ant", "sensor", I, "esp32");
      box(ex + 5.6, ey, ez + 0.7, 1.8, 2.4, 0.9, "#94a3b8", "ESP32_usb", "sensor", I, "esp32");
      for (const py of [-2.6, 2.6]) {
        box(ex + 0.6, ey + py, ez - 0.55, 10.6, 0.8, 0.8, "#1e293b", "ESP32_pins", "sensor", I, "esp32");
      }
      round(ex + 3.6, ey - 1.2, ez + 0.55, 0.9, 0.9, 0.3, 0.4, s.scanning ? "#ff5a22" : "#7d8d39", "ESP32_led", "sensor", "esp32");

      // DETAILED GPS NEO-6M MODULE
      const gx = -w / 2 + 11;
      const gy = d / 2 - 6.5;
      const gz = z - 7;
      box(gx, gy, gz, 8.2, 6.2, 0.6, "#5b6e2c", "GPS_pcb", "sensor", I, "gps");
      box(gx, gy, gz + 1.0, 5.2, 5.2, 1.4, "#e7dcc2", "GPS_ceramic", "sensor", I, "gps");
      round(gx, gy, gz + 1.75, 1.2, 1.2, 0.15, 0.55, "#94a3b8", "GPS_dot", "sensor", "gps");
      round(gx + 3.2, gy - 1.8, gz + 0.5, 0.9, 0.9, 0.3, 0.4, "#4ade80", "GPS_led", "sensor", "gps");

      if (s.mode !== "solid") {
        addHotspot(
          "organic",
          [ox, oy, oz + 2.4],
          "Sensor Kelembapan",
          "Probe kelembapan kapasitif yang maju menyentuh sampah untuk mendeteksi kadar air bahan organik.",
          { yaw: -0.25, elev: 0.52, zoom: 1.58 }
        );
        addHotspot(
          "inorganic",
          [ax, ay, az + 2.4],
          "Sensor Induktif",
          "Sensor induktif bertutup oranye yang maju menyentuh sampah anorganik. Jika keduanya FALSE, ESP32 mengarahkan ke B3.",
          { yaw: 0.25, elev: 0.52, zoom: 1.58 }
        );
        addHotspot(
          "esp32",
          [ex, ey, ez + 2.0],
          "ESP32 DevKit",
          "Mikrokontroler utama dengan Wi-Fi untuk membaca sensor, menggerakkan servo pemilah, dan mengirim data ke server.",
          { yaw: 0.55, elev: 0.72, zoom: 1.58 }
        );
        addHotspot(
          "gps",
          [gx, gy, gz + 2.2],
          "GPS NEO-6M",
          "Modul pelacak koordinat lokasi unit dengan antena keramik agar posisi tong selalu sinkron di peta.",
          { yaw: -0.75, elev: 0.72, zoom: 1.58 }
        );
      }

      if (s.sample) {
        const zz = tz + 2 + (top - 3 - (tz + 2)) * s.fall;
        round(tx, ty, zz, 4.4, 5.2, 2.2, 1, ["#7d8d39", "#3b6e5c", "#ff5a22"][s.target], "Sample", "sensor");
      }
    }

    function project(p) {
      const [x, y, z] = p;
      const z0 = z - s.h / 2;
      const ca = Math.cos(s.yaw);
      const sa = Math.sin(s.yaw);
      const ce = Math.cos(s.elev);
      const se = Math.sin(s.elev);
      return [
        W / 2 + s.panX + k * (ca * x + sa * y),
        H * 0.56 + s.panY - k * (-sa * se * x + ca * se * y + ce * z0),
        sa * ce * x - ca * ce * y + se * z0,
      ];
    }

    function poly(pts, col) {
      ctx.beginPath();
      pts.forEach((a, i) => (i ? ctx.lineTo(a[0], a[1]) : ctx.moveTo(a[0], a[1])));
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
    }

    function shade(hex, mult) {
      const n = parseInt(hex.slice(1), 16);
      return (
        "rgb(" +
        [n >> 16, (n >> 8) & 255, n & 255].map((x) => Math.round(clamp(x * mult, 0, 255))).join(",") +
        ")"
      );
    }

    function updateHotspotCard() {
      // In Perbesar (large) mode, explanations are rendered directly on canvas with leader lines to the working sensor
      if (isLarge) {
        hotspotCard.hidden = true;
        hotspotCard.innerHTML = "";
        return;
      }
      const data = guidedCard || (s.selectedHotspot ? hotspots.find((h) => h.id === s.selectedHotspot) : null);
      if (!data) {
        hotspotCard.hidden = true;
        hotspotCard.innerHTML = "";
        return;
      }
      hotspotCard.hidden = false;
      hotspotCard.innerHTML = `
        <div class="row between" style="gap:8px">
          <strong>${data.title}</strong>
          ${guidedCard ? "" : `<button type="button" class="b3d-close-hs" aria-label="Tutup detail sensor">×</button>`}
        </div>
        <p>${data.desc}</p>
      `;
      const closeBtn = hotspotCard.querySelector(".b3d-close-hs");
      if (closeBtn) {
        closeBtn.addEventListener("click", () => selectHotspot(null));
      }
    }

    function wrapCanvasLines(text, maxW) {
      const words = String(text || "").split(/\s+/).filter(Boolean);
      const lines = [];
      let line = "";
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > maxW && line) {
          lines.push(line);
          line = word;
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      return lines;
    }

    function drawLargeSensorCallout() {
      if (!isLarge) return;
      const hs = s.selectedHotspot ? hotspots.find((h) => h.id === s.selectedHotspot) : null;
      const data = guidedCard || hs;
      if (!data) return;

      // Anchor directly to the working sensor's 3D coordinates (or top-center mechanism if tray step)
      const anchor3d = hs ? hs.p : [0, -s.d * 0.1, s.h * 0.78];
      const p = project(anchor3d);
      const ax = clamp(p[0], 24, W - 24);
      const ay = clamp(p[1], 28, H - 28);

      const goRight = ax >= W * 0.46;
      const textMaxW = Math.min(248, Math.max(150, W * 0.28));
      const padX = 22;

      // Elbow point angled smoothly away from the 3D bin silhouette
      const elbowDx = goRight ? Math.min(92, Math.max(44, W - padX - textMaxW - ax)) : -Math.min(92, Math.max(44, ax - padX - textMaxW));
      const ex = clamp(ax + elbowDx, padX + 40, W - padX - 40);
      const ey = clamp(ay < H * 0.35 ? ay + 24 : ay - 26, 46, H - 78);
      const shelfEnd = goRight ? Math.min(W - padX, ex + textMaxW) : Math.max(padX, ex - textMaxW);

      ctx.save();

      // 1) Active sensor pulse halo & anchor dot
      ctx.beginPath();
      ctx.arc(ax, ay, 12, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 90, 34, 0.3)";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(ax, ay, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = "#ff5a22";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();

      // 2) Crisp angled architectural leader line (no heavy box!)
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ex, ey);
      ctx.lineTo(shelfEnd, ey);
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#ff5a22";
      ctx.shadowColor = "rgba(14, 22, 8, 0.55)";
      ctx.shadowBlur = 6;
      ctx.stroke();

      // Small end-cap dot on the shelf
      ctx.beginPath();
      ctx.arc(shelfEnd, ey, 3, 0, Math.PI * 2);
      ctx.fillStyle = "#ff5a22";
      ctx.fill();

      // 3) Clean floating callout typography directly on the shelf (no column/box!)
      ctx.textAlign = goRight ? "left" : "right";
      ctx.textBaseline = "bottom";
      const tx = goRight ? ex + 6 : ex - 6;

      ctx.font = '700 13.5px "Manrope", system-ui, sans-serif';
      ctx.fillStyle = "#f4f9f1";
      ctx.shadowColor = "rgba(12, 20, 6, 0.78)";
      ctx.shadowBlur = 8;
      ctx.fillText(data.title, tx, ey - 7);

      ctx.font = '500 11.8px "Manrope", system-ui, sans-serif';
      ctx.fillStyle = "#d8ebcd";
      ctx.textBaseline = "top";
      const lines = wrapCanvasLines(data.desc, Math.abs(shelfEnd - ex) - 8);
      lines.forEach((ln, idx) => {
        ctx.fillText(ln, tx, ey + 7 + idx * 16.5);
      });

      ctx.restore();
    }

    function draw() {
      if (!W || destroyed) return;
      k = Math.min(W / (s.w + 46), H / (s.h + 36)) * s.zoom;
      ctx.clearRect(0, 0, W, H);
      buildModel();

      const eye = [
        Math.sin(s.yaw) * Math.cos(s.elev),
        -Math.cos(s.yaw) * Math.cos(s.elev),
        Math.sin(s.elev),
      ];
      const light = norm([-0.55, -0.8, 1]);

      ctx.strokeStyle = "rgba(91, 110, 44, 0.2)";
      ctx.lineWidth = 1;
      for (let i = -60; i <= 60; i += 20) {
        for (const line of [
          [
            [-60, i, 0],
            [60, i, 0],
          ],
          [
            [i, -60, 0],
            [i, 60, 0],
          ],
        ]) {
          const [a, b] = line.map(project);
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
          ctx.stroke();
        }
      }

      const solidList = [];
      const ghostList = [];
      for (const f of faces) {
        if (s.mode === "hidden" && f.layer === "shell") continue;
        if (s.mode === "sensor" && f.layer === "shell") continue;
        if (s.mode === "solid" && f.layer !== "shell" && !/^(Base|Feet|Hand_sensor)/.test(f.n)) continue;
        const n = norm(cross(sub(f.v[1], f.v[0]), sub(f.v[2], f.v[0])));
        if (dot(n, eye) < 0) continue;
        const p = f.v.map(project);
        const depth = p.reduce((a, b) => a + b[2], 0) / p.length;
        const isHighlighted = s.selectedHotspot && f.group === s.selectedHotspot;
        const boost = isHighlighted ? 1.24 : 1;
        const col = shade(f.col, (0.78 + 0.28 * Math.max(0, dot(n, light))) * boost);
        const isGhost =
          (s.mode === "glass" && f.layer === "shell") ||
          (s.mode === "sensor" && f.layer === "struct") ||
          (s.selectedHotspot && f.layer === "sensor" && f.group && f.group !== s.selectedHotspot && s.mode === "sensor");
        (isGhost ? ghostList : solidList).push({ p, depth, col, n: f.n });
      }

      const renderList = (arr) => arr.sort((a, b) => a.depth - b.depth).forEach((f) => poly(f.p, f.col));
      if (s.mode === "solid") {
        const details = solidList.filter((f) => /^(Sliding_lid|Lid_rail|Hand_sensor)/.test(f.n));
        renderList(solidList.filter((f) => !details.includes(f)));
        renderList(details);
      } else if (s.mode === "sensor") {
        ctx.globalAlpha = 0.16;
        renderList(ghostList);
        ctx.globalAlpha = 1;
        renderList(solidList);
      } else {
        renderList(solidList);
        ctx.globalAlpha = s.alpha;
        renderList(ghostList);
        ctx.globalAlpha = 1;
      }

      if (s.mode === "solid" && Math.cos(s.yaw) > 0.14 && s.elev < 1.35) {
        const y = -s.d / 2 - 0.2;
        const drawText = (t, x, z, size, col) => {
          const p = project([x, y, z]);
          const a = project([x + 1, y, z]);
          const b = project([x, y, z - 1]);
          ctx.save();
          ctx.transform(a[0] - p[0], a[1] - p[1], b[0] - p[0], b[1] - p[1], p[0], p[1]);
          ctx.font = `700 ${size}px Manrope, sans-serif`;
          ctx.textAlign = "center";
          ctx.fillStyle = col;
          ctx.fillText(t, 0, 0);
          ctx.restore();
        };
        drawText("NEXTRASH", 0, s.h * 0.67, Math.min(3.5, s.w * 0.048), "#1e2d12");
        for (let i = 0; i < 3; i++) {
          const x = (i - 1) * (s.w / 3);
          drawText(names[i].toUpperCase(), x, s.h * 0.44, 1.85, s.colors[i]);
          drawText(s.levels[i] + "%", x, s.h * 0.36, 1.8, "#3b4d22");
        }
      }

      // Interactive Hotspot Circles (automatically hidden while cycle animation is running)
      screenHotspots = [];
      if (s.labels && !s.busy) {
        for (const hs of hotspots) {
          const p = project(hs.p);
          const x = clamp(p[0], 14, W - 14);
          const y = clamp(p[1], 14, H - 14);
          const active = s.selectedHotspot === hs.id;
          const hv = hoverScale[hs.id] || 0;
          screenHotspots.push({ ...hs, x, y });

          // Outer halo ring (expands smoothly on hover or active)
          const haloR = active ? 14 + hv * 2 : 9 + hv * 5.5;
          ctx.beginPath();
          ctx.arc(x, y, haloR, 0, Math.PI * 2);
          ctx.fillStyle = active
            ? "rgba(255, 90, 34, 0.36)"
            : `rgba(91, 110, 44, ${(0.24 + hv * 0.24).toFixed(2)})`;
          ctx.fill();

          // Inner interactive dot (scales up smoothly on hover)
          const dotR = active ? 6.8 + hv * 1 : 5 + hv * 2.4;
          ctx.beginPath();
          ctx.arc(x, y, dotR, 0, Math.PI * 2);
          ctx.fillStyle = active || hv > 0.45 ? "#ff5a22" : "#5b6e2c";
          ctx.fill();
          ctx.lineWidth = 2 + hv * 0.6;
          ctx.strokeStyle = "#ffffff";
          ctx.stroke();
        }
      }

      // Direct architectural leader-line callout in Perbesar (large) mode
      drawLargeSensorCallout();
    }

    function animateCamera(targetCam) {
      const token = ++s.camToken;
      const from = { yaw: s.yaw, elev: s.elev, zoom: s.zoom };
      const start = performance.now();
      const dur = 420;
      const easeOut = (t) => 1 - Math.pow(1 - t, 3);
      function tick(now) {
        if (destroyed || s.camToken !== token) return;
        const a = clamp((now - start) / dur, 0, 1);
        const e = easeOut(a);
        s.yaw = from.yaw + (targetCam.yaw - from.yaw) * e;
        s.elev = from.elev + (targetCam.elev - from.elev) * e;
        s.zoom = from.zoom + (targetCam.zoom - from.zoom) * e;
        draw();
        if (a < 1) requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    }

    function selectHotspot(id) {
      if (!id || s.selectedHotspot === id) {
        s.selectedHotspot = null;
        updateHotspotCard();
        animateCamera({ yaw: -0.52, elev: 0.56, zoom: 1 });
        return;
      }
      const hs = hotspots.find((h) => h.id === id);
      if (!hs) return;
      s.selectedHotspot = id;
      updateHotspotCard();
      animateCamera(hs.cam);
    }

    function resize() {
      if (destroyed) return;
      const r = canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = r.width;
      H = r.height;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    }

    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    function spinTick() {
      if (destroyed) return;
      let needsDraw = false;
      if (s.autoSpin && !pointer && !s.busy && !s.selectedHotspot) {
        s.yaw += 0.0042;
        needsDraw = true;
      }
      // Smoothly lerp hotspot circle hover scale
      for (const hs of hotspots) {
        const target = hoveredHotspot === hs.id ? 1 : 0;
        const cur = hoverScale[hs.id] || 0;
        const diff = target - cur;
        if (Math.abs(diff) > 0.005) {
          hoverScale[hs.id] = cur + diff * 0.18;
          needsDraw = true;
        } else if (cur !== target) {
          hoverScale[hs.id] = target;
          needsDraw = true;
        }
      }
      if (needsDraw) draw();
      spinRaf = requestAnimationFrame(spinTick);
    }
    spinRaf = requestAnimationFrame(spinTick);

    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      pointer = [e.clientX, e.clientY];
      pointerMoved = false;
    };
    canvas.onpointermove = (e) => {
      if (!pointer) {
        if (!s.labels || s.busy) return;
        const r = canvas.getBoundingClientRect();
        const cx = e.clientX - r.left;
        const cy = e.clientY - r.top;
        const hit = screenHotspots.find((hs) => Math.hypot(hs.x - cx, hs.y - cy) <= 18);
        const nextId = hit ? hit.id : null;
        if (hoveredHotspot !== nextId) {
          hoveredHotspot = nextId;
          canvas.style.cursor = nextId ? "pointer" : "grab";
        }
        return;
      }
      const dx = e.clientX - pointer[0];
      const dy = e.clientY - pointer[1];
      if (Math.hypot(dx, dy) > 3) pointerMoved = true;
      s.yaw -= dx * 0.01;
      s.elev = clamp(s.elev + dy * 0.009, 0.04, 1.52);
      pointer = [e.clientX, e.clientY];
      draw();
    };
    canvas.onpointerleave = () => {
      hoveredHotspot = null;
      canvas.style.cursor = "grab";
    };
    canvas.onpointerup = (e) => {
      const wasClick = pointer && !pointerMoved;
      pointer = null;
      if (!wasClick || !s.labels || s.busy) return;
      const r = canvas.getBoundingClientRect();
      const cx = e.clientX - r.left;
      const cy = e.clientY - r.top;
      const hit = screenHotspots.find((hs) => Math.hypot(hs.x - cx, hs.y - cy) <= 18);
      if (hit) {
        selectHotspot(hit.id);
      } else if (s.selectedHotspot) {
        selectHotspot(null);
      }
    };
    canvas.onpointercancel = () => {
      pointer = null;
    };
    canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        s.zoom = clamp(s.zoom * Math.exp(-e.deltaY * 0.001), 0.65, 2.2);
        draw();
      },
      { passive: false }
    );

    const views = { iso: { yaw: -0.52, elev: 0.56, zoom: 1 }, front: { yaw: 0, elev: 0.08, zoom: 1 }, side: { yaw: Math.PI / 2, elev: 0.1, zoom: 1 }, top: { yaw: 0, elev: 1.5, zoom: 1 } };
    modeSel.addEventListener("change", () => {
      s.mode = modeSel.value;
      s.selectedHotspot = null;
      updateHotspotCard();
      draw();
    });
    viewSel.addEventListener("change", () => {
      s.selectedHotspot = null;
      updateHotspotCard();
      animateCamera(views[viewSel.value]);
    });
    spinChk.addEventListener("change", () => {
      s.autoSpin = spinChk.checked;
    });
    labelChk.addEventListener("change", () => {
      s.labels = labelChk.checked;
      if (!s.labels) {
        s.selectedHotspot = null;
        updateHotspotCard();
      }
      draw();
    });

    const ease = (t) => t * t * (3 - 2 * t);
    function anim(ms, fn, token) {
      return new Promise((resolve) => {
        const start = performance.now();
        function f(now) {
          if (destroyed || s.token !== token) return resolve(false);
          const a = clamp((now - start) / ms, 0, 1);
          fn(ease(a));
          draw();
          if (a >= 1) resolve(true);
          else requestAnimationFrame(f);
        }
        requestAnimationFrame(f);
      });
    }

    function camAnim(ms, targetCam, token) {
      return new Promise((resolve) => {
        const from = { yaw: s.yaw, elev: s.elev, zoom: s.zoom };
        const start = performance.now();
        const easeOut = (t) => 1 - Math.pow(1 - t, 3);
        function f(now) {
          if (destroyed || s.token !== token) return resolve(false);
          const a = clamp((now - start) / ms, 0, 1);
          const e = easeOut(a);
          s.yaw = from.yaw + (targetCam.yaw - from.yaw) * e;
          s.elev = from.elev + (targetCam.elev - from.elev) * e;
          s.zoom = from.zoom + (targetCam.zoom - from.zoom) * e;
          draw();
          if (a >= 1) resolve(true);
          else requestAnimationFrame(f);
        }
        requestAnimationFrame(f);
      });
    }

    runBtn.addEventListener("click", async () => {
      if (s.busy) return;
      const token = ++s.token;
      const isFull = sampleSel.value === "full";
      s.target = isFull ? 0 : Number(sampleSel.value) || 0;
      s.selectedHotspot = null;
      guidedCard = null;
      updateHotspotCard();
      s.busy = true;
      runBtn.disabled = true;
      sampleSel.disabled = true;

      if (isFull) {
        if (s.mode === "solid") {
          s.mode = "glass";
          modeSel.value = "glass";
        }
        const focusStep = async (hsId, title, desc, cam) => {
          s.selectedHotspot = hsId;
          guidedCard = { title, desc };
          updateHotspotCard();
          return camAnim(420, cam, token);
        };

        const rounds = [
          {
            idx: 0,
            label: "Organik",
            probeHs: "organic",
            probeTitle: "Sensor Kelembapan & Induktif",
            probeDesc: "Tahap 1 (Organik): Kedua sensor maju menyentuh sampel sampah di baki pemeriksaan.",
            probeCam: { yaw: -0.22, elev: 0.48, zoom: 1.58 },
            espDesc: "Organik: Kelembapan = TRUE, Induktif = FALSE -> Diarahkan ke kompartemen Organik.",
            ultraHs: "ultrasonic_0",
            ultraCam: { yaw: -0.62, elev: 0.44, zoom: 1.54 },
          },
          {
            idx: 1,
            label: "Anorganik",
            probeHs: "inorganic",
            probeTitle: "Sensor Kelembapan & Induktif",
            probeDesc: "Tahap 2 (Anorganik): Kedua sensor maju menyentuh sampel anorganik di baki.",
            probeCam: { yaw: 0.22, elev: 0.48, zoom: 1.58 },
            espDesc: "Anorganik: Kelembapan = FALSE, Induktif = TRUE -> Diarahkan ke kompartemen Anorganik.",
            ultraHs: "ultrasonic_1",
            ultraCam: { yaw: 0, elev: 0.44, zoom: 1.54 },
          },
          {
            idx: 2,
            label: "B3",
            probeHs: "organic",
            probeTitle: "Sensor Kelembapan & Induktif",
            probeDesc: "Tahap 3 (B3): Kedua sensor maju menyentuh sampel sampah di baki pemeriksaan.",
            probeCam: { yaw: 0, elev: 0.5, zoom: 1.56 },
            espDesc: "B3: Kelembapan = FALSE, Induktif = FALSE -> ESP32 otomatis mengarahkan ke kompartemen B3.",
            ultraHs: "ultrasonic_2",
            ultraCam: { yaw: 0.62, elev: 0.44, zoom: 1.54 },
          },
        ];

        for (let rIdx = 0; rIdx < rounds.length; rIdx++) {
          const r = rounds[rIdx];
          s.target = r.idx;

          // A. Sensor Tangan IR + Tutup Geser
          statusEl.textContent = `Full Sistem (${rIdx + 1}/3 ${r.label}): Sensor Tangan IR membuka tutup geser atas.`;
          if (!(await focusStep("hand", "Sensor Tangan IR", `Tahap ${rIdx + 1} (${r.label}): Mendeteksi tangan pengguna dan menggeser tutup atas otomatis.`, { yaw: -0.32, elev: 0.76, zoom: 1.44 }))) return;
          if (!(await anim(380, (t) => (s.gate = t), token))) return;
          s.sample = true;
          draw();
          if (!(await anim(340, (t) => (s.gate = 1 - t), token))) return;

          // B. Sensor Kelembapan & Induktif menyentuh fisik sampah
          statusEl.textContent = `Full Sistem (${rIdx + 1}/3 ${r.label}): Sensor Kelembapan & Induktif menyentuh sampel.`;
          if (!(await focusStep(r.probeHs, r.probeTitle, r.probeDesc, r.probeCam))) return;
          if (!(await anim(460, (t) => (s.probe = t), token))) return;

          // C. ESP32 DevKit membaca hasil
          statusEl.textContent = `Full Sistem (${rIdx + 1}/3 ${r.label}): ESP32 DevKit menentukan jalur ${r.label}.`;
          s.scanning = true;
          if (!(await focusStep("esp32", "ESP32 DevKit", r.espDesc, { yaw: 0.55, elev: 0.72, zoom: 1.56 }))) return;
          if (!(await anim(760, () => {}, token))) return;
          s.scanning = false;
          if (!(await anim(360, (t) => (s.probe = 1 - t), token))) return;

          // D. Baki pemilah mengantar ke kompartemen
          statusEl.textContent = `Full Sistem (${rIdx + 1}/3 ${r.label}): Baki memindahkan sampah ke kompartemen ${r.label}.`;
          if (!(await focusStep(null, "Mekanisme Pemilah", `Baki bergeser menuju kompartemen ${r.label}, katup membuka, dan sampah dijatuhkan.`, { yaw: -0.42, elev: 0.46, zoom: 1.08 }))) return;
          if (!(await anim(520, (t) => (s.travel = t), token))) return;
          if (!(await anim(340, (t) => (s.open = t), token))) return;
          if (!(await anim(280, (t) => (s.tilt = t), token))) return;
          if (!(await anim(300, (t) => (s.fall = t), token))) return;
          s.sample = false;
          s.levels[r.idx] = Math.min(100, s.levels[r.idx] + 6);
          if (!(await anim(260, (t) => (s.tilt = 1 - t), token))) return;
          if (!(await anim(320, (t) => (s.open = 1 - t), token))) return;
          if (!(await anim(420, (t) => (s.travel = 1 - t), token))) return;
          s.fall = 0;

          // E. Ultrasonik HC-SR04 kompartemen aktif
          statusEl.textContent = `Full Sistem (${rIdx + 1}/3 ${r.label}): Ultrasonik HC-SR04 memperbarui kapasitas ${r.label} (${s.levels[r.idx]}%).`;
          if (!(await focusStep(r.ultraHs, "Ultrasonik HC-SR04", `Mengukur jarak permukaan sampah di kompartemen ${r.label}. Kapasitas kini ${s.levels[r.idx]}%.`, r.ultraCam))) return;
          if (!(await anim(760, () => {}, token))) return;
        }

        // Sinkronisasi Akhir: GPS NEO-6M
        statusEl.textContent = "Full Sistem: GPS NEO-6M menyinkronkan lokasi dan kapasitas terbaru ke peta.";
        if (!(await focusStep("gps", "GPS NEO-6M", `Menyinkronkan koordinat tong beserta kapasitas Organik ${s.levels[0]}%, Anorganik ${s.levels[1]}%, dan B3 ${s.levels[2]}% ke peta.`, { yaw: -0.75, elev: 0.72, zoom: 1.56 }))) return;
        if (!(await anim(900, () => {}, token))) return;

        // Kembali ke sudut 3D normal
        s.selectedHotspot = null;
        guidedCard = null;
        updateHotspotCard();
        await camAnim(480, { yaw: -0.52, elev: 0.56, zoom: 1 }, token);
        s.busy = false;
        runBtn.disabled = false;
        sampleSel.disabled = false;
        statusEl.textContent = `Siklus Full Sistem selesai. Organik ${s.levels[0]}%, Anorganik ${s.levels[1]}%, B3 ${s.levels[2]}%.`;
        draw();
        return;
      }

      const setSingleCallout = (hsId, title, desc) => {
        s.selectedHotspot = hsId;
        guidedCard = { title, desc };
        updateHotspotCard();
      };

      statusEl.textContent = "1. Sensor tangan mendeteksi pengguna, tutup atas bergeser membuka.";
      setSingleCallout("hand", "Sensor Tangan IR", "Mendeteksi tangan pengguna dan menggeser tutup atas otomatis.");
      if (!(await anim(550, (t) => (s.gate = t), token))) return;
      s.sample = true;
      statusEl.textContent = "2. Sampah masuk ke baki pemeriksaan, tutup atas menutup kembali.";
      draw();
      if (!(await anim(500, (t) => (s.gate = 1 - t), token))) return;

      // Physical sensor touch step!
      statusEl.textContent = "3. Sensor kelembapan & induktif maju menyentuh sampel sampah di baki.";
      setSingleCallout(
        s.target === 1 ? "inorganic" : "organic",
        "Sensor Kelembapan & Induktif",
        "Kedua sensor maju menyentuh fisik sampel sampah di baki pemeriksaan."
      );
      if (!(await anim(580, (t) => (s.probe = t), token))) return;

      s.scanning = true;
      const isOrg = s.target === 0;
      const isAnorg = s.target === 1;
      statusEl.textContent = `4. ESP32 membaca sentuhan sensor: Organik = ${isOrg ? "TRUE" : "FALSE"}, Anorganik = ${isAnorg ? "TRUE" : "FALSE"} -> ${names[s.target]}.`;
      setSingleCallout(
        "esp32",
        "ESP32 DevKit",
        `Organik = ${isOrg ? "TRUE" : "FALSE"}, Anorganik = ${isAnorg ? "TRUE" : "FALSE"} -> Diarahkan ke ${names[s.target]}.`
      );
      draw();
      if (!(await anim(850, () => {}, token))) return;
      s.scanning = false;

      // Retract sensors before moving tray
      if (!(await anim(480, (t) => (s.probe = 1 - t), token))) return;

      statusEl.textContent = `5. Baki bergerak ke kompartemen ${names[s.target]}, sampah dijatuhkan, ultrasonik memperbarui kapasitas.`;
      setSingleCallout(
        `ultrasonic_${s.target}`,
        "Ultrasonik HC-SR04",
        `Baki menjatuhkan sampah ke ${names[s.target]} dan ultrasonik memperbarui level kapasitas.`
      );
      if (!(await anim(720, (t) => (s.travel = t), token))) return;
      if (!(await anim(480, (t) => (s.open = t), token))) return;
      if (!(await anim(360, (t) => (s.tilt = t), token))) return;
      if (!(await anim(400, (t) => (s.fall = t), token))) return;

      s.sample = false;
      s.levels[s.target] = Math.min(100, s.levels[s.target] + 6);
      setSingleCallout(
        `ultrasonic_${s.target}`,
        "Ultrasonik HC-SR04",
        `Pengukuran selesai. Kapasitas ${names[s.target]} kini ${s.levels[s.target]}%.`
      );
      if (!(await anim(360, (t) => (s.tilt = 1 - t), token))) return;
      if (!(await anim(460, (t) => (s.open = 1 - t), token))) return;
      if (!(await anim(600, (t) => (s.travel = 1 - t), token))) return;

      s.fall = 0;
      s.selectedHotspot = null;
      guidedCard = null;
      updateHotspotCard();
      s.busy = false;
      runBtn.disabled = false;
      sampleSel.disabled = false;
      statusEl.textContent = `Selesai. Kapasitas ${names[s.target]} kini ${s.levels[s.target]}%.`;
      draw();
    });

    resize();
    return {
      focusSensor(id) {
        if (s.busy) return;
        if (s.mode === "solid") {
          s.mode = "glass";
          modeSel.value = "glass";
        }
        s.selectedHotspot = null;
        selectHotspot(id);
      },
      destroy() {
        destroyed = true;
        s.token++;
        s.camToken++;
        ro.disconnect();
        if (spinRaf) cancelAnimationFrame(spinRaf);
      },
    };
  }

  /* ---------------------------------------------------------
     3. True 3D Extruded NT Logo Sculpture (Login Hero)
     --------------------------------------------------------- */
  function mountLoginLogo3D(host) {
    if (!host) return;
    const layers = 16;
    const depth = 20; // total 3D thickness in px
    const src = "/static/logo.png?v=2";
    const slices = [];

    // Back face
    slices.push(
      `<img class="logo3d-face logo3d-back" src="${src}" alt="" style="transform:translateZ(${(-depth / 2).toFixed(1)}px) rotateY(180deg)">`
    );

    // Volumetric crystal-glass extrusion slices
    for (let i = 1; i < layers; i++) {
      const z = -depth / 2 + (depth * i) / layers;
      slices.push(
        `<img class="logo3d-slice" src="${src}" alt="" aria-hidden="true" style="transform:translateZ(${z.toFixed(2)}px)">`
      );
    }

    // Front face + silhouette-masked crystal specular sweep
    slices.push(
      `<div class="logo3d-front-wrap" style="transform:translateZ(${(depth / 2).toFixed(1)}px)">
         <img class="logo3d-face logo3d-front" src="${src}" alt="Logo NEXTRASH">
         <div class="login-logo-shine" aria-hidden="true"></div>
       </div>`
    );

    host.innerHTML = `<div class="logo3d-bob"><div class="logo3d-rig">${slices.join("")}</div></div>`;
  }

  /* ---------------------------------------------------------
     4. Pure 3D Spinning NT Logo (Top-Left HUD, No Extra Effects)
     --------------------------------------------------------- */
  function mountHudLogo3D(host) {
    if (!host) return;
    const layers = 8;
    const depth = 5;
    const src = "/static/logo.png?v=2";
    const slices = [];

    slices.push(
      `<img class="hud-logo-face" src="${src}" alt="" style="transform:translateZ(${(-depth / 2).toFixed(2)}px) rotateY(180deg)">`
    );
    for (let i = 1; i < layers; i++) {
      const z = -depth / 2 + (depth * i) / layers;
      slices.push(
        `<img class="hud-logo-slice" src="${src}" alt="" aria-hidden="true" style="transform:translateZ(${z.toFixed(2)}px)">`
      );
    }
    slices.push(
      `<img class="hud-logo-face" src="${src}" alt="Logo NEXTRASH" style="transform:translateZ(${(depth / 2).toFixed(2)}px)">`
    );

    host.innerHTML = `<div class="hud-logo-rig">${slices.join("")}</div>`;
  }

  window.initNextrashMotion = initNextrashMotion;
  window.animateNextrashDrawer = animateNextrashDrawer;
  window.mountNextrash3D = mountNextrash3D;
  window.mountLoginLogo3D = mountLoginLogo3D;
  window.mountHudLogo3D = mountHudLogo3D;
})();
