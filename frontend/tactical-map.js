/**
 * ClearPort — Real Satellite & Tactical Operations Map Engine (Lazy-Loaded Canvas2D)
 *
 * Replaces procedural 3D toy dioramas with a real-product geospatial operations viewport
 * modeled after Flexport, MarineTraffic, and Mapbox:
 * - Real Esri World Imagery satellite photography + Carto Dark vector labels (zero API key)
 * - 1-click switch to Carto Dark Radar maritime chart, plus crisp offline coordinate fallback
 * - Parent-tile overzooming while loading so pans/zooms stay flicker-free
 * - Critically-damped smooth camera flight, drag pan, wheel zoom (zoom-out returns to 3D Globe)
 * - Real GPS expressway corridors, harbor approach lanes, directional AIS vessel chevrons,
 *   and clickable terminal/milestone beacons with automatic label de-collision.
 */

import {
  FACTORY_ROAD_PATHS,
  FACTORY_ROAD_ROUTES,
  MARITIME_PORTS,
  PORT_LOCAL_GEO,
  PORT_LOCAL_INTEL,
} from "/corridors.js?v=20261220h";

const TILE_SIZE = 256;
const MAX_CACHED_TILES = 110;
const tileCache = new Map();

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function latLonToWorldPx(lat, lon, zoom) {
  const clampedLat = clamp(lat, -85.0511, 85.0511);
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lon + 180) / 360) * scale;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldPxToLatLon(wx, wy, zoom) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lon = (wx / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * wy) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: clamp(lat, -85.0511, 85.0511), lon: ((lon + 540) % 360) - 180 };
}

function getTileUrl(layer, z, x, y) {
  const maxIdx = Math.pow(2, z);
  const wrappedX = ((x % maxIdx) + maxIdx) % maxIdx;
  if (y < 0 || y >= maxIdx) return null;
  if (layer === "satellite") {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${wrappedX}`;
  }
  if (layer === "labels") {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${wrappedX}`;
  }
  if (layer === "radar_labels") {
    return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${wrappedX}`;
  }
  return `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${wrappedX}`;
}

function requestTile(layer, z, x, y, onReady) {
  const url = getTileUrl(layer, z, x, y);
  if (!url) return null;
  const key = `${layer}:${z}:${x}:${y}`;
  const existing = tileCache.get(key);
  if (existing) {
    // Refresh LRU recency
    tileCache.delete(key);
    tileCache.set(key, existing);
    return existing;
  }

  if (tileCache.size >= MAX_CACHED_TILES) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey) tileCache.delete(oldestKey);
  }

  const entry = { img: new Image(), loaded: false, failed: false };
  entry.img.crossOrigin = "anonymous";
  entry.img.decoding = "async";
  entry.img.onload = () => {
    entry.loaded = true;
    onReady();
  };
  entry.img.onerror = () => {
    entry.failed = true;
  };
  entry.img.src = url;
  tileCache.set(key, entry);
  return entry;
}

function drawParentFallbackTile(ctx, layer, z, x, y, dx, dy, tileDrawSize) {
  for (let delta = 1; delta <= 3; delta++) {
    const pz = z - delta;
    if (pz < 2) break;
    const factor = Math.pow(2, delta);
    const px = Math.floor(x / factor);
    const py = Math.floor(y / factor);
    const parent = tileCache.get(`${layer}:${pz}:${px}:${py}`);
    if (parent && parent.loaded) {
      const subSize = TILE_SIZE / factor;
      const sx = (x - px * factor) * subSize;
      const sy = (y - py * factor) * subSize;
      ctx.drawImage(parent.img, sx, sy, subSize, subSize, dx, dy, tileDrawSize, tileDrawSize);
      return true;
    }
  }
  return false;
}

function samplePolyline(pts, t) {
  if (!pts || pts.length < 2) {
    const p = pts?.[0] || [0, 0];
    return { lat: p[0], lon: p[1], angleRad: 0 };
  }
  const segLens = [];
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const dLat = pts[i + 1][0] - pts[i][0];
    const dLon = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dLat, dLon);
    segLens.push(len);
    total += len;
  }
  const target = clamp(t, 0, 1) * (total || 1);
  let acc = 0;
  for (let i = 0; i < segLens.length; i++) {
    if (acc + segLens[i] >= target || i === segLens.length - 1) {
      const local = segLens[i] > 0 ? (target - acc) / segLens[i] : 0;
      const a = pts[i];
      const b = pts[i + 1];
      return {
        lat: a[0] + (b[0] - a[0]) * local,
        lon: a[1] + (b[1] - a[1]) * local,
        nextLat: b[0],
        nextLon: b[1],
      };
    }
    acc += segLens[i];
  }
  const last = pts[pts.length - 1];
  return { lat: last[0], lon: last[1], nextLat: last[0], nextLon: last[1] };
}

function formatCoord(lat, lon) {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lon >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(4)}°${ns} ${Math.abs(lon).toFixed(4)}°${ew}`;
}

function buildSceneData(placeCode) {
  const isFactory = String(placeCode || "").startsWith("FACTORY:");
  const baseCode = isFactory ? String(placeCode).split(":")[1] || "INNSA" : String(placeCode || "INNSA");
  const port = MARITIME_PORTS[baseCode] || MARITIME_PORTS.INNSA;

  if (isFactory) {
    const road = FACTORY_ROAD_ROUTES[baseCode] || FACTORY_ROAD_ROUTES.INNSA;
    const roadGeo = FACTORY_ROAD_PATHS[baseCode] || FACTORY_ROAD_PATHS.INNSA;
    const markers = (road.waypoints || []).map((wp, idx) => ({
      id: wp.id,
      index: idx + 1,
      label: `${idx + 1}. ${wp.name.replace(/\s*[-/].*$/, "").split(" ").slice(0, 2).join(" ")}`,
      sublabel: `${wp.km} km`,
      lat: wp.lat,
      lon: wp.lon,
      kind: wp.kind || "waypoint",
      focusZoom: idx === 0 || idx === road.waypoints.length - 1 ? 13.2 : 12.2,
    }));
    return {
      kind: "factory",
      baseCode,
      minZoom: Math.max(6.2, roadGeo.overview.zoom - 1.8),
      maxZoom: 16.0,
      overview: { ...roadGeo.overview },
      routePath: roadGeo.path,
      approachLanes: [],
      markers,
      aisUnits: [
        { label: "TRK-01 · 62 km/h", path: roadGeo.path, speed: 0.042, offset: 0.14, color: "#10b981", isTruck: true },
        { label: "CFS-04 · 54 km/h", path: roadGeo.path, speed: 0.036, offset: 0.62, color: "#38bdf8", isTruck: true },
      ],
    };
  }

  const intel = PORT_LOCAL_INTEL[baseCode] || PORT_LOCAL_INTEL.INNSA;
  const geo = PORT_LOCAL_GEO[baseCode] || PORT_LOCAL_GEO.INNSA;
  const isChoke = intel.type === "chokepoint";
  const markers = (intel.zones || []).map((z, idx) => {
    const pt = geo.zones?.[z.id] || geo.center || [port.lat, port.lon];
    return {
      id: z.id,
      index: idx + 1,
      label: z.name.split(" (")[0].split(" /")[0],
      sublabel: z.id.toUpperCase(),
      lat: pt[0],
      lon: pt[1],
      kind: z.id,
      focusZoom: isChoke ? 10.6 : 14.5,
    };
  });
  const lanes = geo.approachLanes || [];
  const aisUnits = lanes.map((lane, idx) => ({
    label: isChoke
      ? idx === 0 ? "CONVOY N-01 · 13.4 kn" : "CONVOY S-02 · 12.8 kn"
      : idx === 0 ? "MV SENTOSA · 8.2 kn" : "FEEDER-04 · 6.5 kn",
    path: lane,
    speed: isChoke ? 0.032 + idx * 0.008 : 0.045 + idx * 0.012,
    offset: idx * 0.45 + 0.12,
    color: isChoke ? (idx === 0 ? "#38bdf8" : "#f59e0b") : idx === 0 ? "#38bdf8" : "#34d399",
    isTruck: false,
  }));

  return {
    kind: isChoke ? "chokepoint" : "port",
    baseCode,
    minZoom: isChoke ? 6.5 : 10.2,
    maxZoom: 16.5,
    overview: { lat: geo.center[0], lon: geo.center[1], zoom: geo.zoom },
    routePath: null,
    approachLanes: lanes,
    markers,
    aisUnits,
  };
}

export function mountTacticalMap(containerEl, options = {}) {
  if (!containerEl) return null;

  let disposed = false;
  let layerMode = options.layerMode === "radar" ? "radar" : "satellite";
  let scene = buildSceneData(options.placeCode || "INNSA");
  let selectedId = options.selectedId || scene.markers[0]?.id || null;
  let onSelectMarker = typeof options.onSelectMarker === "function" ? options.onSelectMarker : null;
  let onZoomOutToGlobe = typeof options.onZoomOutToGlobe === "function" ? options.onZoomOutToGlobe : null;
  let paused = prefersReducedMotion();

  const cam = {
    lat: scene.overview.lat,
    lon: scene.overview.lon,
    zoom: scene.overview.zoom - 0.55,
    targetLat: scene.overview.lat,
    targetLon: scene.overview.lon,
    targetZoom: scene.overview.zoom,
  };

  containerEl.textContent = "";
  const canvas = document.createElement("canvas");
  canvas.className = "tactical-map-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "Interactive real satellite and tactical operations map");
  containerEl.appendChild(canvas);

  const ctx = canvas.getContext("2d", { alpha: false });
  let viewW = Math.max(240, containerEl.clientWidth || 640);
  let viewH = Math.max(220, containerEl.clientHeight || 420);
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function syncCanvasSize() {
    viewW = Math.max(240, containerEl.clientWidth || 640);
    viewH = Math.max(220, containerEl.clientHeight || 420);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
  }
  syncCanvasSize();

  function project(lat, lon) {
    const centerPx = latLonToWorldPx(cam.lat, cam.lon, cam.zoom);
    const ptPx = latLonToWorldPx(lat, lon, cam.zoom);
    return {
      x: viewW * 0.5 + (ptPx.x - centerPx.x),
      y: viewH * 0.5 + (ptPx.y - centerPx.y),
    };
  }

  let screenMarkers = [];
  let animSec = 0;
  let lastTime = performance.now();
  let rafId = 0;
  let resizeRafId = 0;
  let needsStaticFrame = true;

  function scheduleRedraw() {
    needsStaticFrame = true;
    if (!rafId && !disposed) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }

  function drawOfflineGrid() {
    const bg = ctx.createLinearGradient(0, 0, 0, viewH);
    bg.addColorStop(0, "#051426");
    bg.addColorStop(1, "#081d35");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.strokeStyle = "rgba(56, 189, 248, 0.08)";
    ctx.lineWidth = 1;
    const step = 48;
    for (let x = 0; x < viewW; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, viewH); ctx.stroke();
    }
    for (let y = 0; y < viewH; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(viewW, y); ctx.stroke();
    }
  }

  function drawTileLayer(layer) {
    const z = clamp(Math.round(cam.zoom), 3, 17);
    const scaleFactor = Math.pow(2, cam.zoom - z);
    const tileDrawSize = TILE_SIZE * scaleFactor;
    const centerPx = latLonToWorldPx(cam.lat, cam.lon, cam.zoom);
    const topLeftX = centerPx.x - viewW * 0.5;
    const topLeftY = centerPx.y - viewH * 0.5;

    const minTx = Math.floor(topLeftX / tileDrawSize);
    const maxTx = Math.floor((topLeftX + viewW) / tileDrawSize);
    const minTy = Math.floor(topLeftY / tileDrawSize);
    const maxTy = Math.floor((topLeftY + viewH) / tileDrawSize);

    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const dx = Math.floor(tx * tileDrawSize - topLeftX);
        const dy = Math.floor(ty * tileDrawSize - topLeftY);
        const drawW = Math.ceil(tileDrawSize) + 1;
        const entry = requestTile(layer, z, tx, ty, scheduleRedraw);
        if (entry && entry.loaded) {
          ctx.drawImage(entry.img, dx, dy, drawW, drawW);
        } else if (layer !== "labels" && layer !== "radar_labels") {
          drawParentFallbackTile(ctx, layer, z, tx, ty, dx, dy, drawW);
        }
      }
    }
  }

  function drawRoutePolyline(points, { stroke, casing, width, dashed = false, animOffset = 0 }) {
    if (!points || points.length < 2) return;
    const projected = points.map(([lat, lon]) => project(lat, lon));

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (casing) {
      ctx.strokeStyle = casing;
      ctx.lineWidth = width + 4;
      ctx.beginPath();
      projected.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.stroke();
    }

    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    if (dashed) {
      ctx.setLineDash([8, 7]);
      ctx.lineDashOffset = -animOffset;
    }
    ctx.beginPath();
    projected.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.restore();
  }

  function drawAisUnit(unit) {
    const progress = (unit.offset + animSec * unit.speed) % 1;
    const sample = samplePolyline(unit.path, progress);
    const pt = project(sample.lat, sample.lon);
    const nextPt = project(sample.nextLat ?? sample.lat, sample.nextLon ?? sample.lon);
    const heading = Math.atan2(nextPt.y - pt.y, nextPt.x - pt.x);

    // Soft radar pulse ring
    const pulse = (animSec * 0.8 + unit.offset) % 1;
    ctx.save();
    ctx.strokeStyle = unit.color;
    ctx.globalAlpha = (1 - pulse) * 0.55;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 7 + pulse * 14, 0, Math.PI * 2);
    ctx.stroke();

    // Precision MarineTraffic directional chevron / vessel arrow
    ctx.globalAlpha = 1;
    ctx.translate(pt.x, pt.y);
    ctx.rotate(heading);
    ctx.fillStyle = "#041124";
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-7, -6.5);
    ctx.lineTo(-3.5, 0);
    ctx.lineTo(-7, 6.5);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = unit.color;
    ctx.beginPath();
    ctx.moveTo(8, 0);
    ctx.lineTo(-5.5, -4.8);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-5.5, 4.8);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Crisp micro telemetry tag (clipped cleanly outside bottom-left intel card & top HUD)
    ctx.save();
    ctx.font = "600 10px 'JetBrains Mono', monospace";
    const textW = ctx.measureText(unit.label).width;
    const bx = pt.x + 12;
    const by = pt.y - 11;
    const inBottomCard = bx < 365 && by > viewH - 235;
    if (!inBottomCard && bx > 8 && bx + textW + 14 < viewW - 12 && by > 76 && by < viewH - 54) {
      ctx.fillStyle = "rgba(4, 17, 36, 0.86)";
      ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, textW + 12, 18, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#e2e8f0";
      ctx.fillText(unit.label, bx + 6, by + 12.5);
    }
    ctx.restore();
  }

  function drawMarkers() {
    screenMarkers = [];
    const placedBoxes = [];

    for (const m of scene.markers) {
      const pt = project(m.lat, m.lon);
      const active = m.id === selectedId;
      screenMarkers.push({ id: m.id, x: pt.x, y: pt.y, radius: active ? 20 : 16 });

      if (pt.x < -30 || pt.x > viewW + 30 || pt.y < -30 || pt.y > viewH + 30) continue;

      // Active focus halo
      if (active) {
        const ringPulse = 0.5 + 0.5 * Math.sin(animSec * 3.2);
        ctx.save();
        ctx.strokeStyle = scene.kind === "factory" ? "#34d399" : "#38bdf8";
        ctx.globalAlpha = 0.4 + ringPulse * 0.4;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 13 + ringPulse * 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Pin dot
      ctx.save();
      ctx.fillStyle = "#041124";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, active ? 10.5 : 8.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = active
        ? "#0066e5"
        : scene.kind === "factory"
        ? "#059669"
        : scene.kind === "chokepoint"
        ? "#d97706"
        : "#0284c7";
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, active ? 8 : 6.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.font = "700 9.5px 'JetBrains Mono', monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(m.index), pt.x, pt.y + 0.5);
      ctx.restore();

      // Label pill with collision check + HUD safe zone check
      ctx.save();
      ctx.font = "600 11px 'IBM Plex Sans', system-ui, sans-serif";
      const labelW = ctx.measureText(m.label).width + 16;
      const labelH = 22;
      const lx = clamp(pt.x - labelW * 0.5, 12, viewW - labelW - 12);
      const ly = pt.y - 34;

      const inTopHud = ly < 58;
      const inBottomCard = ly + labelH > viewH - 72 && lx < 360;
      const overlaps = placedBoxes.some(
        (b) => lx < b.x + b.w + 6 && lx + labelW + 6 > b.x && ly < b.y + b.h + 4 && ly + labelH + 4 > b.y
      );

      if (!inTopHud && !inBottomCard && (!overlaps || active)) {
        placedBoxes.push({ x: lx, y: ly, w: labelW, h: labelH });
        ctx.fillStyle = active ? "rgba(0, 102, 229, 0.94)" : "rgba(4, 17, 36, 0.88)";
        ctx.strokeStyle = active ? "#93c5fd" : "rgba(255, 255, 255, 0.25)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(lx, ly, labelW, labelH, 999);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(m.label, lx + 8, ly + labelH * 0.5 + 0.5);
      }
      ctx.restore();
    }
  }

  function drawTelemetryFooter() {
    const label = `${formatCoord(cam.lat, cam.lon)} · Z${cam.zoom.toFixed(1)} · ${
      layerMode === "satellite" ? "Esri Imagery" : "Esri Dark Radar"
    }`;
    ctx.save();
    ctx.font = "500 10px 'JetBrains Mono', monospace";
    const w = ctx.measureText(label).width + 14;
    const x = viewW - w - 12;
    const y = 52;
    if (viewW >= 540) {
      ctx.fillStyle = "rgba(4, 17, 36, 0.78)";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, y, w, 19, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgba(226, 232, 240, 0.92)";
      ctx.fillText(label, x + 7, y + 13);
    }
    ctx.restore();
  }

  function renderFrame() {
    ctx.save();
    ctx.scale(dpr, dpr);

    drawOfflineGrid();
    if (layerMode === "satellite") {
      drawTileLayer("satellite");
      // Subtle maritime contrast veil so route vectors & AIS chevrons stay razor sharp
      ctx.fillStyle = "rgba(4, 16, 32, 0.22)";
      ctx.fillRect(0, 0, viewW, viewH);
      drawTileLayer("labels");
    } else {
      drawTileLayer("radar");
      drawTileLayer("radar_labels");
    }

    // Draw corridors / harbor shipping lanes
    if (scene.routePath) {
      drawRoutePolyline(scene.routePath, {
        casing: "rgba(4, 17, 36, 0.9)",
        stroke: "#10b981",
        width: 4,
      });
      drawRoutePolyline(scene.routePath, {
        stroke: "rgba(167, 243, 208, 0.92)",
        width: 1.8,
        dashed: true,
        animOffset: animSec * 28,
      });
    }

    for (const lane of scene.approachLanes) {
      drawRoutePolyline(lane, {
        casing: "rgba(4, 17, 36, 0.65)",
        stroke: scene.kind === "chokepoint" ? "rgba(251, 191, 36, 0.78)" : "rgba(56, 189, 248, 0.78)",
        width: 2.2,
        dashed: true,
        animOffset: animSec * 18,
      });
    }

    for (const unit of scene.aisUnits) {
      drawAisUnit(unit);
    }

    drawMarkers();
    drawTelemetryFooter();
    ctx.restore();
  }

  function tick(now) {
    if (disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (!document.hidden && !paused) {
      animSec += dt;
    }

    // Smooth critically-damped camera glide
    const k = 1 - Math.exp(-dt * 6.5);
    cam.lat += (cam.targetLat - cam.lat) * k;
    cam.lon += (cam.targetLon - cam.lon) * k;
    cam.zoom += (cam.targetZoom - cam.zoom) * k;

    const settled =
      Math.abs(cam.targetLat - cam.lat) < 0.0002 &&
      Math.abs(cam.targetLon - cam.lon) < 0.0002 &&
      Math.abs(cam.targetZoom - cam.zoom) < 0.005;

    renderFrame();
    needsStaticFrame = false;

    if (!paused || !settled || needsStaticFrame) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = 0;
    }
  }

  // Pointer drag pan & marker click
  let dragging = false;
  let moved = false;
  let downX = 0;
  let downY = 0;
  let lastX = 0;
  let lastY = 0;

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    dragging = true;
    moved = false;
    downX = lastX = e.clientX;
    downY = lastY = e.clientY;
    canvas.setPointerCapture?.(e.pointerId);
    canvas.style.cursor = "grabbing";
  };

  const onPointerMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) moved = true;

    const centerPx = latLonToWorldPx(cam.targetLat, cam.targetLon, cam.targetZoom);
    const next = worldPxToLatLon(centerPx.x - dx, centerPx.y - dy, cam.targetZoom);
    cam.targetLat = cam.lat = next.lat;
    cam.targetLon = cam.lon = next.lon;
    scheduleRedraw();
  };

  const onPointerUp = (e) => {
    if (!dragging) return;
    dragging = false;
    canvas.style.cursor = "grab";
    if (!moved) {
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      for (const hit of screenMarkers) {
        if (Math.hypot(px - hit.x, py - hit.y) <= hit.radius + 8) {
          focusMarker(hit.id, { notify: true });
          return;
        }
      }
    }
  };

  const onWheel = (e) => {
    e.preventDefault();
    const delta = e.deltaY > 0 ? -0.45 : 0.45;
    if (delta < 0 && cam.targetZoom <= scene.minZoom + 0.15 && onZoomOutToGlobe) {
      onZoomOutToGlobe();
      return;
    }
    cam.targetZoom = clamp(cam.targetZoom + delta, scene.minZoom, scene.maxZoom);
    scheduleRedraw();
  };

  canvas.style.cursor = "grab";
  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });

  const resizeObserver = new ResizeObserver(() => {
    if (disposed || resizeRafId) return;
    resizeRafId = requestAnimationFrame(() => {
      resizeRafId = 0;
      if (disposed) return;
      syncCanvasSize();
      scheduleRedraw();
    });
  });
  resizeObserver.observe(containerEl);

  function focusMarker(id, { notify = false } = {}) {
    const marker = scene.markers.find((m) => m.id === id);
    if (!marker) return;
    selectedId = marker.id;
    cam.targetLat = marker.lat;
    cam.targetLon = marker.lon;
    cam.targetZoom = clamp(marker.focusZoom, scene.minZoom, scene.maxZoom);
    scheduleRedraw();
    if (notify && onSelectMarker) onSelectMarker(marker.id);
  }

  rafId = requestAnimationFrame(tick);

  return {
    setPlace(placeCode, nextSelectedId = null) {
      scene = buildSceneData(placeCode);
      selectedId = nextSelectedId || scene.markers[0]?.id || null;
      cam.targetLat = scene.overview.lat;
      cam.targetLon = scene.overview.lon;
      cam.targetZoom = scene.overview.zoom;
      scheduleRedraw();
    },
    focusMarker(id) {
      focusMarker(id, { notify: false });
    },
    setLayerMode(mode) {
      layerMode = mode === "radar" ? "radar" : "satellite";
      scheduleRedraw();
    },
    zoomBy(delta) {
      if (delta < 0 && cam.targetZoom <= scene.minZoom + 0.15 && onZoomOutToGlobe) {
        onZoomOutToGlobe();
        return;
      }
      cam.targetZoom = clamp(cam.targetZoom + delta, scene.minZoom, scene.maxZoom);
      scheduleRedraw();
    },
    resetView() {
      cam.targetLat = scene.overview.lat;
      cam.targetLon = scene.overview.lon;
      cam.targetZoom = scene.overview.zoom;
      scheduleRedraw();
    },
    setPaused(nextPaused) {
      paused = Boolean(nextPaused);
      scheduleRedraw();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(resizeRafId);
      resizeObserver.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerUp);
      canvas.removeEventListener("wheel", onWheel);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
}
