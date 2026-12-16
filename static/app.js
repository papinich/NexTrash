const $ = (id) => document.getElementById(id);

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));

// Fallback polygon if static/gading-serpong.json is unavailable; replaced on load with official OSM relation 6543247
let GADING_SERPONG_ZONE = [
  [-6.2512, 106.6058],
  [-6.2508, 106.6152],
  [-6.2535, 106.6214],
  [-6.2624, 106.6218],
  [-6.2656, 106.6168],
  [-6.2652, 106.6095],
  [-6.2615, 106.6054],
];

let zoneHaloLayer = null;

const DEPOT = [-6.26071, 106.61855];

// Real facts sourced directly from Kelompok 10 PPT (Slides 2-4)
const PPT_FACTS = [
  {
    source: "SIPSN KLHK 2025",
    text: "Pengurangan sampah di sumber baru mencapai 2,14% secara nasional, sementara 67,1% sampah belum terkelola di fasilitas resmi.",
  },
  {
    source: "KLH / BPLH 2026",
    text: "Dari sekitar 142 ribu ton sampah per hari secara nasional, baru sekitar 37 ribu ton (26%) yang terkelola.",
  },
  {
    source: "SIPSN KLHK 2024",
    text: "Sampah rumah tangga menyumbang 50,8% timbulan nasional, dengan sisa makanan sekitar 40% dan plastik hampir 20% yang sering tercampur sejak sumber.",
  },
];

const savedViewState = (() => {
  try {
    return JSON.parse(sessionStorage.getItem("nx_view_state") || "{}");
  } catch {
    return {};
  }
})();

function persistViewState() {
  try {
    const payload = {
      activeTab: state.activeTab,
      selectedBinId: state.selectedBinId,
      drawerCollapsed: state.drawerCollapsed,
      sheetSnap: state.sheetSnap,
      search: state.search,
      wasteFilter: state.wasteFilter,
      statusFilter: state.statusFilter,
      openModal: state.openModal,
      drawerScroll: $("drawer-body") ? $("drawer-body").scrollTop : 0,
      mapCenter: map ? [map.getCenter().lat, map.getCenter().lng] : savedViewState.mapCenter || null,
      mapZoom: map ? map.getZoom() : savedViewState.mapZoom || null,
    };
    sessionStorage.setItem("nx_view_state", JSON.stringify(payload));
  } catch {}
}

const state = {
  bins: [],
  reports: [],
  history: { emptying: [], readings: [] },
  catalog: [],
  loading: true,
  error: "",
  offline: false,
  confirmDeleteId: null,
  confirmEmptyModalId: null,
  confirmReset: false,
  session: JSON.parse(sessionStorage.getItem("nx_session") || "null"),
  fav: JSON.parse(localStorage.getItem("nx_fav") || "[]"),
  basemap: localStorage.getItem("nx_basemap") || "map",
  drawerCollapsed: Boolean(savedViewState.drawerCollapsed),
  sheetSnap: savedViewState.sheetSnap || "peek",
  activeTab: savedViewState.activeTab || "tong",
  selectedBinId: savedViewState.selectedBinId || null,
  openModal: savedViewState.openModal || "",
  infoBinId: "NX-001",
  origin: [...DEPOT],
  originLabel: "Universitas Pradita",
  pickingOrigin: false,
  pickingAdminBin: false,
  activeRouteBinId: null,
  adminDraft: {
    id: "",
    area: "",
    locMode: "gps_key",
    gpsKey: "",
    lat: "",
    lon: "",
  },
  wasteFilter: savedViewState.wasteFilter || "all",
  statusFilter: savedViewState.statusFilter || "all",
  search: savedViewState.search || "",
  reportBinId: "",
  reportBinQuery: "",
  factIndex: 0,
  opStart: [...DEPOT],
  opWarning: false,
  opPlan: null,
  opRoad: null,
  opDone: 0,
  opDriving: false,
  opArrived: false,
  opProgress: 0,
  opAreaQueue: [],
};

let map = null;
let tileLayer = null;
let zoneMaskLayer = null;
let zoneOutlineLayer = null;
let binMarkersLayer = null;
let originMarker = null;
let routeLayer = null;
let dispatchLayer = null;
let truckMarker = null;
let driveAnimFrame = null;
let driveCoords = [];
let bin3dInstance = null;
let bin3dModalInstance = null;
function toast() {
  // Toast notifications disabled for cleaner UI
}

let actionReloadCount = 0;
let actionReloadHideTimer = null;

async function withActionReload(fn) {
  const el = $("nx-action-loader");
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const startedAt = performance.now();
  actionReloadCount += 1;
  if (actionReloadHideTimer) {
    clearTimeout(actionReloadHideTimer);
    actionReloadHideTimer = null;
  }
  if (el) {
    el.hidden = false;
    el.setAttribute("aria-hidden", "false");
    void el.offsetWidth;
    el.classList.add("is-active");
  }
  try {
    return await fn();
  } finally {
    const minMs = reduced ? 0 : 340;
    const wait = Math.max(0, minMs - (performance.now() - startedAt));
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    actionReloadCount = Math.max(0, actionReloadCount - 1);
    if (actionReloadCount === 0 && el) {
      el.classList.remove("is-active");
      el.setAttribute("aria-hidden", "true");
      actionReloadHideTimer = setTimeout(() => {
        if (actionReloadCount === 0 && el) el.hidden = true;
      }, reduced ? 20 : 260);
    }
  }
}

async function api(path, method = "GET", body = null) {
  const headers = { "Content-Type": "application/json" };
  if (state.session && state.session.token) {
    headers.Authorization = "Bearer " + state.session.token;
  }
  const res = await fetch("/api/v1" + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    if (res.status === 401 && state.session && !path.startsWith("/login")) {
      const prevRole = state.session.role === "warga" ? "warga" : "staff";
      state.session = null;
      sessionStorage.removeItem("nx_session");
      updateAuthButton();
      closeWideModal();
      renderDrawer();
      openLoginOverlay(prevRole);
    }
    throw new Error(typeof data.detail === "string" ? data.detail : "Permintaan gagal diproses.");
  }
  return data;
}

function haversine(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLon = (b[1] - a[1]) * rad;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, x))));
}

function fmtDist(m) {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

function fmtTime(ts) {
  if (!ts) return "Belum ada data";
  return new Date(ts * 1000).toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function compState(val) {
  if (val >= 90) return "Penuh";
  if (val >= 70) return "Hampir penuh";
  return "Tersedia";
}

function legendChartColor(val) {
  if (val >= 90) return "#ef4444";
  if (val >= 70) return "#f59e0b";
  if (val >= 50) return "#3b82f6";
  if (val >= 25) return "#14b8a6";
  return "#10b981";
}

function capacityColor(val) {
  const isSat = state.basemap === "sat";
  if (val >= 90) return isSat ? "#f87171" : "#dc2626";
  if (val >= 70) return isSat ? "#fbbf24" : "#d97706";
  if (val >= 50) return isSat ? "#60a5fa" : "#2563eb";
  if (val >= 25) return isSat ? "#2dd4bf" : "#0d9488";
  return isSat ? "#4ade80" : "#0f766e";
}

function renderTriGrid(b) {
  const items = [
    ["organic", "Organik", b.organic],
    ["inorganic", "Anorganik", b.inorganic],
    ["b3", "B3", b.b3],
  ];
  return `
    <div class="tri-card-grid" aria-label="Status tiga kompartemen">
      ${items
        .map(([, label, val]) => {
          const isFull = val >= 90;
          const col = capacityColor(val);
          return `
            <div class="tri-cell ${isFull ? "is-full" : ""}">
              <span class="tri-cell-name">${label}</span>
              <span class="tri-cell-val" style="color:${col}">${val}%</span>
              <div class="tri-track" role="progressbar" aria-label="${label}" aria-valuenow="${val}" aria-valuemin="0" aria-valuemax="100">
                <div class="tri-track-fill" style="width:${val}%;background:${col}"></div>
              </div>
              <span class="tri-cell-state">${compState(val)}</span>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

/* =========================================================
   MAP INITIALIZATION, BASEMAPS & SUMMARECON ZONE HIGHLIGHT
   ========================================================= */
function tileUrlAndAttr() {
  if (state.basemap === "sat") {
    return {
      url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      attr: "Tiles &copy; Esri",
    };
  }
  return {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attr: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  };
}

let tilesReadyResolve = null;
const tilesReadyPromise = new Promise((resolve) => {
  tilesReadyResolve = resolve;
});

function updateBasemapLayer(animate = false) {
  if (!map || !window.L) return;
  const canvasEl = $("map-canvas");
  const applySwap = () => {
    document.documentElement.dataset.basemap = state.basemap;
    if (tileLayer) map.removeLayer(tileLayer);
    const cfg = tileUrlAndAttr();
    tileLayer = L.tileLayer(cfg.url, { attribution: cfg.attr, maxZoom: 19 }).addTo(map);
    tileLayer.once("load", () => {
      if (tilesReadyResolve) {
        tilesReadyResolve();
        tilesReadyResolve = null;
      }
    });
    tileLayer.bringToBack();
    drawZoneHighlight();
  };

  if (animate && canvasEl && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    canvasEl.classList.add("is-switching");
    setTimeout(() => {
      applySwap();
      requestAnimationFrame(() => {
        setTimeout(() => canvasEl.classList.remove("is-switching"), 80);
      });
    }, 170);
  } else {
    applySwap();
  }
}

function drawZoneHighlight() {
  if (!map || !window.L) return;
  if (zoneMaskLayer) map.removeLayer(zoneMaskLayer);
  if (zoneHaloLayer) map.removeLayer(zoneHaloLayer);
  if (zoneOutlineLayer) map.removeLayer(zoneOutlineLayer);

  const worldRing = [
    [-85, -180],
    [-85, 180],
    [85, 180],
    [85, -180],
  ];
  const isSat = state.basemap === "sat";

  // Inverted mask gently dims everything outside the official Gading Serpong boundary
  zoneMaskLayer = L.polygon([worldRing, GADING_SERPONG_ZONE], {
    stroke: false,
    fillColor: isSat ? "#121a0a" : "#1e2d12",
    fillOpacity: isSat ? 0.42 : 0.18,
    interactive: false,
  }).addTo(map);

  // Soft outer halo matching the eco-olive palette
  zoneHaloLayer = L.polygon(GADING_SERPONG_ZONE, {
    color: isSat ? "#a8c956" : "#7d8d39",
    weight: 6,
    opacity: 0.26,
    fill: false,
    interactive: false,
  }).addTo(map);

  // Crisp road-accurate boundary outline
  zoneOutlineLayer = L.polygon(GADING_SERPONG_ZONE, {
    color: isSat ? "#b8da66" : "#5b6e2c",
    weight: 2.5,
    dashArray: "7 5",
    fillColor: isSat ? "#7d8d39" : "#7d8d39",
    fillOpacity: isSat ? 0.04 : 0.05,
    interactive: false,
  }).addTo(map);
}

async function loadOfficialBoundary() {
  try {
    const res = await fetch("/static/gading-serpong.json");
    if (!res.ok) return;
    const geo = await res.json();
    if (geo && geo.type === "Polygon" && Array.isArray(geo.coordinates) && geo.coordinates[0]) {
      // Convert GeoJSON [lon, lat] to Leaflet [lat, lon]
      GADING_SERPONG_ZONE = geo.coordinates[0].map(([lon, lat]) => [lat, lon]);
      drawZoneHighlight();
      if (!savedViewState.mapCenter) {
        focusZone();
      }
    }
  } catch {}
}

function focusZone(animateTransition = false) {
  if (!map || !window.L) return;
  const bounds = L.latLngBounds(GADING_SERPONG_ZONE);
  const isMob = window.innerWidth <= 820;
  let opts;
  if (isMob) {
    // Symmetrically center Gading Serpong between the top HUD and the mobile bottom sheet
    const drawer = $("floating-drawer");
    const sheetH = drawer ? Math.round(drawer.getBoundingClientRect().height) : Math.round(window.innerHeight * 0.24);
    const bottomPad = Math.min(Math.round(window.innerHeight * 0.56), sheetH + 92);
    opts = {
      paddingTopLeft: [28, 74],
      paddingBottomRight: [28, bottomPad],
      maxZoom: 15,
    };
  } else {
    opts = {
      paddingTopLeft: !state.drawerCollapsed ? [420, 76] : [60, 76],
      paddingBottomRight: [60, 64],
      maxZoom: 16,
    };
  }
  if (animateTransition && typeof map.flyToBounds === "function") {
    map.flyToBounds(bounds, { ...opts, duration: 0.95, easeLinearity: 0.22 });
  } else {
    map.fitBounds(bounds, opts);
  }
}

function initMap() {
  if (!window.L) {
    $("map-canvas").innerHTML =
      '<div class="state-box" style="margin:90px auto;max-width:420px"><h3>Peta tidak dapat dimuat</h3><p class="muted-sm">Periksa koneksi internet untuk memuat peta. Panel data tong tetap dapat digunakan.</p></div>';
    return;
  }

  const initCenter = Array.isArray(savedViewState.mapCenter) ? savedViewState.mapCenter : [-6.2585, 106.6145];
  const initZoom = typeof savedViewState.mapZoom === "number" ? savedViewState.mapZoom : 15;
  map = L.map("map-canvas", {
    zoomControl: false,
    center: initCenter,
    zoom: initZoom,
  });

  map.on("moveend zoomend", persistViewState);

  map.createPane("dispatchPane");
  map.getPane("dispatchPane").style.zIndex = 650;

  updateBasemapLayer();

  binMarkersLayer = L.layerGroup().addTo(map);
  dispatchLayer = L.layerGroup().addTo(map);
  originMarker = L.circleMarker(state.origin, {
    radius: 7,
    color: "#ffffff",
    weight: 3,
    fillColor: "#5B6E2C",
    fillOpacity: 1,
  })
    .addTo(map)
    .bindTooltip(state.originLabel);

  map.on("click", (e) => {
    if (state.pickingAdminBin) {
      state.pickingAdminBin = false;
      if ($("map-canvas")) $("map-canvas").classList.remove("is-picking-origin");
      state.adminDraft.lat = e.latlng.lat.toFixed(5);
      state.adminDraft.lon = e.latlng.lng.toFixed(5);
      state.adminDraft.locMode = "map_pick";
      const pill = $("route-pill");
      if (pill && !state.opPlan && !state.activeRouteBinId) {
        pill.hidden = true;
        pill.innerHTML = "";
      } else if (state.opPlan) {
        updateRoutePill();
      }
      openAdminModal();
      return;
    }
    if (state.pickingOrigin) {
      state.pickingOrigin = false;
      $("map-pick-origin").classList.remove("active");
      if ($("map-canvas")) $("map-canvas").classList.remove("is-picking-origin");
      state.origin = [e.latlng.lat, e.latlng.lng];
      state.originLabel = `Titik manual (${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)})`;
      originMarker.setLatLng(state.origin).setTooltipContent(state.originLabel);
      clearRoute();
      renderDrawer();
      toast("Titik awal diperbarui.");
      return;
    }
    if (window.innerWidth <= 820 && state.sheetSnap !== "peek") {
      setMobileSheetSnap("peek", false);
    }
  });

  if (!savedViewState.mapCenter) {
    focusZone();
  }
}

function filteredBins() {
  const q = state.search.trim().toLowerCase();
  return [...state.bins]
    .sort((a, b) => haversine(state.origin, [a.lat, a.lon]) - haversine(state.origin, [b.lat, b.lon]))
    .filter((b) => {
      if (state.wasteFilter === "organic" && b.organic >= 90 && state.statusFilter === "available") return false;
      if (state.wasteFilter === "inorganic" && b.inorganic >= 90 && state.statusFilter === "available") return false;
      if (state.wasteFilter === "b3" && b.b3 >= 90 && state.statusFilter === "available") return false;
      if (state.statusFilter === "available" && state.wasteFilter === "all" && b.organic >= 90 && b.inorganic >= 90 && b.b3 >= 90) return false;
      if (state.statusFilter === "full") {
        if (state.wasteFilter === "organic" && b.organic < 90) return false;
        if (state.wasteFilter === "inorganic" && b.inorganic < 90) return false;
        if (state.wasteFilter === "b3" && b.b3 < 90) return false;
        if (state.wasteFilter === "all" && b.fill < 90) return false;
      }
      if (state.statusFilter === "fav" && !state.fav.includes(b.id)) return false;
      if (q && !`${b.id} ${b.name} ${b.area}`.toLowerCase().includes(q)) return false;
      return true;
    });
}

function renderMapMarkers() {
  if (!binMarkersLayer || !window.L) return;
  binMarkersLayer.clearLayers();
  let list = filteredBins();

  // Focus mode during active Petugas dispatch route or Warga walking route: show only target bin(s)
  if (state.opPlan && (state.opPlan.stops.length || state.opAreaQueue.length)) {
    const focusIds = new Set();
    if (state.opPlan.stops.length) focusIds.add(state.opPlan.stops[0].id);
    state.opAreaQueue.forEach((item) => focusIds.add(item.id));
    list = state.bins.filter((b) => focusIds.has(b.id));
  } else if (state.activeRouteBinId) {
    list = state.bins.filter((b) => b.id === state.activeRouteBinId);
  }

  list.forEach((b) => {
    const hasFull = b.organic >= 90 || b.inorganic >= 90 || b.b3 >= 90;
    const isSel = state.selectedBinId === b.id;
    const cO = capacityColor(b.organic);
    const cA = capacityColor(b.inorganic);
    const cB = capacityColor(b.b3);
    const html = `
      <div class="tri-pin-shell ${hasFull ? "has-full" : ""} ${isSel ? "selected" : ""}">
        <div class="tri-pin ${hasFull ? "has-full" : ""} ${isSel ? "selected" : ""}">
          <div class="tri-bars">
            <div class="tri-col"><div class="tri-fill" style="height:${Math.max(8, b.organic)}%;background:${cO}"></div></div>
            <div class="tri-col"><div class="tri-fill" style="height:${Math.max(8, b.inorganic)}%;background:${cA}"></div></div>
            <div class="tri-col"><div class="tri-fill" style="height:${Math.max(8, b.b3)}%;background:${cB}"></div></div>
          </div>
          <div class="tri-labels"><span>O</span><span>A</span><span>B</span></div>
        </div>
      </div>
    `;
    const m = L.marker([b.lat, b.lon], {
      zIndexOffset: isSel ? 2000 : hasFull ? 400 : 0,
      icon: L.divIcon({
        className: isSel ? "nx-pin-wrapper is-selected-pin" : "nx-pin-wrapper",
        html,
        iconSize: [56, 50],
        iconAnchor: [28, 49],
      }),
    }).addTo(binMarkersLayer);

    m.bindTooltip(
      `<strong>${esc(b.id)} · ${esc(b.area)}</strong><div class="tt-bars"><span style="color:${cO}">O ${b.organic}%</span><span style="color:${cA}">A ${b.inorganic}%</span><span style="color:${cB}">B ${b.b3}%</span></div>`,
      { direction: "top", offset: [0, -48], className: "nx-glass-tooltip" }
    );

    m.on("click", () => {
      if (state.selectedBinId === b.id) {
        state.selectedBinId = null;
        if (window.innerWidth <= 820) {
          setMobileSheetSnap("closed", true);
        }
        renderDrawer();
        renderMapMarkers();
        return;
      }
      state.selectedBinId = b.id;
      state.activeTab = "tong";
      state.drawerCollapsed = false;
      syncDrawerCollapse();
      syncNavTabs();
      if (window.innerWidth <= 820) {
        setMobileSheetSnap("half", true);
      }
      focusBinOnMap(b, 17);
      renderDrawer();
      renderMapMarkers();
    });
  });
}

function focusBinOnMap(b, zoom = 17) {
  if (!b || !map) return;
  const pt = map.project([b.lat, b.lon], zoom);
  if (window.innerWidth <= 820) {
    // Frame the highlighted bin cleanly ABOVE the mobile bottom sheet
    pt.y += Math.round(window.innerHeight * 0.25);
  } else if (!state.drawerCollapsed) {
    // Frame the highlighted bin in the open right map area beside the desktop drawer
    pt.x -= 195;
  }
  map.flyTo(map.unproject(pt, zoom), zoom, { duration: 0.45 });
}

function stopTruckAnimation() {
  if (driveAnimFrame) {
    cancelAnimationFrame(driveAnimFrame);
    driveAnimFrame = null;
  }
  state.opDriving = false;
}

function createTruckIcon() {
  return L.divIcon({
    className: "",
    html: `<div class="truck-marker" title="Armada petugas"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="1" y="5" width="14" height="11" rx="2"/><path d="M15 9h4l3 3v4h-7V9z"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="18" r="2"/></svg></div>`,
    iconSize: [38, 38],
    iconAnchor: [19, 19],
  });
}

function renderDispatchOverlay() {
  if (!dispatchLayer || !window.L) return;
  dispatchLayer.clearLayers();
  truckMarker = null;
  driveCoords = [];

  if (!state.opPlan || !state.opPlan.stops.length) {
    const pill = $("route-pill");
    if (pill && !routeLayer) {
      pill.hidden = true;
      pill.innerHTML = "";
    }
    renderMapMarkers();
    return;
  }

  // Only draw the CURRENT active single leg (origin -> Stop #1) on the map
  const activeStop = state.opPlan.stops[0];
  const legGeom = state.opRoad
    ? state.opRoad.geometry
    : {
        type: "LineString",
        coordinates: [
          [state.opPlan.origin[1], state.opPlan.origin[0]],
          [activeStop.lon, activeStop.lat],
        ],
      };

  // Google Maps style dual-layer driving road polyline (dark outer casing + bright azure inner stroke)
  const casing = L.geoJSON(legGeom, {
    style: {
      color: "#5B6E2C",
      weight: 9,
      opacity: 0.88,
      lineCap: "round",
      lineJoin: "round",
    },
  }).addTo(dispatchLayer);

  L.geoJSON(legGeom, {
    style: {
      color: "#FF5A22",
      weight: 5,
      opacity: 1,
      lineCap: "round",
      lineJoin: "round",
    },
  }).addTo(dispatchLayer);

  // Build coordinate path [lat, lon] for smooth truck animation along the real road
  if (legGeom.type === "LineString" && Array.isArray(legGeom.coordinates)) {
    driveCoords = legGeom.coordinates.map(([lon, lat]) => [lat, lon]);
  }
  const startPos = driveCoords.length ? driveCoords[0] : state.opPlan.origin;
  truckMarker = L.marker(startPos, {
    pane: "dispatchPane",
    zIndexOffset: 2600,
    icon: createTruckIcon(),
  }).addTo(dispatchLayer);

  if (activeStop) {
    state.selectedBinId = activeStop.id;
    renderMapMarkers();
  }

  const pill = $("route-pill");
  if (pill) {
    updateRoutePill();
  }

  const routeBounds = casing.getBounds().extend(state.opPlan.origin);
  if (activeStop) routeBounds.extend([activeStop.lat, activeStop.lon]);
  const isMob = window.innerWidth <= 820;
  const sheetH = isMob ? getMobileSheetHeights()[state.sheetSnap] + 94 : 96;
  const fitOpts = {
    paddingTopLeft: isMob ? [26, 138] : !state.drawerCollapsed ? [420, 80] : [60, 80],
    paddingBottomRight: isMob ? [66, Math.min(Math.round(window.innerHeight * 0.45), sheetH)] : [70, 96],
    maxZoom: 17,
  };
  if (typeof map.flyToBounds === "function") {
    map.flyToBounds(routeBounds, { ...fitOpts, duration: 0.9, easeLinearity: 0.25 });
  } else {
    map.fitBounds(routeBounds, fitOpts);
  }
}

function updateRoutePill() {
  const pill = $("route-pill");
  if (!pill || !state.opPlan || (!state.opPlan.stops.length && !state.opAreaQueue.length)) return;
  const activeStop = state.opPlan.stops[0];
  pill.hidden = false;

  if (state.opArrived && state.opAreaQueue.length) {
    const cur = state.opAreaQueue[0];
    const extra = ` · sisa ${state.opAreaQueue.length} tong di ${cur.area}`;
    pill.innerHTML = `
      <div style="min-width:0">
        <strong>Kosongkan ${esc(cur.id)} (${esc(cur.area)})</strong>
        <div class="muted-sm" id="drive-status-text">Pengosongan satu wilayah${esc(extra)}</div>
      </div>
      <button type="button" class="btn-solid sm" id="pill-drive-btn">Kosongkan ${esc(cur.id)}</button>
    `;
    const pbtn = $("pill-drive-btn");
    if (pbtn) pbtn.addEventListener("click", emptyNextInAreaQueue);
    return;
  }

  const legDist = state.opRoad ? state.opRoad.distance : activeStop.leg_distance;
  const legMin = state.opRoad ? Math.max(1, Math.ceil(state.opRoad.duration / 60)) : Math.max(1, Math.ceil(legDist / 400));
  pill.innerHTML = `
    <div>
      <strong>Rute aktif: ${esc(activeStop.area)} (${esc(activeStop.id)})</strong>
      <div class="muted-sm" id="drive-status-text">${fmtDist(legDist)} · sekitar ${legMin} menit berkendara (${state.opPlan.stops.length} total antrean)</div>
    </div>
    <button type="button" class="btn-solid sm" id="pill-drive-btn">${state.opDriving ? "Jeda" : "Mulai"}</button>
  `;
  const pbtn = $("pill-drive-btn");
  if (pbtn) pbtn.addEventListener("click", toggleTruckJourney);
}

let emptyingBusy = false;

async function emptyNextInAreaQueue() {
  if (emptyingBusy || !state.opAreaQueue.length) return;
  emptyingBusy = true;
  const pbtn = $("pill-drive-btn");
  const dbtn = $("op-drive-btn");
  if (pbtn) pbtn.disabled = true;
  if (dbtn) dbtn.disabled = true;

  const cur = state.opAreaQueue[0];
  try {
    await withActionReload(async () => {
      // 1) Optimistically update local bin state immediately for zero-lag UI response
      const localBin = state.bins.find((b) => b.id === cur.id);
      if (localBin) {
        localBin.organic = 0;
        localBin.inorganic = 0;
        localBin.b3 = 0;
        localBin.fill = 0;
        localBin.full_minutes = 0;
        localBin.status = "normal";
      }
      lastBinsSignature = computeBinsSignature(state.bins);
      state.opDone += 1;
      state.opAreaQueue.shift();
      // Keep state.opStart anchored at the primary arrival stop (e.g. NX-007) instead of shifting to sibling bins (e.g. NX-006)

      if (state.opPlan && Array.isArray(state.opPlan.stops)) {
        state.opPlan.stops = state.opPlan.stops.filter((s) => s.id !== cur.id);
      }

      renderMapMarkers();

      // 2) Persist single fast POST to server (no redundant sequential /bins + /reports + /history waits!)
      await api(`/bins/${encodeURIComponent(cur.id)}/empty`, "POST", { compartment: "all" });

      if (state.opAreaQueue.length) {
        const freshById = new Map(state.bins.map((b) => [b.id, b]));
        state.opAreaQueue = state.opAreaQueue.map((item) => freshById.get(item.id) || item);
        updateRoutePill();
        renderDrawer();
      } else {
        state.opArrived = false;
        state.opProgress = 0;
        await runDispatch();
      }
    });
  } catch {
    await loadAllData();
    renderMapMarkers();
    renderDrawer();
  } finally {
    emptyingBusy = false;
  }
}

function toggleTruckJourney() {
  if (state.opArrived && state.opAreaQueue.length) {
    emptyNextInAreaQueue();
    return;
  }
  if (!state.opPlan || !state.opPlan.stops.length || !driveCoords.length || !truckMarker) return;
  if (state.opDriving) {
    stopTruckAnimation();
    renderDrawer();
    const pbtn = $("pill-drive-btn");
    if (pbtn) pbtn.textContent = "Lanjut";
    return;
  }

  state.opDriving = true;
  if (window.innerWidth <= 820) {
    setMobileSheetSnap("closed", false);
  }
  renderDrawer();
  const pbtn = $("pill-drive-btn");
  if (pbtn) pbtn.textContent = "Jeda";

  // Precompute cumulative distances along the real OSRM road polyline
  const segDist = [0];
  let totalLen = 0;
  for (let i = 1; i < driveCoords.length; i++) {
    totalLen += haversine(driveCoords[i - 1], driveCoords[i]);
    segDist.push(totalLen);
  }
  const durationMs = Math.max(2200, Math.min(5400, totalLen * 3.2));
  const startProgress = state.opProgress;
  const startTime = performance.now();
  const activeStop = state.opPlan.stops[0];

  function step(now) {
    if (!state.opDriving || !truckMarker) return;
    const elapsed = now - startTime;
    const p = Math.min(1, startProgress + elapsed / durationMs);
    state.opProgress = p;
    const targetDist = p * totalLen;

    let idx = 0;
    while (idx < segDist.length - 2 && segDist[idx + 1] < targetDist) idx++;
    const segLen = Math.max(0.0001, segDist[idx + 1] - segDist[idx]);
    const frac = Math.max(0, Math.min(1, (targetDist - segDist[idx]) / segLen));
    const lat = driveCoords[idx][0] + (driveCoords[idx + 1][0] - driveCoords[idx][0]) * frac;
    const lon = driveCoords[idx][1] + (driveCoords[idx + 1][1] - driveCoords[idx][1]) * frac;
    truckMarker.setLatLng([lat, lon]);

    const rem = Math.max(0, totalLen - targetDist);
    const st = $("drive-status-text");
    if (st && p < 1) {
      st.textContent = `Menuju ${activeStop.id} (${activeStop.area}) · sisa ${fmtDist(rem)}`;
    }

    if (p < 1) {
      driveAnimFrame = requestAnimationFrame(step);
    } else {
      state.opDriving = false;
      state.opArrived = true;
      driveAnimFrame = null;
      // Anchor next route start strictly at the primary stop where the truck parked (e.g. NX-007)
      state.opStart = [activeStop.lat, activeStop.lon];
      // Collect all non-empty bins in the same area/cluster so officer empties the whole area at once
      const areaBins = state.bins
        .filter((b) => b.area === activeStop.area && (b.organic > 0 || b.inorganic > 0 || b.b3 > 0))
        .sort((a, b) => (a.id === activeStop.id ? -1 : b.id === activeStop.id ? 1 : b.fill - a.fill));
      state.opAreaQueue = areaBins.length ? areaBins : [activeStop];
      updateRoutePill();
      renderDrawer();
    }
  }

  driveAnimFrame = requestAnimationFrame(step);
}

function clearRoute() {
  if (map && routeLayer) {
    map.removeLayer(routeLayer);
    routeLayer = null;
  }
  state.activeRouteBinId = null;
  renderMapMarkers();
  const pill = $("route-pill");
  if (pill) {
    if (state.opPlan && (state.opPlan.stops.length || state.opAreaQueue.length)) {
      updateRoutePill();
    } else {
      pill.hidden = true;
      pill.innerHTML = "";
    }
  }
}

async function navigateToBin(binId) {
  const b = state.bins.find((x) => x.id === binId);
  if (!b) return;
  clearRoute();
  state.selectedBinId = b.id;
  state.activeRouteBinId = b.id;
  renderMapMarkers();
  if (window.innerWidth <= 820) {
    setMobileSheetSnap("peek", true);
  }
  const pill = $("route-pill");
  if (pill) {
    pill.hidden = false;
    pill.innerHTML = `<span>Menghitung rute ke <strong>${esc(b.area)}</strong>...</span>`;
  }
  try {
    const r = await api(`/route?lat=${state.origin[0]}&lon=${state.origin[1]}&id=${encodeURIComponent(binId)}`);
    if (map) {
      // Google Maps style walking path: soft white halo + blue dotted beads
      routeLayer = L.layerGroup([
        L.geoJSON(r.geometry, {
          style: { color: "#ffffff", weight: 9, opacity: 0.85, lineCap: "round", lineJoin: "round" },
        }),
        L.geoJSON(r.geometry, {
          style: { color: "#5B6E2C", weight: 5.5, opacity: 1, dashArray: "1 11", lineCap: "round" },
        }),
      ]).addTo(map);
      const bounds = L.geoJSON(r.geometry).getBounds().extend(state.origin).extend([b.lat, b.lon]);
      const isMob = window.innerWidth <= 820;
      const sheetPeekH = isMob ? getMobileSheetHeights().peek + 94 : 86;
      const fitOpts = {
        paddingTopLeft: isMob ? [26, 138] : !state.drawerCollapsed ? [420, 80] : [60, 80],
        paddingBottomRight: isMob ? [66, sheetPeekH] : [70, 96],
        maxZoom: 17,
      };
      if (typeof map.flyToBounds === "function") {
        map.flyToBounds(bounds, { ...fitOpts, duration: 0.9, easeLinearity: 0.25 });
      } else {
        map.fitBounds(bounds, fitOpts);
      }
    }
    const mins = Math.max(1, Math.round(r.duration / 60));
    if (pill) {
      pill.innerHTML = `
        <div style="min-width:0">
          <strong>${esc(b.area)} (${esc(b.id)})</strong>
          <div class="muted-sm">${fmtDist(r.distance)} · ~${mins} mnt jalan kaki</div>
        </div>
        <button type="button" class="btn-outline sm" id="close-route-btn">Tutup</button>
      `;
      $("close-route-btn").addEventListener("click", clearRoute);
    }
  } catch (err) {
    const d = haversine(state.origin, [b.lat, b.lon]);
    if (map) {
      const bounds = L.latLngBounds([state.origin, [b.lat, b.lon]]);
      const isMob = window.innerWidth <= 820;
      const sheetPeekH = isMob ? getMobileSheetHeights().peek + 94 : 86;
      map.flyToBounds(bounds, {
        paddingTopLeft: isMob ? [26, 138] : !state.drawerCollapsed ? [420, 80] : [60, 80],
        paddingBottomRight: isMob ? [66, sheetPeekH] : [70, 96],
        duration: 0.9,
        maxZoom: 17,
      });
    }
    if (pill) {
      pill.innerHTML = `
        <div style="min-width:0">
          <strong>${esc(b.area)} (${esc(b.id)})</strong>
          <div class="muted-sm">Estimasi ${fmtDist(d)}</div>
        </div>
        <button type="button" class="btn-outline sm" id="close-route-btn">Tutup</button>
      `;
      $("close-route-btn").addEventListener("click", clearRoute);
    }
  }
}

/* =========================================================
   FLOATING DRAWER VIEWS
   ========================================================= */
function renderTongListContent() {
  const list = filteredBins();
  return `
    <div class="row between">
      <span class="muted-sm">${list.length} dari ${state.bins.length} titik</span>
      <span class="muted-sm">Diurutkan terdekat</span>
    </div>

    ${
      list.length
        ? list
            .map((b) => {
              const isFav = state.fav.includes(b.id);
              const hasFull = b.organic >= 90 || b.inorganic >= 90 || b.b3 >= 90;
              return `
                <article class="bin-card ${hasFull ? "has-full-card" : ""}">
                  <div class="row between">
                    <button type="button" class="bin-title-btn" data-open-bin="${esc(b.id)}">${esc(b.area)}</button>
                    <button type="button" class="star-btn" data-fav="${esc(b.id)}" aria-pressed="${isFav}" aria-label="Favorit"><svg viewBox="0 0 24 24" width="16" height="16" fill="${isFav ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button>
                  </div>
                  ${renderTriGrid(b)}
                  <div class="row wrap">
                    <button type="button" class="btn-solid sm full" data-open-bin="${esc(b.id)}">Detail tong</button>
                  </div>
                </article>
              `;
            })
            .join("")
        : `<div class="state-box"><h3>Tidak ada tong yang cocok</h3><p class="muted-sm">Ubah kata kunci atau reset filter untuk melihat seluruh titik yang tersedia.</p><button type="button" class="btn-outline sm" style="margin-top:8px" id="reset-filters-btn">Reset filter</button></div>`
    }
  `;
}

function renderTongDrawer() {
  if (state.selectedBinId) {
    const b = state.bins.find((x) => x.id === state.selectedBinId);
    if (b) return renderBinDetailView(b);
  }

  return `
    <div class="field-group">
      <label for="bin-search">Cari tong atau cluster</label>
      <input id="bin-search" type="search" class="field-input" autocomplete="off" placeholder="Cari lokasi atau kode tong" value="${esc(state.search)}">
    </div>

    <div class="filter-grid-2">
      <div class="field-group">
        <label for="waste-select">Filter kompartemen</label>
        <select id="waste-select" class="field-select glass-select">
          <option value="all" ${state.wasteFilter === "all" ? "selected" : ""}>Semua</option>
          <option value="organic" ${state.wasteFilter === "organic" ? "selected" : ""}>Organik</option>
          <option value="inorganic" ${state.wasteFilter === "inorganic" ? "selected" : ""}>Anorganik</option>
          <option value="b3" ${state.wasteFilter === "b3" ? "selected" : ""}>B3</option>
        </select>
      </div>
      <div class="field-group">
        <label for="status-select">Status</label>
        <select id="status-select" class="field-select glass-select">
          <option value="all" ${state.statusFilter === "all" ? "selected" : ""}>Semua</option>
          <option value="available" ${state.statusFilter === "available" ? "selected" : ""}>Tersedia</option>
          <option value="full" ${state.statusFilter === "full" ? "selected" : ""}>Ada yang penuh</option>
          <option value="fav" ${state.statusFilter === "fav" ? "selected" : ""}>Favorit</option>
        </select>
      </div>
    </div>

    <div id="tong-list-host" style="display:flex;flex-direction:column;gap:12px">
      ${renderTongListContent()}
    </div>
  `;
}

function renderBinDetailView(b) {
  const d = haversine(state.origin, [b.lat, b.lon]);
  const isFav = state.fav.includes(b.id);
  const bat = Math.max(0, Math.min(100, Number(b.battery) || 0));
  const batCol = bat >= 60 ? "#10b981" : bat >= 30 ? "#f59e0b" : "#ef4444";
  return `
    <div class="row between">
      <button type="button" class="btn-outline sm" id="back-to-list">Kembali ke daftar</button>
      <button type="button" class="star-btn" data-fav="${esc(b.id)}" aria-pressed="${isFav}" aria-label="Favorit"><svg viewBox="0 0 24 24" width="16" height="16" fill="${isFav ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></button>
    </div>

    <div class="section-box">
      <h2 style="margin:0 0 10px;font-size:1.12rem">${esc(b.area)}</h2>
      <div class="detail-meta-list">
        <div class="detail-meta-row">
          <span class="detail-meta-label">Kode</span>
          <strong class="mono">${esc(b.id)}</strong>
        </div>
        <div class="detail-meta-row">
          <span class="detail-meta-label">Jarak</span>
          <strong class="mono">${fmtDist(d)}</strong>
        </div>
        <div class="detail-meta-row">
          <span class="detail-meta-label">GPS</span>
          <span class="mono muted-sm">${b.lat.toFixed(5)}, ${b.lon.toFixed(5)} (±${b.gps_accuracy}m)</span>
        </div>
        <div class="detail-power-block">
          <div class="row between">
            <span class="detail-meta-label">Daya</span>
            <strong class="mono">${bat}%</strong>
          </div>
          <div class="detail-power-track" role="progressbar" aria-label="Daya baterai tong" aria-valuenow="${bat}" aria-valuemin="0" aria-valuemax="100">
            <div class="detail-power-fill" style="width:${bat}%;background:${batCol}"></div>
            <span class="detail-power-knob" style="left:${bat}%;border-color:${batCol}" aria-hidden="true"></span>
          </div>
        </div>
      </div>
      <div style="margin-top:12px">${renderTriGrid(b)}</div>
      <div class="row wrap" style="margin-top:12px">
        <button type="button" class="btn-solid sm" data-route="${esc(b.id)}">Tunjukkan</button>
        <button type="button" class="btn-outline sm" data-report="${esc(b.id)}">Laporkan masalah</button>
      </div>
    </div>
  `;
}

function renderReportBinOptions(query) {
  const q = (query || "").trim().toLowerCase();
  const matched = q
    ? state.bins.filter((b) => `${b.id} ${b.area} ${b.name}`.toLowerCase().includes(q))
    : state.bins;
  if (!matched.length) {
    return `<div class="muted-sm" style="padding:10px 12px;text-align:center">Tidak ada tong yang cocok dengan "${esc(query)}".</div>`;
  }
  return matched
    .map((b) => {
      const isSel = b.id === state.reportBinId;
      return `<button type="button" class="bin-pick-option ${isSel ? "selected" : ""}" data-pick-rep-bin="${esc(b.id)}" role="option" aria-selected="${isSel}">
        <span class="bin-pick-name"><strong>${esc(b.area)}</strong></span>
        <span class="mono bin-pick-code">${isSel ? "✓ " : ""}${esc(b.id)}</span>
      </button>`;
    })
    .join("");
}

function renderLaporDrawer() {
  const isLoggedIn = Boolean(state.session);
  const reporterIdentity = state.session
    ? state.session.cluster
      ? `${state.session.name} (${state.session.cluster})`
      : `${state.session.name} (${state.session.role})`
    : "";
  const selectedBin = state.bins.find((b) => b.id === state.reportBinId) || null;

  return `
    ${
      isLoggedIn
        ? `
      <div class="section-box">
        <h2 style="margin:0 0 6px;font-size:1.05rem">Laporkan masalah tong</h2>
        <p class="muted-sm" style="margin-bottom:12px">Pelapor: <strong>${esc(reporterIdentity)}</strong></p>
        <form id="report-form" class="form-stack">
          <div class="field-group bin-search-picker">
            <div class="row between">
              <label for="rep-bin-search">Cari lokasi tong sampah</label>
              <span class="muted-sm mono" id="rep-bin-selected-badge">${selectedBin ? esc(selectedBin.id) : "Belum dipilih"}</span>
            </div>
            <input type="hidden" id="rep-bin-hidden" name="bin_id" value="${esc(state.reportBinId)}">
            <div class="bin-search-box">
              <input id="rep-bin-search" type="search" class="bin-search-input" autocomplete="off" placeholder="Cari lokasi atau kode tong" value="${esc(state.reportBinQuery)}">
              <div class="bin-search-results" id="rep-bin-results" role="listbox" aria-label="Daftar lokasi tong sampah">
                ${renderReportBinOptions(state.reportBinQuery)}
              </div>
            </div>
            <span class="field-error" id="rep-bin-err" aria-live="polite"></span>
          </div>
          <div class="field-group">
            <label for="rep-cat">Jenis masalah</label>
            <select id="rep-cat" name="category" class="field-select glass-select" required>
              <option value="Penuh meluber">Penuh meluber</option>
              <option value="Pintu/sensor macet">Pintu/sensor macet</option>
              <option value="Bau menyengat">Bau menyengat</option>
              <option value="Kerusakan fisik">Kerusakan fisik</option>
            </select>
          </div>
          <div class="field-group">
            <label for="rep-desc">Keterangan kondisi</label>
            <textarea id="rep-desc" name="description" class="field-textarea" minlength="5" maxlength="300" required placeholder="Jelaskan kompartemen atau kerusakan yang ditemui"></textarea>
            <span class="field-error" id="rep-desc-err" aria-live="polite"></span>
          </div>
          <button type="submit" class="btn-solid full">Kirim laporan</button>
        </form>
      </div>
    `
        : `
      <div class="section-box">
        <h2 style="margin:0 0 6px;font-size:1.05rem">Masuk sebagai warga untuk melapor</h2>
        <p class="muted-sm" style="margin-bottom:12px">Agar setiap laporan tercatat sesuai identitas dan cluster hunian Anda, silakan masuk sebagai warga terlebih dahulu.</p>
        <button type="button" class="btn-solid full" id="open-citizen-login-btn">Masuk sebagai Warga</button>
      </div>
    `
    }

    <div class="row between">
      <strong style="font-size:13.5px">Laporan terbaru</strong>
      <span class="muted-sm">${state.reports.length} catatan</span>
    </div>
    ${
      state.reports.length
        ? state.reports
            .map(
              (r) => `
          <article class="bin-card">
            <div class="report-head">
              <strong>${esc(r.bin_id)}, ${esc(r.area || "")}</strong>
              <span class="status-tag ${r.status === "Selesai" ? "ok" : r.status === "Diproses" ? "info" : "full"}">${esc(r.status)}</span>
            </div>
            <div class="muted-sm">${esc(r.category)} · ${esc(r.reporter)} · ${fmtTime(r.ts)}</div>
            <p style="margin:0;font-size:13px">${esc(r.description)}</p>
          </article>
        `
            )
            .join("")
        : `<div class="state-box"><h3>Belum ada laporan</h3><p class="muted-sm">Laporan warga yang dikirim akan muncul di sini.</p></div>`
    }
  `;
}

function renderPengelolaDrawer() {
  if (!state.session || !["admin", "petugas"].includes(state.session.role)) {
    return `
      <div class="section-box">
        <h2 style="margin:0 0 6px;font-size:1.05rem">Akses Pengelola & Petugas</h2>
        <p class="muted-sm" style="margin-bottom:12px">Masuk dengan akun petugas atau admin untuk menyusun rute armada pengangkutan, memantau grafik kapasitas, dan menindaklanjuti laporan warga.</p>
        <button type="button" class="btn-solid full" id="open-login-from-drawer">Masuk sebagai Pengelola</button>
      </div>
    `;
  }

  const stops = state.opPlan ? state.opPlan.stops : [];
  const openReports = state.reports.filter((r) => r.status !== "Selesai");

  const activeEmptyTarget = state.opArrived && state.opAreaQueue.length ? state.opAreaQueue[0] : null;

  return `
    <div class="section-box">
      <div class="row between">
        <strong>${esc(state.session.name)}</strong>
        <button type="button" class="btn-outline sm" id="staff-logout-btn">Keluar</button>
      </div>
      <div class="menu-stack" aria-label="Menu pengelola">
        <button type="button" class="menu-stack-btn desktop-only-menu" id="open-chart-modal"><span>Grafik & Kapasitas</span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>
        <button type="button" class="menu-stack-btn desktop-only-menu" id="open-history-modal"><span>Riwayat Pengisian & Pengosongan</span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>
        ${state.session.role === "admin" ? `<button type="button" class="menu-stack-btn desktop-only-menu" id="open-admin-modal"><span>Kelola Titik Tong</span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>` : ""}
        ${
          state.session.role === "admin"
            ? state.confirmReset
              ? `<div class="row wrap" style="margin-top:4px"><button type="button" class="btn-danger sm" style="flex:1" id="confirm-reset-data">Ya, reset semua data</button><button type="button" class="btn-outline sm" id="cancel-reset-data">Batal</button></div>`
              : `<button type="button" class="menu-stack-btn danger-row" id="btn-reset-data"><span>Reset Data</span><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg></button>`
            : ""
        }
      </div>
      <p class="muted-sm mobile-only-note" style="margin-top:8px">Grafik, Riwayat, dan Kelola Titik tersedia pada tampilan Desktop.</p>
    </div>

    <div class="section-box">
      <h3 style="margin:0 0 8px;font-size:14px">Rute pengangkutan armada</h3>
      <div class="form-stack">
        <div class="field-group">
          <label for="op-depot-select">Titik awal armada</label>
          <select id="op-depot-select" class="field-select glass-select">
            <option value="pradita" selected>Universitas Pradita</option>
          </select>
        </div>
        <label class="row" for="op-warn" style="font-size:12.5px;font-weight:600">
          <input type="checkbox" id="op-warn" ${state.opWarning ? "checked" : ""}>
          Sertakan kompartemen hampir penuh
        </label>
        <div class="menu-stack" style="margin-top:2px">
          <button type="button" class="btn-solid full" id="op-plan-btn">Susun rute pengangkutan</button>
          <button type="button" class="btn-outline full" id="op-drive-btn" ${stops.length || activeEmptyTarget ? "" : "disabled"}>${
            activeEmptyTarget
              ? `Kosongkan ${esc(activeEmptyTarget.id)} (${esc(activeEmptyTarget.area)})`
              : state.opDriving
              ? "Jeda perjalanan armada"
              : "Mulai perjalanan"
          }</button>
          ${stops.length || activeEmptyTarget ? `<button type="button" class="btn-outline sm full" id="op-reset">Hapus rute aktif</button>` : ""}
        </div>
      </div>
      ${
        state.opPlan && (stops.length || activeEmptyTarget)
          ? `<div class="muted-sm" style="margin-top:10px">${
              activeEmptyTarget
                ? `Kosongkan <strong>${esc(activeEmptyTarget.id)} (${esc(activeEmptyTarget.area)})</strong> · sisa ${state.opAreaQueue.length} tong di wilayah ini`
                : `Rute aktif: <strong>${esc(stops[0].id)} (${esc(stops[0].area)})</strong> · ${fmtDist(state.opRoad ? state.opRoad.distance : stops[0].leg_distance)} · Total antrean: ${stops.length} · Selesai: ${state.opDone}`
            }</div>`
          : ""
      }
    </div>

    ${
      stops.length
        ? stops
            .map(
              (s, i) => `
          <article class="bin-card ${i === 0 ? "stop-active-card" : ""}">
            <div class="row between">
              <strong>${i + 1}. ${esc(s.area)}</strong>
              ${i === 0 ? `<span class="status-tag info">Rute aktif</span>` : `<span class="muted-sm mono">${esc(s.id)}</span>`}
            </div>
            <div class="muted-sm">${esc(s.id)} · ${s.full_minutes} mnt penuh · ${fmtDist(i === 0 && state.opRoad ? state.opRoad.distance : s.leg_distance)}</div>
            ${renderTriGrid(s)}
            <div class="row wrap">
              <button type="button" class="btn-solid sm" data-empty="${esc(s.id)}" data-comp="all">${i === 0 ? "Kosongkan & lanjut" : "Kosongkan semua"}</button>
              ${s.organic >= 70 ? `<button type="button" class="btn-outline sm" data-empty="${esc(s.id)}" data-comp="organic">Organik</button>` : ""}
              ${s.inorganic >= 70 ? `<button type="button" class="btn-outline sm" data-empty="${esc(s.id)}" data-comp="inorganic">Anorganik</button>` : ""}
              ${s.b3 >= 70 ? `<button type="button" class="btn-outline sm" data-empty="${esc(s.id)}" data-comp="b3">B3</button>` : ""}
            </div>
          </article>
        `
            )
            .join("")
        : activeEmptyTarget
        ? `<div class="state-box"><h3>Pengosongan wilayah ${esc(activeEmptyTarget.area)}</h3><p class="muted-sm">Lanjutkan klik tombol <strong>Kosongkan ${esc(activeEmptyTarget.id)}</strong> di atas untuk menyelesaikan wilayah ini.</p></div>`
        : state.opPlan
        ? `<div class="state-box"><h3>Semua tong aman</h3><p class="muted-sm">Tidak ada tong yang perlu diangkut saat ini.</p></div>`
        : `<div class="state-box"><h3>Belum ada rute aktif</h3><p class="muted-sm">Tekan Susun rute pengangkutan untuk menampilkan antrean penuh dan rute jalan pertama dari Universitas Pradita.</p></div>`
    }

    <div class="row between" style="margin-top:4px">
      <strong style="font-size:13.5px">Laporan warga aktif</strong>
      <span class="muted-sm">${openReports.length} perlu tindak lanjut</span>
    </div>
    ${
      state.reports.length
        ? state.reports
            .slice(0, 20)
            .map(
              (r) => `
          <article class="bin-card">
            <div class="report-head">
              <strong>${esc(r.bin_id)}, ${esc(r.area || "")}</strong>
              <span class="status-tag ${r.status === "Selesai" ? "ok" : r.status === "Diproses" ? "info" : "full"}">${esc(r.status)}</span>
            </div>
            <div class="muted-sm">${esc(r.category)} · ${esc(r.reporter)}</div>
            <p style="margin:0;font-size:13px">${esc(r.description)}</p>
            <div class="row wrap">
              <button type="button" class="btn-outline sm" data-rep-id="${r.id}" data-rep-bin="${esc(r.bin_id)}" data-rep-cat="${esc(r.category)}" data-rep-status="Diproses" ${r.status === "Diproses" ? "disabled" : ""}>Proses</button>
              <button type="button" class="btn-solid sm" data-rep-id="${r.id}" data-rep-bin="${esc(r.bin_id)}" data-rep-cat="${esc(r.category)}" data-rep-status="Selesai" ${r.status === "Selesai" ? "disabled" : ""}>Selesai</button>
            </div>
          </article>
        `
            )
            .join("")
        : `<div class="state-box"><h3>Tidak ada laporan</h3><p class="muted-sm">Semua laporan warga telah selesai.</p></div>`
    }
  `;
}

function renderInfoDrawer() {
  return `
    <div class="section-box">
      <div class="row between" style="margin-bottom:8px">
        <h2 style="margin:0;font-size:1.05rem">NexTrash</h2>
        <button type="button" class="btn-outline sm desktop-only-menu" id="open-3d-modal">Perbesar</button>
      </div>
      <div id="info-3d-host"></div>
    </div>

    <div class="section-box">
      <h2 style="margin:0 0 4px;font-size:1.05rem">Cara Kerja NEXTRASH</h2>
      <p class="muted-sm">Klik tahap di bawah untuk menyorot sensornya pada model 3D.</p>
      <div class="how-timeline">
        <button type="button" class="how-step-row" data-focus-3d="organic">
          <span class="how-step-num" aria-hidden="true">01</span>
          <div class="how-step-copy">
            <div class="how-step-head">
              <strong>Pilah Otomatis</strong>
              <span class="how-step-chip">IR · ESP32</span>
            </div>
            <span>Tutup IR terbuka, sensor kelembapan & induktif menyentuh sampel, lalu ESP32 mengarahkan ke Organik, Anorganik, atau B3.</span>
          </div>
        </button>

        <button type="button" class="how-step-row" data-focus-3d="ultrasonic_1">
          <span class="how-step-num" aria-hidden="true">02</span>
          <div class="how-step-copy">
            <div class="how-step-head">
              <strong>Pantau Isi & GPS</strong>
              <span class="how-step-chip">HC-SR04 · NEO-6M</span>
            </div>
            <span>Tiga sensor Ultrasonik membaca persentase tiap sekat, sementara modul GPS NEO-6M mengunci koordinat unit.</span>
          </div>
        </button>

        <button type="button" class="how-step-row" data-focus-3d="gps">
          <span class="how-step-num" aria-hidden="true">03</span>
          <div class="how-step-copy">
            <div class="how-step-head">
              <strong>Peta & Rute Pintar</strong>
              <span class="how-step-chip">Real-time</span>
            </div>
            <span>Data tampil langsung di peta agar warga menemukan tong tersedia dan petugas mendapat rute pengangkutan prioritas.</span>
          </div>
        </button>
      </div>
    </div>
  `;
}

let lastDrawerViewKey = "";

function renderDrawer() {
  const body = $("drawer-body");
  if (!body) return;
  const viewKey = `${state.activeTab}:${state.selectedBinId || ""}:${state.loading ? "1" : "0"}`;
  const isSameView = viewKey === lastDrawerViewKey;
  const savedScrollTop = isSameView ? body.scrollTop : 0;
  lastDrawerViewKey = viewKey;

  if (bin3dInstance) {
    bin3dInstance.destroy();
    bin3dInstance = null;
  }

  if (state.loading) {
    body.innerHTML = [1, 2, 3]
      .map(
        () => `
      <div class="skeleton-card" aria-busy="true" aria-label="Memuat data tong">
        <div class="skeleton-line med"></div>
        <div class="skeleton-line short"></div>
        <div class="skeleton-bars"><span></span><span></span><span></span></div>
      </div>`
      )
      .join("");
    return;
  }
  if (state.error) {
    body.innerHTML = `<div class="state-box"><h3>Gagal memuat data</h3><p class="muted-sm">${esc(state.error)}</p><button type="button" class="btn-solid sm" style="margin-top:8px" id="retry-boot">Muat ulang</button></div>`;
    $("retry-boot").addEventListener("click", boot);
    return;
  }

  const offlineHtml = state.offline
    ? `<div class="offline-banner" role="alert">Koneksi ke server terputus. Menampilkan data terakhir tersimpan dan mencoba menyambung ulang.</div>`
    : "";

  if (state.activeTab === "tong") body.innerHTML = offlineHtml + renderTongDrawer();
  else if (state.activeTab === "lapor") body.innerHTML = offlineHtml + renderLaporDrawer();
  else if (state.activeTab === "pengelola") body.innerHTML = offlineHtml + renderPengelolaDrawer();
  else body.innerHTML = offlineHtml + renderInfoDrawer();

  bindDrawerEvents();
  if (isSameView) {
    body.scrollTop = savedScrollTop;
  } else {
    body.scrollTop = 0;
    body.classList.remove("nx-tab-enter");
    void body.offsetWidth;
    body.classList.add("nx-tab-enter");
    if (typeof window.animateNextrashDrawer === "function") {
      window.animateNextrashDrawer();
    }
  }
  persistViewState();
}

function bindDrawerEvents() {
  const body = $("drawer-body");
  if (!body) return;

  const bindTongListEvents = (scope) => {
    if (!scope) return;
    const resetF = scope.querySelector("#reset-filters-btn");
    if (resetF) {
      resetF.addEventListener("click", () => {
        state.wasteFilter = "all";
        state.statusFilter = "all";
        state.search = "";
        renderDrawer();
        renderMapMarkers();
      });
    }
    scope.querySelectorAll("[data-open-bin]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedBinId = btn.dataset.openBin;
        const b = state.bins.find((x) => x.id === state.selectedBinId);
        if (window.innerWidth <= 820 && state.sheetSnap === "peek") {
          setMobileSheetSnap("half", true);
        }
        if (b) focusBinOnMap(b, 17);
        renderDrawer();
        renderMapMarkers();
      });
    });
    scope.querySelectorAll("[data-fav]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.fav;
        state.fav = state.fav.includes(id) ? state.fav.filter((x) => x !== id) : [...state.fav, id];
        localStorage.setItem("nx_fav", JSON.stringify(state.fav));
        const host = $("tong-list-host");
        if (host) {
          host.innerHTML = renderTongListContent();
          bindTongListEvents(host);
        } else {
          renderDrawer();
        }
      });
    });
    scope.querySelectorAll("[data-route]").forEach((btn) => {
      btn.addEventListener("click", () => navigateToBin(btn.dataset.route));
    });
  };

  const updateTongListInPlace = () => {
    const host = $("tong-list-host");
    if (host) {
      host.innerHTML = renderTongListContent();
      bindTongListEvents(host);
    } else {
      renderDrawer();
    }
    renderMapMarkers();
    persistViewState();
  };

  const search = $("bin-search");
  if (search) {
    search.addEventListener("input", () => {
      state.search = search.value;
      updateTongListInPlace();
    });
  }

  const wasteSel = $("waste-select");
  if (wasteSel) {
    wasteSel.addEventListener("change", () => {
      state.wasteFilter = wasteSel.value;
      updateTongListInPlace();
    });
  }

  const statusSel = $("status-select");
  if (statusSel) {
    statusSel.addEventListener("change", () => {
      state.statusFilter = statusSel.value;
      updateTongListInPlace();
    });
  }

  bindTongListEvents($("tong-list-host") || body);

  const backBtn = $("back-to-list");
  if (backBtn) {
    backBtn.addEventListener("click", () => {
      state.selectedBinId = null;
      renderDrawer();
      renderMapMarkers();
    });
  }

  body.querySelectorAll("[data-report]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.reportBinId = btn.dataset.report;
      setTab("lapor");
    });
  });

  const infoBinSel = $("info-bin-select");
  if (infoBinSel) {
    infoBinSel.addEventListener("change", () => {
      state.infoBinId = infoBinSel.value;
      renderDrawer();
    });
  }

  body.querySelectorAll("[data-sim-item]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      try {
        const res = await api(`/bins/${encodeURIComponent(btn.dataset.simBin)}/dispose`, "POST", {
          item_id: btn.dataset.simItem,
        });
        await loadAllData();
        renderDrawer();
        renderMapMarkers();
        toast(`${res.item} dipilah ke ${res.compartment_label} (${res.new_level}%).`);
      } catch (err) {
        toast(err.message);
        btn.disabled = false;
      }
    });
  });

  const repSearch = $("rep-bin-search");
  const repResults = $("rep-bin-results");
  const bindReportBinPicks = () => {
    if (!repResults) return;
    repResults.querySelectorAll("[data-pick-rep-bin]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.reportBinId = btn.dataset.pickRepBin;
        if ($("rep-bin-hidden")) $("rep-bin-hidden").value = state.reportBinId;
        if ($("rep-bin-selected-badge")) $("rep-bin-selected-badge").textContent = state.reportBinId;
        if ($("rep-bin-err")) $("rep-bin-err").textContent = "";
        repResults.innerHTML = renderReportBinOptions(state.reportBinQuery);
        bindReportBinPicks();
      });
    });
  };
  if (repSearch && repResults) {
    repSearch.addEventListener("input", () => {
      state.reportBinQuery = repSearch.value;
      repResults.innerHTML = renderReportBinOptions(state.reportBinQuery);
      bindReportBinPicks();
    });
    bindReportBinPicks();
  }

  const repForm = $("report-form");
  if (repForm) {
    const descEl = $("rep-desc");
    const errEl = $("rep-desc-err");
    const binErrEl = $("rep-bin-err");
    const validateDesc = () => {
      const val = (descEl.value || "").trim();
      if (val.length < 5) {
        descEl.setAttribute("aria-invalid", "true");
        if (errEl) errEl.textContent = "Keterangan minimal 5 karakter agar petugas memahami masalahnya.";
        return false;
      }
      descEl.removeAttribute("aria-invalid");
      if (errEl) errEl.textContent = "";
      return true;
    };
    if (descEl) descEl.addEventListener("blur", validateDesc);
    repForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!state.reportBinId) {
        if (binErrEl) binErrEl.textContent = "Ketik dan pilih salah satu tong sampah dari daftar.";
        if ($("rep-bin-search")) $("rep-bin-search").focus();
        return;
      }
      if (binErrEl) binErrEl.textContent = "";
      if (!validateDesc()) {
        descEl.focus();
        return;
      }
      try {
        const formObj = Object.fromEntries(new FormData(repForm));
        await withActionReload(async () => {
          const res = await api("/reports", "POST", formObj);
          const targetBin = state.bins.find((b) => b.id === formObj.bin_id);
          const ov = getReportOverlay();
          const newRep = {
            id: (res && res.id) || Date.now(),
            bin_id: formObj.bin_id,
            area: targetBin ? targetBin.area : "",
            bin_name: targetBin ? targetBin.name : "",
            category: formObj.category || "Penuh meluber",
            description: (formObj.description || "").trim(),
            reporter: (res && res.reporter) || (state.session ? state.session.name : "Warga"),
            status: "Baru",
            ts: Date.now() / 1000,
          };
          ov.created = [newRep, ...ov.created.filter((x) => reportFingerprint(x) !== reportFingerprint(newRep))];
          saveReportOverlay(ov);
          repForm.reset();
          state.reportBinId = "";
          state.reportBinQuery = "";
          await loadAllData();
          renderDrawer();
        });
        toast("Laporan warga berhasil dikirim.");
      } catch (err) {
        if (errEl) errEl.textContent = err.message;
        toast(err.message);
      }
    });
  }

  const openCitLogin = $("open-citizen-login-btn");
  if (openCitLogin) openCitLogin.addEventListener("click", () => openLoginOverlay("warga"));

  const openLoginBtn = $("open-login-from-drawer");
  if (openLoginBtn) openLoginBtn.addEventListener("click", () => openLoginOverlay("staff"));

  const logoutBtn = $("staff-logout-btn");
  if (logoutBtn) logoutBtn.addEventListener("click", doLogout);

  const opPlanBtn = $("op-plan-btn");
  if (opPlanBtn) {
    opPlanBtn.addEventListener("click", () => {
      state.opStart = [...DEPOT];
      runDispatch();
    });
  }
  const opDriveBtn = $("op-drive-btn");
  if (opDriveBtn) {
    opDriveBtn.addEventListener("click", toggleTruckJourney);
  }
  const opReset = $("op-reset");
  if (opReset) {
    opReset.addEventListener("click", () => {
      stopTruckAnimation();
      state.opStart = [...DEPOT];
      state.opPlan = null;
      state.opRoad = null;
      state.opDone = 0;
      state.opProgress = 0;
      state.opArrived = false;
      state.opAreaQueue = [];
      renderDispatchOverlay();
      renderDrawer();
    });
  }
  const opWarn = $("op-warn");
  if (opWarn) {
    opWarn.addEventListener("change", (e) => {
      state.opWarning = e.target.checked;
      if (state.opPlan) runDispatch();
    });
  }

  body.querySelectorAll("[data-empty]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      const targetId = btn.dataset.empty;
      const comp = btn.dataset.comp || "all";
      const targetBin = state.bins.find((x) => x.id === targetId);
      const wasActiveStop = state.opPlan && state.opPlan.stops.length && state.opPlan.stops[0].id === targetId;
      try {
        await withActionReload(async () => {
          const res = await api(`/bins/${encodeURIComponent(targetId)}/empty`, "POST", {
            compartment: comp,
          });
          if (res && res.bin && targetBin) {
            Object.assign(targetBin, res.bin);
            lastBinsSignature = computeBinsSignature(state.bins);
          }
          state.opDone += 1;
          stopTruckAnimation();
          state.opProgress = 0;
          state.opArrived = false;
          if (wasActiveStop && targetBin) {
            state.opStart = [targetBin.lat, targetBin.lon];
          }
          renderMapMarkers();
          if (state.opPlan) await runDispatch();
          else renderDrawer();
        });
      } catch {
        btn.disabled = false;
      }
    });
  });

  body.querySelectorAll("[data-rep-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      const repId = btn.dataset.repId;
      const nextStatus = btn.dataset.repStatus;
      const repBin = btn.dataset.repBin || "";
      const repCat = btn.dataset.repCat || "";
      const existing = state.reports.find((x) => String(x.id) === String(repId));
      const ov = getReportOverlay();
      ov.statuses[String(repId)] = nextStatus;
      if (existing) {
        const fp = reportFingerprint(existing);
        ov.statuses[fp] = nextStatus;
        ov.created = ov.created.map((x) => (reportFingerprint(x) === fp ? { ...x, status: nextStatus } : x));
      }
      saveReportOverlay(ov);
      try {
        await withActionReload(async () => {
          try {
            await api(`/reports/${encodeURIComponent(repId)}`, "PATCH", {
              status: nextStatus,
              bin_id: repBin || null,
              category: repCat || null,
            });
          } catch (patchErr) {
            if (existing) existing.status = nextStatus;
          }
          await loadAllData();
          renderDrawer();
        });
      } catch {
        state.reports = mergeReportsWithOverlay(state.reports);
        renderDrawer();
      }
    });
  });

  if ($("open-chart-modal")) $("open-chart-modal").addEventListener("click", openChartModal);
  if ($("open-history-modal")) $("open-history-modal").addEventListener("click", openHistoryModal);
  if ($("open-admin-modal")) $("open-admin-modal").addEventListener("click", openAdminModal);
  if ($("info-3d-host") && typeof window.mountNextrash3D === "function") {
    bin3dInstance = window.mountNextrash3D($("info-3d-host"), { large: false });
  }
  body.querySelectorAll("[data-focus-3d]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-focus-3d");
      if (targetId && bin3dInstance && typeof bin3dInstance.focusSensor === "function") {
        bin3dInstance.focusSensor(targetId);
        if ($("drawer-body")) $("drawer-body").scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  });
  if ($("open-3d-modal")) {
    $("open-3d-modal").addEventListener("click", () => {
      openWideModal("NexTrash", `<div id="modal-3d-host"></div>`);
      if (typeof window.mountNextrash3D === "function") {
        bin3dModalInstance = window.mountNextrash3D($("modal-3d-host"), { large: true });
      }
    });
  }
  if ($("btn-reset-data")) {
    $("btn-reset-data").addEventListener("click", () => {
      state.confirmReset = true;
      renderDrawer();
    });
  }
  if ($("cancel-reset-data")) {
    $("cancel-reset-data").addEventListener("click", () => {
      state.confirmReset = false;
      renderDrawer();
    });
  }
  if ($("confirm-reset-data")) {
    $("confirm-reset-data").addEventListener("click", async () => {
      try {
        await withActionReload(async () => {
          await api("/admin/reset", "POST");
          clearReportOverlay();
          state.confirmReset = false;
          state.pickingOrigin = false;
          if ($("map-pick-origin")) $("map-pick-origin").classList.remove("active");
          if ($("map-canvas")) $("map-canvas").classList.remove("is-picking-origin");
          state.origin = [...DEPOT];
          state.originLabel = "Universitas Pradita";
          if (originMarker) originMarker.setLatLng(state.origin).setTooltipContent(state.originLabel);
          stopTruckAnimation();
          state.opPlan = null;
          state.opRoad = null;
          state.opDone = 0;
          state.opProgress = 0;
          state.opArrived = false;
          state.opAreaQueue = [];
          state.opStart = [...DEPOT];
          await loadAllData();
          await loadStaffHistory();
          renderDispatchOverlay();
          renderMapMarkers();
          renderDrawer();
        });
        toast("Seluruh data berhasil dikembalikan ke kondisi awal.");
      } catch (err) {
        toast(err.message);
      }
    });
  }
}

/* =========================================================
   WIDE MODALS (3-Compartment Chart, History, Admin)
   ========================================================= */
function openWideModal(title, html) {
  const modal = $("wide-modal");
  const modalTitle = $("wide-modal-title");
  const modalBody = $("wide-modal-body");
  const isSameOpenModal = !modal.hidden && modalTitle.textContent === title;

  const savedBodyScroll = isSameOpenModal ? modalBody.scrollTop : 0;
  const savedChartLeft = isSameOpenModal ? modalBody.querySelector(".chart-scroll")?.scrollLeft || 0 : 0;
  const savedInnerScrolls = isSameOpenModal
    ? Array.from(modalBody.querySelectorAll(".modal-table-scroll, .table-wrap")).map((el) => ({
        top: el.scrollTop,
        left: el.scrollLeft,
      }))
    : [];

  modalTitle.textContent = title;
  modalBody.innerHTML = html;
  modal.hidden = false;

  if (isSameOpenModal) {
    modalBody.scrollTop = savedBodyScroll;
    const chartEl = modalBody.querySelector(".chart-scroll");
    if (chartEl) chartEl.scrollLeft = savedChartLeft;
    const innerEls = modalBody.querySelectorAll(".modal-table-scroll, .table-wrap");
    savedInnerScrolls.forEach((pos, idx) => {
      if (innerEls[idx]) {
        innerEls[idx].scrollTop = pos.top;
        innerEls[idx].scrollLeft = pos.left;
      }
    });
  } else {
    modalBody.scrollTop = 0;
    $("wide-modal-close").focus({ preventScroll: true });
  }
}

function closeWideModal() {
  if (bin3dModalInstance) {
    bin3dModalInstance.destroy();
    bin3dModalInstance = null;
  }
  state.openModal = "";
  persistViewState();
  $("wide-modal").hidden = true;
  $("wide-modal-body").innerHTML = "";
}

function renderChartSvg() {
  const bins = state.bins;
  const groupW = 46;
  const padL = 52;
  const w = Math.max(760, bins.length * groupW + padL + 20);
  const h = 244;
  const top = 22;
  const bottom = 186;
  const plotH = bottom - top;
  const grid = [0, 25, 50, 75, 100]
    .map((v) => {
      const y = bottom - (v / 100) * plotH;
      return `<line x1="${padL}" x2="${w - 10}" y1="${y}" y2="${y}" stroke="var(--border)" stroke-dasharray="3 3"/><text x="${padL - 8}" y="${y + 4}" text-anchor="end">${v}%</text>`;
    })
    .join("");
  const axisLabels = `<text x="14" y="${(top + bottom) / 2}" text-anchor="middle" transform="rotate(-90 14 ${(top + bottom) / 2})">Kapasitas (%)</text><text x="${(padL + w - 10) / 2}" y="${h - 8}" text-anchor="middle">ID Unit Tong (NX)</text>`;
  const bars = bins
    .map((b, i) => {
      const gx = padL + 10 + i * groupW;
      const bw = 9;
      return `<g>
        ${[
          [b.organic, "var(--organic)", "Organik"],
          [b.inorganic, "var(--inorganic)", "Anorganik"],
          [b.b3, "var(--b3)", "B3"],
        ]
          .map(([v, , lbl], j) => {
            const bh = (v / 100) * plotH;
            return `<rect x="${gx + j * (bw + 2)}" y="${bottom - bh}" width="${bw}" height="${bh}" rx="2" fill="${legendChartColor(v)}"><title>${esc(b.id)} ${lbl}: ${v}%</title></rect>`;
          })
          .join("")}
        <text x="${gx + 15}" y="${bottom + 18}" text-anchor="middle">${esc(b.id.replace("NX-", ""))}</text>
      </g>`;
    })
    .join("");
  return `<svg class="chart-svg" viewBox="0 0 ${w} ${h}" style="min-width:${w}px;width:100%;height:auto" role="img" aria-label="Grafik kapasitas tiga kompartemen per unit tong">${grid}${axisLabels}${bars}</svg>`;
}

function openChartModal() {
  const html = `
    <div class="chart-scroll">${renderChartSvg()}</div>
    <div class="table-wrap modal-table-scroll">
      <table class="table-fixed-actions">
        <colgroup>
          <col>
          <col style="width:260px">
          <col style="width:216px">
        </colgroup>
        <thead><tr><th>Tong & Koordinat GPS</th><th>Kapasitas 3 Kompartemen</th><th>Tindakan</th></tr></thead>
        <tbody>
          ${state.bins
            .map(
              (b) => `<tr>
                <td><strong>${esc(b.area)}</strong><div class="muted-sm mono">${esc(b.id)} · ${b.lat.toFixed(4)}, ${b.lon.toFixed(4)}</div></td>
                <td>
                  <div class="cap-meter-row">
                    <span>Organik</span>
                    <div class="cap-meter-track"><div class="cap-meter-fill" style="width:${b.organic}%;background:${legendChartColor(b.organic)}"></div></div>
                    <span class="mono" style="color:${legendChartColor(b.organic)}">${b.organic}%</span>
                  </div>
                  <div class="cap-meter-row">
                    <span>Anorganik</span>
                    <div class="cap-meter-track"><div class="cap-meter-fill" style="width:${b.inorganic}%;background:${legendChartColor(b.inorganic)}"></div></div>
                    <span class="mono" style="color:${legendChartColor(b.inorganic)}">${b.inorganic}%</span>
                  </div>
                  <div class="cap-meter-row">
                    <span>B3</span>
                    <div class="cap-meter-track"><div class="cap-meter-fill" style="width:${b.b3}%;background:${legendChartColor(b.b3)}"></div></div>
                    <span class="mono" style="color:${legendChartColor(b.b3)}">${b.b3}%</span>
                  </div>
                </td>
                <td class="col-action">
                  ${
                    state.confirmEmptyModalId === b.id
                      ? `<div class="action-confirm-row"><button type="button" class="btn-glass-danger" data-confirm-m-empty="${esc(b.id)}">Ya, kosongkan</button><button type="button" class="btn-outline sm" data-cancel-m-empty>Batal</button></div>`
                      : `<button type="button" class="btn-glass-danger" data-m-empty="${esc(b.id)}">Kosongkan</button>`
                  }
                </td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
  openWideModal("Grafik & Kapasitas", html);
  state.openModal = "chart";
  persistViewState();

  $("wide-modal-body").querySelectorAll("[data-m-empty]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.confirmEmptyModalId = btn.dataset.mEmpty;
      openChartModal();
    });
  });

  $("wide-modal-body").querySelectorAll("[data-cancel-m-empty]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.confirmEmptyModalId = null;
      openChartModal();
    });
  });

  $("wide-modal-body").querySelectorAll("[data-confirm-m-empty]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.confirmMEmpty;
      try {
        await withActionReload(async () => {
          await api(`/bins/${encodeURIComponent(id)}/empty`, "POST", { compartment: "all" });
          state.confirmEmptyModalId = null;
          await loadAllData();
          await loadStaffHistory();
          renderMapMarkers();
          renderDrawer();
          openChartModal();
        });
        toast(`${id} dikosongkan.`);
      } catch (err) {
        toast(err.message);
      }
    });
  });
}

async function openHistoryModal() {
  await loadStaffHistory();
  const fills = state.history.readings || [];
  const empties = state.history.emptying || [];
  const html = `
    <div>
      <h3 style="margin:0 0 8px">Riwayat pengisian & pemilahan otomatis</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Tong</th><th>Organik / Anorganik / B3</th><th>Keterangan</th></tr></thead>
          <tbody>
            ${
              fills.length
                ? fills
                    .slice(0, 20)
                    .map(
                      (f) => `<tr>
                        <td><strong>${esc(f.bin_id)}</strong><div class="muted-sm">${fmtTime(f.ts)}</div></td>
                        <td class="mono">${f.organic}% / ${f.inorganic}% / ${f.b3}%</td>
                        <td>${esc(f.detail || f.source)}</td>
                      </tr>`
                    )
                    .join("")
                : `<tr><td colspan="3">Belum ada riwayat pengisian.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
    <div>
      <h3 style="margin:0 0 8px">Riwayat pengosongan petugas</h3>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Tong</th><th>Kompartemen</th><th>Petugas</th></tr></thead>
          <tbody>
            ${
              empties.length
                ? empties
                    .map(
                      (h) => `<tr>
                        <td><strong>${esc(h.bin_id)}</strong><div class="muted-sm">${fmtTime(h.ts)}</div></td>
                        <td>${esc(h.compartment)}</td>
                        <td>${esc(h.staff)}</td>
                      </tr>`
                    )
                    .join("")
                : `<tr><td colspan="3">Belum ada riwayat pengosongan.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
  openWideModal("Riwayat Pengisian & Pengosongan", html);
  state.openModal = "history";
  persistViewState();
}

function resolveGpsKeyToCoords(rawKey) {
  const s = String(rawKey || "").trim();
  if (!s) return null;
  // 1) Direct "lat, lon" telemetry format from GPS NEO-6M serial output
  const direct = s.match(/(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)/);
  if (direct) {
    const lat = Number(direct[1]);
    const lon = Number(direct[2]);
    if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) return { lat, lon };
  }
  // 2) Device GPS Key (e.g. NEO6M-GS-027) deterministically mapped inside Gading Serpong
  let h1 = 2166136261;
  let h2 = 16777619;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (c * 31 + i), 2246822519) >>> 0;
  }
  const lat = -6.269 + (h1 / 4294967295) * 0.024;
  const lon = 106.607 + (h2 / 4294967295) * 0.025;
  return { lat: Number(lat.toFixed(5)), lon: Number(lon.toFixed(5)) };
}

function openAdminModal() {
  const d = state.adminDraft;
  const mode = d.locMode || "gps_key";
  const resolvedGps = mode === "gps_key" ? resolveGpsKeyToCoords(d.gpsKey) : null;
  const html = `
    <form id="admin-bin-form" class="form-stack">
      <h3 style="margin:0">Tambah atau ubah titik tong</h3>
      <div class="field-group">
        <label for="ab-id">ID tong</label>
        <input id="ab-id" name="id" class="field-input" required placeholder="Contoh: NX-027" value="${esc(d.id)}">
      </div>
      <div class="field-group">
        <label for="ab-area">Kawasan / Lokasi</label>
        <input id="ab-area" name="area" class="field-input" required placeholder="Contoh: Cluster Dalton" value="${esc(d.area)}">
      </div>
      <div class="field-group">
        <label for="ab-loc-mode">Metode penentuan lokasi</label>
        <select id="ab-loc-mode" class="field-select glass-select">
          <option value="gps_key" ${mode === "gps_key" ? "selected" : ""}>Key Modul GPS NEO-6M</option>
          <option value="manual" ${mode === "manual" ? "selected" : ""}>Input Manual (Latitude & Longitude)</option>
          <option value="map_pick" ${mode === "map_pick" ? "selected" : ""}>Pilih Titik di Peta (Klik Peta)</option>
        </select>
      </div>
      ${
        mode === "gps_key"
          ? `
            <div class="field-group">
              <label for="ab-gps-key">Key / ID Modul GPS NEO-6M</label>
              <input id="ab-gps-key" class="field-input" required placeholder="Contoh: NEO6M-GS-027 atau -6.2590, 106.6140" value="${esc(d.gpsKey)}">
              <span class="muted-sm mono" id="ab-gps-preview">${
                resolvedGps
                  ? `Koordinat NEO-6M terdeteksi: ${resolvedGps.lat.toFixed(5)}, ${resolvedGps.lon.toFixed(5)}`
                  : "Masukkan Device Key modul GPS NEO-6M (atau koordinat serial lat, lon)."
              }</span>
            </div>
          `
          : mode === "manual"
          ? `
            <div class="field-group">
              <label for="ab-lat">Latitude (GPS)</label>
              <input id="ab-lat" name="lat" type="number" step="any" class="field-input" required placeholder="-6.2590" value="${esc(d.lat)}">
            </div>
            <div class="field-group">
              <label for="ab-lon">Longitude (GPS)</label>
              <input id="ab-lon" name="lon" type="number" step="any" class="field-input" required placeholder="106.6140" value="${esc(d.lon)}">
            </div>
          `
          : `
            <div class="field-group">
              <label>Titik koordinat dari peta</label>
              <button type="button" class="btn-outline full" id="ab-pick-map-btn">Pilih titik pada peta</button>
              <span class="muted-sm mono">${
                d.lat && d.lon
                  ? `Titik terpilih: ${Number(d.lat).toFixed(5)}, ${Number(d.lon).toFixed(5)}`
                  : "Belum ada titik dipilih. Tekan tombol di atas lalu klik lokasi pada peta."
              }</span>
            </div>
          `
      }
      <span class="field-error" id="ab-err" aria-live="polite"></span>
      <button type="submit" class="btn-glass-action">Simpan titik tong</button>
    </form>
    <div class="table-wrap">
      <table class="table-fixed-actions">
        <colgroup>
          <col>
          <col style="width:190px">
          <col style="width:196px">
        </colgroup>
        <thead><tr><th>Tong</th><th>Koordinat GPS</th><th>Aksi</th></tr></thead>
        <tbody>
          ${state.bins
            .map(
              (b) => `<tr>
                <td><strong>${esc(b.id)} · ${esc(b.area)}</strong></td>
                <td class="mono">${b.lat.toFixed(5)}, ${b.lon.toFixed(5)}</td>
                <td class="col-action">
                  ${
                    state.confirmDeleteId === b.id
                      ? `<div class="action-confirm-row"><button type="button" class="btn-glass-danger" data-confirm-del="${esc(b.id)}">Ya, hapus</button><button type="button" class="btn-outline sm" data-cancel-del>Batal</button></div>`
                      : `<button type="button" class="btn-glass-danger" data-del-bin="${esc(b.id)}">Hapus</button>`
                  }
                </td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
  openWideModal("Kelola Titik Tong", html);
  state.openModal = "admin";
  persistViewState();

  const syncDraft = () => {
    if ($("ab-id")) state.adminDraft.id = $("ab-id").value;
    if ($("ab-area")) state.adminDraft.area = $("ab-area").value;
    if ($("ab-gps-key")) state.adminDraft.gpsKey = $("ab-gps-key").value;
    if ($("ab-lat")) state.adminDraft.lat = $("ab-lat").value;
    if ($("ab-lon")) state.adminDraft.lon = $("ab-lon").value;
  };

  ["ab-id", "ab-area", "ab-lat", "ab-lon"].forEach((fid) => {
    if ($(fid)) $(fid).addEventListener("input", syncDraft);
  });

  if ($("ab-gps-key")) {
    $("ab-gps-key").addEventListener("input", () => {
      syncDraft();
      const parsed = resolveGpsKeyToCoords(state.adminDraft.gpsKey);
      if ($("ab-gps-preview")) {
        $("ab-gps-preview").textContent = parsed
          ? `Koordinat NEO-6M terdeteksi: ${parsed.lat.toFixed(5)}, ${parsed.lon.toFixed(5)}`
          : "Masukkan Device Key modul GPS NEO-6M (atau koordinat serial lat, lon).";
      }
    });
  }

  if ($("ab-loc-mode")) {
    $("ab-loc-mode").addEventListener("change", () => {
      syncDraft();
      state.adminDraft.locMode = $("ab-loc-mode").value;
      openAdminModal();
    });
  }

  if ($("ab-pick-map-btn")) {
    $("ab-pick-map-btn").addEventListener("click", () => {
      syncDraft();
      state.pickingAdminBin = true;
      $("wide-modal").hidden = true;
      if ($("map-canvas")) $("map-canvas").classList.add("is-picking-origin");
      const pill = $("route-pill");
      if (pill) {
        pill.hidden = false;
        pill.innerHTML = `
          <div style="min-width:0">
            <strong>Pilih titik tong di peta</strong>
            <div class="muted-sm">Klik lokasi yang diinginkan pada peta (Esc untuk batal)</div>
          </div>
          <button type="button" class="btn-outline sm" id="cancel-admin-pick-btn">Batal</button>
        `;
        $("cancel-admin-pick-btn").addEventListener("click", () => {
          state.pickingAdminBin = false;
          if ($("map-canvas")) $("map-canvas").classList.remove("is-picking-origin");
          pill.hidden = true;
          pill.innerHTML = "";
          openAdminModal();
        });
      }
    });
  }

  $("admin-bin-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    syncDraft();
    const errEl = $("ab-err");
    if (errEl) errEl.textContent = "";
    let lat = Number(state.adminDraft.lat);
    let lon = Number(state.adminDraft.lon);
    if (state.adminDraft.locMode === "gps_key") {
      const parsed = resolveGpsKeyToCoords(state.adminDraft.gpsKey);
      if (!parsed) {
        if (errEl) errEl.textContent = "Masukkan Key Modul GPS NEO-6M terlebih dahulu.";
        return;
      }
      lat = parsed.lat;
      lon = parsed.lon;
    } else if (!Number.isFinite(lat) || !Number.isFinite(lon) || !state.adminDraft.lat || !state.adminDraft.lon) {
      if (errEl) errEl.textContent = "Koordinat lokasi belum lengkap. Pilih titik di peta atau isi Latitude & Longitude.";
      return;
    }
    try {
      await withActionReload(async () => {
        await api("/admin/bins", "POST", {
          id: state.adminDraft.id.trim(),
          area: state.adminDraft.area.trim(),
          lat,
          lon,
        });
        state.adminDraft = { id: "", area: "", locMode: state.adminDraft.locMode, gpsKey: "", lat: "", lon: "" };
        await loadAllData();
        renderMapMarkers();
        renderDrawer();
        openAdminModal();
      });
      toast("Titik tong disimpan.");
    } catch (err) {
      if (errEl) errEl.textContent = err.message;
      toast(err.message);
    }
  });

  $("wide-modal-body").querySelectorAll("[data-del-bin]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.confirmDeleteId = btn.dataset.delBin;
      openAdminModal();
    });
  });

  $("wide-modal-body").querySelectorAll("[data-cancel-del]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.confirmDeleteId = null;
      openAdminModal();
    });
  });

  $("wide-modal-body").querySelectorAll("[data-confirm-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.dataset.confirmDel;
      try {
        await withActionReload(async () => {
          await api(`/admin/bins/${encodeURIComponent(id)}`, "DELETE");
          state.confirmDeleteId = null;
          await loadAllData();
          renderMapMarkers();
          renderDrawer();
          openAdminModal();
        });
        toast(`Titik ${id} dihapus.`);
      } catch (err) {
        toast(err.message);
      }
    });
  });
}

/* =========================================================
   DISPATCH & AUTH ACTIONS
   ========================================================= */
let dispatchReqToken = 0;

async function runDispatch() {
  const token = ++dispatchReqToken;
  stopTruckAnimation();
  state.opProgress = 0;
  state.opArrived = false;
  const startPt = state.opStart || [...DEPOT];
  state.opRoad = null;
  try {
    state.opPlan = await api("/dispatch/plan", "POST", {
      lat: startPt[0],
      lon: startPt[1],
      include_warning: state.opWarning,
      exclude: [],
    });
    if (token !== dispatchReqToken) return;

    // Render queue & straight-line preview IMMEDIATELY so UI never blocks waiting on external OSRM!
    if (window.innerWidth <= 820 && state.opPlan.stops.length) {
      setMobileSheetSnap("closed", false);
    }
    renderDispatchOverlay();
    renderDrawer();

    // Fetch real OSRM road route asynchronously in the background and smoothly upgrade the polyline
    if (state.opPlan.stops.length) {
      const stopId = state.opPlan.stops[0].id;
      api("/dispatch/road", "POST", {
        lat: startPt[0],
        lon: startPt[1],
        ids: [stopId],
      })
        .then((road) => {
          if (token !== dispatchReqToken || state.opDriving || state.opArrived) return;
          if (!state.opPlan || !state.opPlan.stops.length || state.opPlan.stops[0].id !== stopId) return;
          state.opRoad = road;
          renderDispatchOverlay();
          renderDrawer();
        })
        .catch(() => {});
    }
  } catch {}
}

function updateAuthButton() {
  const btn = $("auth-open-btn");
  if (!btn) return;
  if (state.session) {
    btn.textContent = state.session.name;
    btn.classList.remove("primary");
  } else {
    btn.textContent = "Masuk";
    btn.classList.add("primary");
  }
}

function syncSlidingPill(trackId) {
  const track = $(trackId);
  if (!track) return;
  const slider = track.querySelector(":scope > .seg-slider");
  const activeBtn = track.querySelector(":scope > button.active");
  if (!slider || !activeBtn) return;
  if (activeBtn.offsetWidth === 0) return;
  slider.style.width = `${activeBtn.offsetWidth}px`;
  slider.style.transform = `translateX(${activeBtn.offsetLeft}px)`;
  slider.classList.add("is-ready");
}

function syncAllSlidingPills() {
  requestAnimationFrame(() => {
    syncSlidingPill("basemap-seg-track");
    syncSlidingPill("drawer-nav-track");
    syncSlidingPill("role-tabs-track");
  });
}

function setLoginRoleTab(role) {
  const isWarga = role === "warga";
  $("role-warga").classList.toggle("active", isWarga);
  $("role-warga").setAttribute("aria-selected", String(isWarga));
  $("role-staff").classList.toggle("active", !isWarga);
  $("role-staff").setAttribute("aria-selected", String(!isWarga));
  $("login-warga-panel").hidden = !isWarga;
  $("login-staff-panel").hidden = isWarga;
  syncAllSlidingPills();
}

function openLoginOverlay(defaultRole = "warga") {
  $("login-overlay").hidden = false;
  setLoginRoleTab(defaultRole);
  $("login-close").focus();
}

function closeLoginOverlay() {
  sessionStorage.setItem("nx_entered", "1");
  $("login-overlay").hidden = true;
}

async function performLogin(email, password, errId = "login-err") {
  const errEl = $(errId);
  if (errEl) errEl.textContent = "";
  try {
    state.session = await api("/login", "POST", { email, password });
    sessionStorage.setItem("nx_session", JSON.stringify(state.session));
    sessionStorage.setItem("nx_entered", "1");
    updateAuthButton();
    closeLoginOverlay();
    if (["admin", "petugas"].includes(state.session.role)) {
      await loadStaffHistory();
      setTab("pengelola");
    } else {
      renderDrawer();
    }
    toast(`Selamat datang, ${state.session.name}.`);
  } catch (err) {
    if (errEl) errEl.textContent = err.message;
    toast(err.message);
  }
}

async function doLogout() {
  try {
    await api("/logout", "POST");
  } catch {}
  state.session = null;
  state.opPlan = null;
  state.opRoad = null;
  state.opStart = null;
  sessionStorage.removeItem("nx_session");
  updateAuthButton();
  renderDispatchOverlay();
  renderDrawer();
  toast("Anda telah keluar.");
}

/* =========================================================
   SHELL CONTROLS (Basemap, Tabs, Drawer)
   ========================================================= */
function applyBasemapButtons() {
  $("layer-map").classList.toggle("active", state.basemap === "map");
  $("layer-map").setAttribute("aria-pressed", String(state.basemap === "map"));
  $("layer-sat").classList.toggle("active", state.basemap === "sat");
  $("layer-sat").setAttribute("aria-pressed", String(state.basemap === "sat"));
  syncAllSlidingPills();
}

function syncDrawerCollapse() {
  const drawer = $("floating-drawer");
  const btn = $("drawer-toggle");
  const wasCollapsed = drawer.classList.contains("collapsed");
  drawer.classList.toggle("collapsed", state.drawerCollapsed);
  btn.setAttribute("aria-expanded", String(!state.drawerCollapsed));
  btn.querySelector("svg").style.transform = state.drawerCollapsed ? "rotate(180deg)" : "";
  if (wasCollapsed && !state.drawerCollapsed && typeof window.animateNextrashDrawer === "function") {
    window.animateNextrashDrawer();
  }
  persistViewState();
}

function syncNavTabs() {
  document.querySelectorAll(".dnav-btn, .mnav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === state.activeTab);
  });
  syncAllSlidingPills();
}

function haptic(ms = 10) {
  if (navigator.vibrate) {
    try {
      navigator.vibrate(ms);
    } catch {}
  }
}

function getMobileSheetHeights() {
  const vh = window.innerHeight || 800;
  return {
    closed: 32,
    peek: Math.max(176, Math.round(vh * 0.28)),
    half: Math.max(310, Math.round(vh * 0.54)),
    full: Math.max(380, vh - 138),
  };
}

function setMobileSheetSnap(snap, withHaptic = false) {
  const drawer = $("floating-drawer");
  const handle = $("sheet-handle");
  if (!drawer) return;
  state.sheetSnap = snap;
  if (window.innerWidth > 820) {
    drawer.style.height = "";
    drawer.removeAttribute("data-snap");
    drawer.classList.remove("is-collapsed-sheet");
    return;
  }
  const h = getMobileSheetHeights();
  const px = h[snap] ?? h.peek;
  drawer.dataset.snap = snap;
  drawer.classList.toggle("is-collapsed-sheet", snap === "closed");
  drawer.style.height = `${px}px`;
  if (handle) {
    const order = ["closed", "peek", "half", "full"];
    const labels = { closed: "Tertutup", peek: "Ringkas", half: "Setengah", full: "Penuh" };
    handle.setAttribute("aria-valuemax", "3");
    handle.setAttribute("aria-valuenow", String(Math.max(0, order.indexOf(snap))));
    handle.setAttribute("aria-valuetext", labels[snap] || "Ringkas");
  }
  if (withHaptic) haptic(10);
  persistViewState();
}

function initMobileBottomSheet() {
  const drawer = $("floating-drawer");
  const handle = $("sheet-handle");
  const body = $("drawer-body");
  if (!drawer || !handle) return;

  let dragging = false;
  let startY = 0;
  let startH = 0;
  let lastY = 0;
  let lastT = 0;
  let velocity = 0;
  let moved = false;

  const beginDrag = (clientY) => {
    dragging = true;
    moved = false;
    startY = clientY;
    lastY = clientY;
    lastT = performance.now();
    velocity = 0;
    startH = drawer.getBoundingClientRect().height;
    drawer.classList.add("is-dragging");
  };

  const moveDrag = (clientY) => {
    if (!dragging) return;
    const now = performance.now();
    const dt = Math.max(1, now - lastT);
    velocity = (lastY - clientY) / dt; // positive = dragging UP
    lastY = clientY;
    lastT = now;
    const dy = startY - clientY;
    if (Math.abs(dy) > 5) moved = true;
    const h = getMobileSheetHeights();
    const nextH = Math.max(h.closed, Math.min(h.full + 16, startH + dy));
    drawer.classList.toggle("is-collapsed-sheet", nextH <= h.closed + 14);
    drawer.style.height = `${nextH}px`;
  };

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    drawer.classList.remove("is-dragging");
    const h = getMobileSheetHeights();
    const order = ["closed", "peek", "half", "full"];

    if (!moved) {
      // Accessible tap fallback cycles closed -> peek -> half -> full -> closed
      const next = order[(order.indexOf(state.sheetSnap) + 1) % order.length];
      setMobileSheetSnap(next, true);
      return;
    }

    const curH = drawer.getBoundingClientRect().height;
    let target = state.sheetSnap;
    if (velocity > 0.35) {
      const idx = curH < h.peek ? 1 : curH < h.half ? 2 : 3;
      target = order[idx];
    } else if (velocity < -0.35) {
      const idx = curH > h.half ? 2 : curH > h.peek ? 1 : 0;
      target = order[idx];
    } else {
      const dists = order.map((k) => ({ k, d: Math.abs(curH - h[k]) }));
      dists.sort((a, b) => a.d - b.d);
      target = dists[0].k;
    }
    setMobileSheetSnap(target, true);
  };

  handle.addEventListener("pointerdown", (e) => {
    if (window.innerWidth > 820) return;
    handle.setPointerCapture(e.pointerId);
    beginDrag(e.clientY);
  });
  handle.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    moveDrag(e.clientY);
  });
  handle.addEventListener("pointerup", endDrag);
  handle.addEventListener("pointercancel", endDrag);

  handle.addEventListener("keydown", (e) => {
    if (window.innerWidth > 820) return;
    const order = ["closed", "peek", "half", "full"];
    const idx = Math.max(0, order.indexOf(state.sheetSnap));
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setMobileSheetSnap(order[Math.min(3, idx + 1)], true);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setMobileSheetSnap(order[Math.max(0, idx - 1)], true);
    }
  });

  // Also allow pulling down from top of drawer-body when scrolled to top
  if (body) {
    let bodyStartY = 0;
    let bodyPulling = false;
    body.addEventListener(
      "touchstart",
      (e) => {
        if (window.innerWidth > 820 || e.touches.length !== 1) return;
        if (e.target && e.target.closest && e.target.closest(".bin3d-stage, input, select, textarea")) return;
        if (body.scrollTop <= 0 && state.sheetSnap !== "peek") {
          bodyStartY = e.touches[0].clientY;
          bodyPulling = false;
        } else {
          bodyStartY = 0;
        }
      },
      { passive: true }
    );
    body.addEventListener(
      "touchmove",
      (e) => {
        if (!bodyStartY || window.innerWidth > 820) return;
        const y = e.touches[0].clientY;
        if (!bodyPulling && y - bodyStartY > 14 && body.scrollTop <= 0) {
          bodyPulling = true;
          beginDrag(y);
        }
        if (bodyPulling) {
          e.preventDefault();
          moveDrag(y);
        }
      },
      { passive: false }
    );
    body.addEventListener("touchend", () => {
      if (bodyPulling) {
        bodyPulling = false;
        endDrag();
      }
      bodyStartY = 0;
    });
  }

  // Initial snap on mobile
  if (window.innerWidth <= 820) {
    setMobileSheetSnap(state.sheetSnap, false);
  }
}

function setTab(tab) {
  state.activeTab = tab;
  state.drawerCollapsed = false;
  syncDrawerCollapse();
  syncNavTabs();
  if (window.innerWidth <= 820) {
    haptic(8);
    if (tab !== "tong" && (state.sheetSnap === "peek" || state.sheetSnap === "closed")) {
      setMobileSheetSnap("half", false);
    } else if (tab === "tong" && state.sheetSnap === "closed") {
      setMobileSheetSnap("peek", false);
    }
  }
  if (tab === "pengelola" && (!state.session || !["admin", "petugas"].includes(state.session.role))) {
    openLoginOverlay("staff");
  }
  renderDrawer();
}

const REPORT_OVERLAY_KEY = "nx_reports_overlay_v1";

function reportFingerprint(r) {
  return `${r.bin_id || ""}|${r.category || ""}|${String(r.description || "").trim()}`;
}

function getReportOverlay() {
  try {
    const raw = localStorage.getItem(REPORT_OVERLAY_KEY);
    if (!raw) return { created: [], statuses: {} };
    const parsed = JSON.parse(raw);
    return {
      created: Array.isArray(parsed.created) ? parsed.created : [],
      statuses: parsed.statuses && typeof parsed.statuses === "object" ? parsed.statuses : {},
    };
  } catch {
    return { created: [], statuses: {} };
  }
}

function saveReportOverlay(ov) {
  try {
    localStorage.setItem(REPORT_OVERLAY_KEY, JSON.stringify(ov));
  } catch {}
}

function clearReportOverlay() {
  try {
    localStorage.removeItem(REPORT_OVERLAY_KEY);
  } catch {}
}

function mergeReportsWithOverlay(serverReports) {
  const ov = getReportOverlay();
  const seen = new Set();
  const merged = (Array.isArray(serverReports) ? serverReports : []).map((r) => {
    const fp = reportFingerprint(r);
    seen.add(fp);
    const statusOverride = ov.statuses[fp] || ov.statuses[String(r.id)];
    return statusOverride ? { ...r, status: statusOverride } : r;
  });
  for (const cr of ov.created) {
    const fp = reportFingerprint(cr);
    if (!seen.has(fp)) {
      seen.add(fp);
      const statusOverride = ov.statuses[fp] || ov.statuses[String(cr.id)];
      merged.push(statusOverride ? { ...cr, status: statusOverride } : cr);
    }
  }
  const rank = { Baru: 0, Diproses: 1, Selesai: 2 };
  merged.sort((a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2) || (b.ts || 0) - (a.ts || 0));
  return merged;
}

async function loadAllData() {
  const [bins, reports] = await Promise.all([api("/bins"), api("/reports")]);
  state.bins = bins;
  lastBinsSignature = computeBinsSignature(bins);
  state.reports = mergeReportsWithOverlay(reports);
}

async function loadStaffHistory() {
  if (!state.session || !["admin", "petugas"].includes(state.session.role)) return;
  try {
    state.history = await api("/history");
  } catch {}
}

const splashStartTs = performance.now();

function dismissSplash() {
  const sp = $("nx-splash");
  if (!sp || sp.dataset.dismissed) return;
  sp.dataset.dismissed = "1";
  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const minShow = reduced ? 0 : 560;
  const wait = Math.max(0, minShow - (performance.now() - splashStartTs));
  setTimeout(() => {
    sp.classList.add("is-done");
    setTimeout(() => sp.remove(), reduced ? 20 : 520);
  }, wait);
}

async function boot() {
  state.loading = true;
  state.error = "";
  renderDrawer();
  try {
    const cfg = await api("/config");
    state.catalog = cfg.waste_catalog || [];
    await loadAllData();
    if (state.session) await loadStaffHistory();
    state.loading = false;
    renderDrawer();
    renderMapMarkers();
    if (typeof savedViewState.drawerScroll === "number" && savedViewState.drawerScroll > 0 && $("drawer-body")) {
      $("drawer-body").scrollTop = savedViewState.drawerScroll;
      savedViewState.drawerScroll = 0;
    }
    if (state.openModal && state.session && state.session.role === "admin") {
      if (state.openModal === "chart") openChartModal();
      else if (state.openModal === "history") openHistoryModal();
      else if (state.openModal === "admin") openAdminModal();
    } else if (state.openModal) {
      state.openModal = "";
      persistViewState();
    }
  } catch (err) {
    state.loading = false;
    state.error = err.message || "Gagal memuat data.";
    renderDrawer();
  }
}

let pollTimer = null;
let lastBinsSignature = "";

function computeBinsSignature(bins) {
  return JSON.stringify(
    (bins || []).map((b) => [b.id, b.name, b.area, b.lat, b.lon, b.organic, b.inorganic, b.b3, b.battery])
  );
}

function applyLiveBins(newBins) {
  const sig = computeBinsSignature(newBins);
  if (sig === lastBinsSignature) return; // Nothing changed -> do NOT refresh UI or reset scroll!
  lastBinsSignature = sig;
  state.bins = newBins;
  renderMapMarkers();
  if (state.activeTab === "tong" && !document.activeElement?.matches("input, select, textarea")) {
    const body = $("drawer-body");
    const savedScroll = body ? body.scrollTop : 0;
    const host = $("tong-list-host");
    if (host && !state.selectedBinId) {
      host.innerHTML = renderTongListContent();
      // Re-bind card actions without destroying search/filters or re-animating drawer
      host.querySelectorAll("[data-open-bin]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.selectedBinId = btn.dataset.openBin;
          const b = state.bins.find((x) => x.id === state.selectedBinId);
          if (window.innerWidth <= 820 && state.sheetSnap === "peek") setMobileSheetSnap("half", true);
          if (b) focusBinOnMap(b, 17);
          renderDrawer();
          renderMapMarkers();
        });
      });
      host.querySelectorAll("[data-route]").forEach((btn) => {
        btn.addEventListener("click", () => navigateToBin(btn.dataset.route));
      });
      host.querySelectorAll("[data-fav]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.fav;
          state.fav = state.fav.includes(id) ? state.fav.filter((x) => x !== id) : [...state.fav, id];
          localStorage.setItem("nx_fav", JSON.stringify(state.fav));
          renderDrawer();
        });
      });
    } else {
      renderDrawer();
    }
    if (body) body.scrollTop = savedScroll;
  }
}

function startPollingFallback() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    try {
      const bins = await api("/bins");
      if (state.offline) {
        state.offline = false;
        renderDrawer();
      }
      applyLiveBins(bins);
    } catch {
      if (!state.offline) {
        state.offline = true;
        renderDrawer();
      }
    }
  }, 15000);
}

function connectEvents() {
  const es = new EventSource("/api/v1/events");
  es.onopen = () => {
    if (state.offline) {
      state.offline = false;
      renderDrawer();
    }
  };
  es.onerror = () => {
    // On serverless hosts (e.g., Vercel), SSE closes after snapshot -> switch cleanly to diffed polling
    es.close();
    startPollingFallback();
  };
  es.onmessage = (e) => {
    try {
      applyLiveBins(JSON.parse(e.data));
    } catch {}
  };
}

document.addEventListener("DOMContentLoaded", () => {
  document.documentElement.dataset.theme = "light";
  applyBasemapButtons();
  updateAuthButton();
  syncDrawerCollapse();
  syncNavTabs();
  initMap();
  initMobileBottomSheet();
  const drawerBodyEl = $("drawer-body");
  if (drawerBodyEl) {
    let scrollSaveTimer = null;
    drawerBodyEl.addEventListener(
      "scroll",
      () => {
        clearTimeout(scrollSaveTimer);
        scrollSaveTimer = setTimeout(persistViewState, 120);
      },
      { passive: true }
    );
  }
  window.addEventListener("beforeunload", persistViewState);
  window.addEventListener("resize", () => {
    if (map) map.invalidateSize();
    setMobileSheetSnap(state.sheetSnap, false);
    syncAllSlidingPills();
  });

  $("layer-map").addEventListener("click", () => {
    if (state.basemap === "map") return;
    state.basemap = "map";
    localStorage.setItem("nx_basemap", "map");
    applyBasemapButtons();
    updateBasemapLayer(true);
    renderMapMarkers();
    renderDrawer();
  });
  $("layer-sat").addEventListener("click", () => {
    if (state.basemap === "sat") return;
    state.basemap = "sat";
    localStorage.setItem("nx_basemap", "sat");
    applyBasemapButtons();
    updateBasemapLayer(true);
    renderMapMarkers();
    renderDrawer();
  });

  $("drawer-toggle").addEventListener("click", () => {
    state.drawerCollapsed = !state.drawerCollapsed;
    syncDrawerCollapse();
  });

  document.querySelectorAll(".dnav-btn, .mnav-btn").forEach((b) => {
    b.addEventListener("click", () => setTab(b.dataset.tab));
  });

  $("map-zoom-in").addEventListener("click", () => map && map.zoomIn());
  $("map-zoom-out").addEventListener("click", () => map && map.zoomOut());
  $("map-recenter").addEventListener("click", () => focusZone(true));
  $("map-pick-origin").addEventListener("click", () => {
    state.pickingOrigin = !state.pickingOrigin;
    $("map-pick-origin").classList.toggle("active", state.pickingOrigin);
    if ($("map-canvas")) $("map-canvas").classList.toggle("is-picking-origin", state.pickingOrigin);
    toast(state.pickingOrigin ? "Klik lokasi pada peta sebagai titik awal." : "Pemilihan titik dibatalkan.");
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.pickingAdminBin) {
      state.pickingAdminBin = false;
      if ($("map-canvas")) $("map-canvas").classList.remove("is-picking-origin");
      const pill = $("route-pill");
      if (pill && !state.opPlan && !state.activeRouteBinId) {
        pill.hidden = true;
        pill.innerHTML = "";
      }
      openAdminModal();
      return;
    }
    if (e.key === "Escape" && state.pickingOrigin) {
      state.pickingOrigin = false;
      $("map-pick-origin").classList.remove("active");
      if ($("map-canvas")) $("map-canvas").classList.remove("is-picking-origin");
    }
  });
  $("map-gps").addEventListener("click", () => {
    if (!navigator.geolocation) return toast("Browser tidak mendukung GPS.");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        state.origin = [pos.coords.latitude, pos.coords.longitude];
        state.originLabel = `GPS perangkat (±${Math.round(pos.coords.accuracy)} m)`;
        if (originMarker) originMarker.setLatLng(state.origin).setTooltipContent(state.originLabel);
        if (map) map.flyTo(state.origin, 16, { duration: 0.4 });
        renderDrawer();
        toast("Lokasi GPS diperbarui.");
      },
      () => toast("Izin lokasi tidak tersedia. Pilih titik awal secara manual pada peta.")
    );
  });

  // Login overlay & Braga Clean-inspired controls
  $("auth-open-btn").addEventListener("click", () => {
    if (state.session && ["admin", "petugas"].includes(state.session.role)) {
      setTab("pengelola");
    } else if (state.session && state.session.role === "warga") {
      if (confirm(`Keluar dari akun warga ${state.session.name} (${state.session.cluster})?`)) {
        doLogout();
      }
    } else {
      openLoginOverlay("warga");
    }
  });
  $("login-close").addEventListener("click", closeLoginOverlay);
  $("login-overlay").addEventListener("click", (e) => {
    if (e.target === $("login-overlay")) closeLoginOverlay();
  });
  $("role-warga").addEventListener("click", () => setLoginRoleTab("warga"));
  $("role-staff").addEventListener("click", () => setLoginRoleTab("staff"));
  $("continue-warga-btn").addEventListener("click", () => {
    closeLoginOverlay();
    setTab("tong");
  });
  $("citizen-login-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    performLogin(fd.email, fd.password, "cit-err");
  });
  $("login-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    performLogin(fd.email, fd.password, "login-err");
  });

  $("wide-modal-close").addEventListener("click", closeWideModal);
  $("wide-modal").addEventListener("click", (e) => {
    if (e.target === $("wide-modal")) closeWideModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!$("login-overlay").hidden) closeLoginOverlay();
      if (!$("wide-modal").hidden) closeWideModal();
    }
  });

  // Show Login screen first on initial entry if no session & not yet dismissed
  if (!state.session && !sessionStorage.getItem("nx_entered")) {
    openLoginOverlay("warga");
  }

  const boundaryDone = loadOfficialBoundary();
  const bootDone = boot();
  // Lift frosted splash only after API data, boundary framing, and initial map tiles are ready (capped at 1.9s)
  Promise.race([
    Promise.all([boundaryDone, bootDone, tilesReadyPromise]),
    new Promise((r) => setTimeout(r, 1900)),
  ]).then(() => dismissSplash());
  connectEvents();
  if (typeof window.initNextrashMotion === "function") {
    window.initNextrashMotion();
  }
  if (typeof window.mountLoginLogo3D === "function") {
    window.mountLoginLogo3D($("login-logo-3d-host"));
  }
  if (typeof window.mountHudLogo3D === "function") {
    window.mountHudLogo3D($("hud-logo-3d-host"));
  }
});
