/**
 * ClearPort — Interactive Three.js 3D Maritime Scenes (Dynamically Lazy-Loaded)
 *
 * Exports two lightweight, enterprise-grade WebGL modules built on locally vendored
 * Three.js r160 (`/vendor/three.module.min.js`) with zero CDN dependencies, strict GPU
 * disposal (`forceContextLoss` + `dispose`), `webglcontextlost` recovery, coalesced
 * ResizeObserver updates, on-demand reduced-motion rendering, keyboard/pause a11y,
 * screen-space label de-collision, and automatic HTML fallback:
 *
 * 1. `mountMaritimeGlobe`  — Interactive 3D Maritime Trade Corridor Globe for `/ports`.
 * 2. `mountContainerTwin`  — Interactive 3D 40ft ISO Container & SOLAS VGM Twin for `/tracker`.
 */

import * as THREE from "/vendor/three.module.min.js";
import { MARITIME_PORTS, resolveActiveCorridor } from "/corridors.js";

// ---------------------------------------------------------------------------
// Shared Lifecycle Registry & Persistent Camera Preferences
// ---------------------------------------------------------------------------

const activeHandles = new Set();
let activeGlobeHandle = null;
let activeContainerHandle = null;

// Preserve user orbit angle across SPA re-renders so checkboxes/buttons feel seamless.
const savedGlobeCamera = { lat: 22, lon: 38, dist: 3.15 };
const savedContainerCamera = { theta: 0.68, phi: 1.12, radius: 6.4 };

function prefersReducedMotion() {
  return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
}

function isCoarsePointer() {
  return Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
}

function shortestLonDelta(fromDeg, toDeg) {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

function safeFiniteNumber(val, fallback = 0) {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function createSafeRenderer(containerEl, ariaLabel) {
  const width = Math.max(240, containerEl.clientWidth || 520);
  const height = Math.max(200, containerEl.clientHeight || 340);
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "default",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
  // Allow vertical page scroll on touchscreens while enabling horizontal drag-to-orbit.
  renderer.domElement.style.touchAction = isCoarsePointer() ? "pan-y" : "none";
  renderer.domElement.setAttribute("role", "img");
  renderer.domElement.setAttribute("aria-label", ariaLabel);
  return { renderer, width, height };
}

function disposeMaterial(mat, seenMaterials) {
  if (!mat || seenMaterials.has(mat)) return;
  seenMaterials.add(mat);
  for (const val of Object.values(mat)) {
    if (val && typeof val === "object" && val.isTexture && typeof val.dispose === "function") {
      val.dispose();
    }
  }
  if (typeof mat.dispose === "function") mat.dispose();
}

function disposeObject3D(obj, skipGeos = null, skipMats = null) {
  const seenGeos = new Set();
  const seenMats = new Set();
  obj.traverse((child) => {
    if (child.geometry && !seenGeos.has(child.geometry) && !(skipGeos && skipGeos.has(child.geometry))) {
      seenGeos.add(child.geometry);
      child.geometry.dispose();
    }
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const mat of mats) {
        if (skipMats && skipMats.has(mat)) continue;
        disposeMaterial(mat, seenMats);
      }
    }
  });
}

function releaseRenderer(renderer) {
  try {
    const gl = renderer.getContext?.();
    if (gl && !gl.isContextLost?.()) {
      renderer.forceContextLoss();
    }
  } catch (err) {
    console.warn("ClearPort 3D: forceContextLoss skipped:", err);
  }
  try {
    renderer.dispose();
  } catch (err) {
    console.warn("ClearPort 3D: renderer.dispose failed:", err);
  }
}

export function unmountAllThreeScenes() {
  for (const handle of Array.from(activeHandles)) {
    try {
      handle.dispose();
    } catch (err) {
      console.warn("ClearPort 3D: scene teardown error:", err);
    }
  }
  activeHandles.clear();
  activeGlobeHandle = null;
  activeContainerHandle = null;
}

// ---------------------------------------------------------------------------
// Procedural Maritime Earth Texture (Zero External Image Dependencies)
// ---------------------------------------------------------------------------

function latLonToVec3(lat, lon, radius) {
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const theta = THREE.MathUtils.degToRad(lon + 180);
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

const WORLD_LAND_POLYGONS = [
  // North America
  [[-166, 65], [-152, 70], [-132, 69], [-110, 68], [-94, 62], [-80, 63], [-64, 59], [-55, 51], [-66, 44], [-71, 41], [-76, 35], [-81, 25], [-83, 30], [-90, 29], [-97, 26], [-96, 19], [-88, 21], [-84, 10], [-78, 8], [-86, 12], [-93, 15], [-105, 20], [-112, 31], [-117, 32], [-124, 40], [-125, 49], [-136, 58], [-152, 60], [-162, 55]],
  // Greenland
  [[-52, 60], [-42, 60], [-22, 70], [-18, 81], [-45, 83], [-66, 76], [-56, 68]],
  // South America
  [[-78, 9], [-71, 12], [-61, 10], [-50, 1], [-35, -6], [-38, -14], [-42, -23], [-52, -33], [-62, -41], [-68, -54], [-74, -52], [-73, -40], [-71, -18], [-81, -5], [-79, 2]],
  // Europe
  [[-9, 37], [-9, 43], [-2, 43], [-5, 48], [2, 51], [6, 53], [9, 54], [11, 58], [5, 61], [15, 68], [28, 71], [40, 67], [32, 60], [21, 60], [20, 55], [14, 54], [28, 46], [29, 41], [23, 37], [18, 40], [14, 45], [8, 44], [3, 42], [-5, 36]],
  // UK & Ireland
  [[-6, 50], [2, 51], [1, 55], [-3, 58], [-6, 57], [-5, 52]],
  [[-10, 52], [-6, 52], [-6, 55], [-9, 55]],
  // Africa
  [[-17, 15], [-13, 28], [-6, 36], [10, 37], [12, 33], [25, 32], [32.5, 31], [34, 27], [39, 19], [43, 12], [51, 11], [42, -1], [40, -11], [35, -24], [28, -33], [19, -34.8], [15, -26], [12, -15], [9, -2], [9, 4], [-5, 5], [-15, 11]],
  // Madagascar
  [[44, -25], [47, -25], [50, -13], [47, -14], [44, -20]],
  // Arabia & Middle East
  [[35, 31], [40, 37], [48, 30], [56, 26], [59, 22], [52, 16], [43.5, 12.6], [39, 21], [35, 29]],
  // Eurasia / India / SE Asia
  [[36, 37], [42, 42], [48, 46], [40, 66], [68, 71], [104, 75], [138, 72], [170, 66], [162, 55], [141, 52], [132, 42], [129, 35], [122, 39], [122, 31], [120, 23], [109, 20], [109, 12], [103.8, 1.3], [100, 6], [98, 15], [94, 16], [90, 22], [86, 20], [80.3, 13], [77.5, 8.1], [73, 19], [69, 23], [67, 25], [57, 26], [48, 30], [38, 37]],
  // Sri Lanka
  [[79.8, 9.6], [81.8, 7.6], [80.6, 5.9], [79.8, 7.2]],
  // Japan
  [[130, 31], [135, 34], [141, 36], [145, 43], [140, 44], [136, 37], [131, 34]],
  // Indonesia
  [[95, 5], [100, 1], [105, -6], [102, -4], [97, 2]],
  [[105, -6], [114, -8], [114, -7], [106, -6]],
  [[109, 1], [117, 6], [118, -3], [111, -3]],
  // Australia & New Zealand
  [[114, -22], [122, -17], [131, -12], [142, -11], [149, -20], [153, -28], [150, -37], [140, -38], [131, -32], [115, -34], [113, -26]],
  [[167, -46], [174, -41], [178, -37], [173, -35], [170, -42]],
];

let cachedEarthTextureCanvas = null;

function buildProceduralEarthCanvas() {
  if (cachedEarthTextureCanvas) return cachedEarthTextureCanvas;
  const w = 1024;
  const h = 512;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, "#051428");
  grad.addColorStop(0.5, "#071D3B");
  grad.addColorStop(1, "#051428");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(56, 189, 248, 0.09)";
  ctx.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 30) {
    const x = ((lon + 180) / 360) * w;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const y = ((90 - lat) / 180) * h;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const toXY = (lon, lat) => [((lon + 180) / 360) * w, ((90 - lat) / 180) * h];
  ctx.fillStyle = "#11325C";
  ctx.strokeStyle = "#38BDF8";
  ctx.lineWidth = 1.15;

  for (const poly of WORLD_LAND_POLYGONS) {
    ctx.beginPath();
    poly.forEach(([lon, lat], idx) => {
      const [x, y] = toXY(lon, lat);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fill();
    ctx.save();
    ctx.globalAlpha = 0.48;
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.beginPath();
  for (const poly of WORLD_LAND_POLYGONS) {
    poly.forEach(([lon, lat], idx) => {
      const [x, y] = toXY(lon, lat);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
  ctx.clip();
  ctx.fillStyle = "rgba(147, 197, 253, 0.32)";
  for (let y = 6; y < h; y += 7) {
    for (let x = 6; x < w; x += 7) {
      ctx.fillRect(x, y, 2, 2);
    }
  }
  ctx.restore();

  cachedEarthTextureCanvas = canvas;
  return canvas;
}

function buildRouteCurve(waypoints, radius = 1.018, liftPeak = 0.06) {
  const pts = waypoints.map(([lat, lon], idx) => {
    const t = waypoints.length > 1 ? idx / (waypoints.length - 1) : 0;
    const arcLift = Math.sin(t * Math.PI) * liftPeak;
    return latLonToVec3(lat, lon, radius + arcLift);
  });
  return new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.35);
}

function renderGlobeFallback(containerEl, corridor, routeMode, reason) {
  const isReroute = routeMode === "reroute";
  containerEl.innerHTML = `
    <div class="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-ocean-deep text-white space-y-2.5">
      <div class="w-11 h-11 rounded-full bg-white/10 border border-sky-400/40 flex items-center justify-center font-mono text-xs text-sky-300">3D</div>
      <p class="font-display font-bold text-sm">${corridor.label}</p>
      <p class="text-xs text-slate-300 max-w-sm">
        ${isReroute ? `${corridor.rerouteLabel} (${corridor.rerouteDays}d · ${corridor.rerouteNm})` : `${corridor.primaryLabel} (${corridor.primaryDays}d · ${corridor.primaryNm})`}.
        ${reason || "Interactive 3D view paused in this browser environment; corridor controls remain fully active."}
      </p>
    </div>`;
}

// ---------------------------------------------------------------------------
// SCENE 1: Interactive 3D Maritime Trade Corridor Globe (`/ports`)
// ---------------------------------------------------------------------------

export function mountMaritimeGlobe(containerEl, options = {}) {
  if (!containerEl) return null;
  if (activeGlobeHandle) {
    activeGlobeHandle.dispose();
    activeGlobeHandle = null;
  }

  let originStr = options.originPort || "Nhava Sheva (INNSA), India";
  let destStr = options.destPort || "Rotterdam (NLRTM), Netherlands";
  let routeMode = options.routeMode === "reroute" ? "reroute" : "primary";
  let riskLevel = String(options.riskLevel || "MODERATE").toUpperCase();
  const onSelectPort = typeof options.onSelectPort === "function" ? options.onSelectPort : null;

  let activeCorridor = resolveActiveCorridor(originStr, destStr);
  containerEl.innerHTML = "";

  let renderer;
  let viewW;
  let viewH;
  try {
    ({ renderer, width: viewW, height: viewH } = createSafeRenderer(
      containerEl,
      "Interactive 3D maritime globe showing global trade corridors, Suez Canal, and Cape of Good Hope sea lanes"
    ));
  } catch (err) {
    console.warn("ClearPort 3D Globe WebGL init failed:", err);
    renderGlobeFallback(containerEl, activeCorridor, routeMode);
    return null;
  }

  containerEl.appendChild(renderer.domElement);

  const labelLayer = document.createElement("div");
  labelLayer.className = "three-label-layer";
  containerEl.appendChild(labelLayer);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, viewW / viewH, 0.1, 50);

  scene.add(new THREE.AmbientLight(0xdbeafe, 1.35));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
  keyLight.position.set(4, 3, 5);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.75);
  rimLight.position.set(-4, -2, -3);
  scene.add(rimLight);

  const globeGroup = new THREE.Group();
  scene.add(globeGroup);

  const earthTexture = new THREE.CanvasTexture(buildProceduralEarthCanvas());
  earthTexture.colorSpace = THREE.SRGBColorSpace;
  earthTexture.anisotropy = 4;

  const earthMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 56, 42),
    new THREE.MeshPhongMaterial({
      map: earthTexture,
      specular: new THREE.Color(0x1e3a5f),
      shininess: 16,
    })
  );
  globeGroup.add(earthMesh);

  const atmoMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1.045, 48, 36),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.08,
      side: THREE.BackSide,
      depthWrite: false,
    })
  );
  globeGroup.add(atmoMesh);

  const ringPts = [];
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(a) * 1.12, 0, Math.sin(a) * 1.12));
  }
  const eqRing = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(ringPts),
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.12 })
  );
  globeGroup.add(eqRing);

  // Interactive Port Pins & Precomputed Normals
  const pinGroup = new THREE.Group();
  globeGroup.add(pinGroup);
  const clickablePins = [];
  const pinMeta = [];

  for (const port of Object.values(MARITIME_PORTS)) {
    const pos = latLonToVec3(port.lat, port.lon, 1.015);
    const dir = pos.clone().normalize();
    const isChokepoint = port.role === "chokepoint";
    const baseColor = isChokepoint ? 0xf59e0b : port.role === "origin" ? 0x10b981 : port.role === "waypoint" ? 0xf59e0b : 0x38bdf8;

    const pinMesh = new THREE.Mesh(
      new THREE.SphereGeometry(isChokepoint ? 0.022 : 0.019, 14, 14),
      new THREE.MeshBasicMaterial({ color: baseColor })
    );
    pinMesh.position.copy(pos);
    pinMesh.userData = { portCode: port.code };
    pinGroup.add(pinMesh);
    clickablePins.push(pinMesh);

    const halo = new THREE.Mesh(
      new THREE.RingGeometry(0.026, 0.036, 24),
      new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: isChokepoint ? 0.85 : 0.5,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    halo.position.copy(pos.clone().multiplyScalar(1.003));
    halo.lookAt(pos.clone().multiplyScalar(2));
    pinGroup.add(halo);

    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = `three-port-pill ${isChokepoint ? "is-warn" : ""}`;
    pill.textContent = port.code;
    pill.title = `${port.name} (${port.city})`;
    pill.setAttribute("aria-label", `Select ${port.name}`);
    pill.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    pill.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (onSelectPort) onSelectPort(port);
    });
    labelLayer.appendChild(pill);

    pinMeta.push({ port, pos, dir, pinMesh, halo, pill, priority: 0 });
  }

  const routeGroup = new THREE.Group();
  globeGroup.add(routeGroup);

  let activeCurve = null;
  let vesselGroup = null;
  let vesselT = 0.28;
  const reduced = prefersReducedMotion();
  let autoPaused = reduced;
  let pointerInside = false;
  let disposed = false;
  let rafId = 0;
  let resizeRafId = 0;

  const camState = {
    lat: savedGlobeCamera.lat,
    lon: savedGlobeCamera.lon,
    dist: savedGlobeCamera.dist,
    targetLat: activeCorridor.focusLat,
    targetLon: activeCorridor.focusLon,
    targetDist: savedGlobeCamera.dist,
  };

  function getTargetFocus(cor, mode) {
    return mode === "reroute"
      ? { lat: cor.rerouteFocusLat ?? cor.focusLat, lon: cor.rerouteFocusLon ?? cor.focusLon }
      : { lat: cor.focusLat, lon: cor.focusLon };
  }

  function rebuildRoutes(nextOrigin, nextDest, nextMode, nextRisk, flyTo = false) {
    if (nextOrigin !== undefined) originStr = nextOrigin;
    if (nextDest !== undefined) destStr = nextDest;
    routeMode = nextMode === "reroute" ? "reroute" : "primary";
    riskLevel = String(nextRisk || "MODERATE").toUpperCase();
    activeCorridor = resolveActiveCorridor(originStr, destStr);
    const cor = activeCorridor;
    const isReroute = routeMode === "reroute";

    while (routeGroup.children.length) {
      const child = routeGroup.children[routeGroup.children.length - 1];
      routeGroup.remove(child);
      disposeObject3D(child);
    }

    const primaryCurve = buildRouteCurve(cor.primaryWaypoints, 1.015, 0.055);
    const rerouteCurve = buildRouteCurve(cor.rerouteWaypoints, 1.015, 0.07);

    const primaryTube = new THREE.Mesh(
      new THREE.TubeGeometry(primaryCurve, 84, isReroute ? 0.0045 : 0.009, 8, false),
      new THREE.MeshBasicMaterial({
        color: isReroute ? 0x64748b : 0x38bdf8,
        transparent: true,
        opacity: isReroute ? 0.42 : 0.96,
      })
    );
    routeGroup.add(primaryTube);

    const rerouteTube = new THREE.Mesh(
      new THREE.TubeGeometry(rerouteCurve, 84, isReroute ? 0.0095 : 0.0045, 8, false),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: isReroute ? 0.96 : 0.42,
      })
    );
    routeGroup.add(rerouteTube);

    const isHighRisk = riskLevel === "CRITICAL" || riskLevel === "HIGH";
    for (const pm of pinMeta) {
      const isEndpoint = pm.port.code === cor.origin || pm.port.code === cor.dest;
      const isChoke = pm.port.code === "SUEZ" || pm.port.code === "CAPE";
      pm.priority = isEndpoint ? 3 : isChoke ? 2 : 1;
      pm.pill.classList.toggle("is-active", isEndpoint);
      pm.pill.classList.toggle("is-muted", !isEndpoint && !isChoke);
      if (pm.port.code === "SUEZ") {
        const alertColor = isHighRisk ? 0xef4444 : 0xf59e0b;
        pm.pinMesh.material.color.setHex(alertColor);
        pm.halo.material.color.setHex(alertColor);
        pm.pill.classList.toggle("is-danger", isHighRisk);
        pm.pill.classList.toggle("is-warn", !isHighRisk);
      }
    }

    vesselGroup = new THREE.Group();
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(0.022, 0.012, 0.056),
      new THREE.MeshPhongMaterial({
        color: 0xf8fafc,
        emissive: isReroute ? 0xd97706 : 0x0066e5,
        emissiveIntensity: 0.55,
      })
    );
    const cargoBlock = new THREE.Mesh(
      new THREE.BoxGeometry(0.016, 0.012, 0.032),
      new THREE.MeshBasicMaterial({ color: isReroute ? 0xf59e0b : 0x38bdf8 })
    );
    cargoBlock.position.set(0, 0.01, -0.003);
    vesselGroup.add(hull, cargoBlock);
    routeGroup.add(vesselGroup);

    activeCurve = isReroute ? rerouteCurve : primaryCurve;

    if (flyTo) {
      const f = getTargetFocus(cor, routeMode);
      camState.targetLat = f.lat;
      camState.targetLon = f.lon;
    }
    requestSingleRender();
  }

  // Projection & Screen-Space Label De-Collision
  const projVec = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  const tangentLook = new THREE.Vector3();
  const sortedPins = [...pinMeta];

  function renderFrame(now, dt) {
    const focusInside = containerEl.contains(document.activeElement);
    if (!isDragging && !autoPaused && !pointerInside && !focusInside) {
      camState.targetLon = ((camState.targetLon + dt * 1.4 + 540) % 360) - 180;
    }

    const ease = reduced ? 1 : Math.min(1, dt * 6.5);
    camState.lat += (camState.targetLat - camState.lat) * ease;
    camState.lon += shortestLonDelta(camState.lon, camState.targetLon) * ease;
    camState.dist += (camState.targetDist - camState.dist) * ease;

    savedGlobeCamera.lat = camState.lat;
    savedGlobeCamera.lon = camState.lon;
    savedGlobeCamera.dist = camState.dist;

    camera.position.copy(latLonToVec3(camState.lat, camState.lon, camState.dist));
    camera.lookAt(0, 0, 0);

    if (activeCurve && vesselGroup) {
      if (!autoPaused) vesselT = (vesselT + dt * 0.065) % 1;
      const p = activeCurve.getPointAt(vesselT);
      const tangent = activeCurve.getTangentAt(vesselT);
      tangentLook.copy(p).addScaledVector(tangent, 0.08);
      vesselGroup.position.copy(p);
      vesselGroup.up.copy(p).normalize();
      vesselGroup.lookAt(tangentLook);
    }

    const pulse = autoPaused ? 1 : 1 + Math.sin(now * 0.004) * 0.22;
    camDir.copy(camera.position).normalize();

    // Sort active endpoints first, then chokepoints, then inactive ports so active pins NEVER get covered
    sortedPins.sort((a, b) => b.priority - a.priority);
    const placedBoxes = [];
    const padX = viewW < 420 ? 34 : 42;
    const padTop = viewW < 420 ? 54 : 52;
    const padBottom = viewW < 420 ? 56 : 52;

    for (const pm of sortedPins) {
      pm.halo.scale.set(pulse, pulse, 1);
      const dot = pm.dir.dot(camDir);
      let visible = false;
      if (dot > 0.24) {
        projVec.copy(pm.pos).project(camera);
        const x = (projVec.x * 0.5 + 0.5) * viewW;
        const y = (-projVec.y * 0.5 + 0.5) * viewH;
        const inSafeZone = x >= padX && x <= viewW - padX && y >= padTop && y <= viewH - padBottom;
        const collides = placedBoxes.some((b) => Math.abs(x - b.x) < 56 && Math.abs(y - b.y) < 26);

        // Always keep active endpoints visible when on front hemisphere; tuck colliding secondary labels cleanly
        if ((pm.priority === 3 && x >= 24 && x <= viewW - 24 && y >= 18 && y <= viewH - 28) || (inSafeZone && !collides)) {
          visible = true;
          placedBoxes.push({ x, y });
          // If a northern port like Rotterdam sits near the top HUD bar, flip its pill below the pin cleanly
          const flipBelow = y < (viewW < 420 ? 72 : 58);
          pm.pill.style.transform = flipBelow
            ? `translate(-50%, 38%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
            : `translate(-50%, -135%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        }
      }
      pm.pill.classList.toggle("is-hidden", !visible);
      pm.pill.tabIndex = visible ? 0 : -1;
    }

    renderer.render(scene, camera);
  }

  let singleRenderPending = false;
  function requestSingleRender() {
    if (disposed || !reduced || singleRenderPending) return;
    singleRenderPending = true;
    rafId = requestAnimationFrame((now) => {
      singleRenderPending = false;
      if (!disposed) renderFrame(now, 0.016);
    });
  }

  // Pointer Drag Orbit + Raycast Click on 3D Port Pins (Primary Pointer Only, Safe Release)
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let activePointerId = null;
  let isDragging = false;
  let dragDistance = 0;
  let lastX = 0;
  let lastY = 0;

  const onPointerDown = (e) => {
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    activePointerId = e.pointerId;
    isDragging = true;
    dragDistance = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    try {
      renderer.domElement.setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic/unsupported capture is non-fatal.
    }
    renderer.domElement.style.cursor = "grabbing";
  };

  const onPointerMove = (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    dragDistance += Math.hypot(dx, dy);
    camState.targetLon = ((camState.targetLon - dx * 0.34 + 540) % 360) - 180;
    camState.targetLat = THREE.MathUtils.clamp(camState.targetLat + dy * 0.28, -68, 72);
    requestSingleRender();
  };

  const endDrag = (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return false;
    isDragging = false;
    activePointerId = null;
    if (renderer.domElement.hasPointerCapture?.(e.pointerId)) {
      renderer.domElement.releasePointerCapture(e.pointerId);
    }
    renderer.domElement.style.cursor = "grab";
    return true;
  };

  const onPointerUp = (e) => {
    if (!endDrag(e)) return;
    if (dragDistance < 6 && onSelectPort) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(clickablePins, false);
      if (hits.length > 0) {
        const code = hits[0].object.userData?.portCode;
        if (code && MARITIME_PORTS[code]) onSelectPort(MARITIME_PORTS[code]);
      }
    }
  };

  const onPointerCancel = (e) => {
    endDrag(e);
  };

  const onPointerEnter = () => { pointerInside = true; };
  const onPointerLeave = () => { pointerInside = false; };

  const onKeyDown = (e) => {
    const step = 10;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      camState.targetLon = ((camState.targetLon - step + 540) % 360) - 180;
      requestSingleRender();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      camState.targetLon = ((camState.targetLon + step + 540) % 360) - 180;
      requestSingleRender();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      camState.targetLat = THREE.MathUtils.clamp(camState.targetLat + step, -68, 72);
      requestSingleRender();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      camState.targetLat = THREE.MathUtils.clamp(camState.targetLat - step, -68, 72);
      requestSingleRender();
    }
  };

  const onContextLost = (e) => {
    e.preventDefault();
    disposed = true;
    cancelAnimationFrame(rafId);
    cancelAnimationFrame(resizeRafId);
    resizeObserver.disconnect();
    renderGlobeFallback(containerEl, activeCorridor, routeMode, "Graphics context paused by browser.");
  };

  renderer.domElement.style.cursor = "grab";
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerup", onPointerUp);
  renderer.domElement.addEventListener("pointercancel", onPointerCancel);
  renderer.domElement.addEventListener("webglcontextlost", onContextLost);
  containerEl.addEventListener("pointerenter", onPointerEnter);
  containerEl.addEventListener("pointerleave", onPointerLeave);
  containerEl.addEventListener("keydown", onKeyDown);

  // Coalesced async ResizeObserver — eliminates Chromium ResizeObserver loop warnings
  const resizeObserver = new ResizeObserver(() => {
    if (disposed || resizeRafId) return;
    resizeRafId = requestAnimationFrame(() => {
      resizeRafId = 0;
      if (disposed) return;
      const w = containerEl.clientWidth;
      const h = containerEl.clientHeight;
      if (w < 40 || h < 40) return;
      viewW = w;
      viewH = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      requestSingleRender();
    });
  });
  resizeObserver.observe(containerEl);

  rebuildRoutes(originStr, destStr, routeMode, riskLevel, true);

  let lastTime = performance.now();
  function tick(now) {
    if (disposed || reduced) return;
    rafId = requestAnimationFrame(tick);
    if (document.hidden) {
      lastTime = now;
      return;
    }
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    renderFrame(now, dt);
  }

  if (reduced) {
    renderFrame(performance.now(), 0.016);
  } else {
    rafId = requestAnimationFrame(tick);
  }

  const handle = {
    update(nextOpts = {}) {
      rebuildRoutes(
        nextOpts.originPort,
        nextOpts.destPort,
        nextOpts.routeMode ?? routeMode,
        nextOpts.riskLevel ?? riskLevel,
        Boolean(nextOpts.flyTo)
      );
    },
    zoom(delta) {
      camState.targetDist = THREE.MathUtils.clamp(camState.targetDist + delta, 2.25, 4.3);
      requestSingleRender();
    },
    resetView() {
      const f = getTargetFocus(activeCorridor, routeMode);
      camState.targetLat = f.lat;
      camState.targetLon = f.lon;
      camState.targetDist = 3.15;
      requestSingleRender();
    },
    togglePause() {
      autoPaused = !autoPaused;
      return autoPaused;
    },
    isPaused() {
      return autoPaused;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(resizeRafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerCancel);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      containerEl.removeEventListener("pointerenter", onPointerEnter);
      containerEl.removeEventListener("pointerleave", onPointerLeave);
      containerEl.removeEventListener("keydown", onKeyDown);
      disposeObject3D(scene);
      releaseRenderer(renderer);
      if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
      if (labelLayer.parentNode) labelLayer.parentNode.removeChild(labelLayer);
      activeHandles.delete(handle);
      if (activeGlobeHandle === handle) activeGlobeHandle = null;
    },
  };

  activeHandles.add(handle);
  activeGlobeHandle = handle;
  return handle;
}

export function updateActiveMaritimeGlobe(options) {
  if (activeGlobeHandle) activeGlobeHandle.update(options);
}

export function controlActiveMaritimeGlobe(action) {
  if (!activeGlobeHandle) return null;
  if (action === "zoom-in") activeGlobeHandle.zoom(-0.35);
  else if (action === "zoom-out") activeGlobeHandle.zoom(0.35);
  else if (action === "reset") activeGlobeHandle.resetView();
  else if (action === "toggle-pause") return activeGlobeHandle.togglePause();
  return null;
}

// ---------------------------------------------------------------------------
// SCENE 2: Interactive 3D 40ft ISO Container & SOLAS VGM Cargo Twin (`/tracker`)
// ---------------------------------------------------------------------------

function renderContainerFallback(containerEl, spec, reason) {
  const diffKg = Math.abs(spec.plGrossKg - spec.blGrossKg);
  containerEl.innerHTML = `
    <div class="w-full h-full flex flex-col items-center justify-center p-5 text-center bg-ocean-deep text-white space-y-2">
      <div class="px-2.5 py-1 rounded bg-white/10 font-mono text-[11px] text-sky-300">40' HC ISO CONTAINER</div>
      <p class="font-display font-bold text-sm">${spec.packages} ISPM-15 Crates · ${spec.plGrossKg.toLocaleString("en-US")} kg Packing List</p>
      <p class="text-xs ${diffKg > 0.5 ? "text-amber-300" : "text-emerald-300"}">
        ${reason || (diffKg > 0.5 ? `SOLAS VGM Variance: ${diffKg.toFixed(1)} kg vs B/L (${spec.blGrossKg.toLocaleString("en-US")} kg)` : "SOLAS VGM & B/L Gross Weight Verified")}
      </p>
    </div>`;
}

export function mountContainerTwin(containerEl, options = {}) {
  if (!containerEl) return null;
  if (activeContainerHandle) {
    activeContainerHandle.dispose();
    activeContainerHandle = null;
  }

  let viewMode = options.viewMode || "xray";
  let spec = {
    packages: Math.max(1, Math.round(safeFiniteNumber(options.packages, 30))),
    plGrossKg: safeFiniteNumber(options.plGrossKg, 0),
    blGrossKg: safeFiniteNumber(options.blGrossKg, 0),
    weightMismatch: Boolean(options.weightMismatch),
    packageMismatch: Boolean(options.packageMismatch),
    rfidSealed: Boolean(options.rfidSealed),
    docsClean: Boolean(options.docsClean),
  };

  containerEl.innerHTML = "";
  let renderer;
  let viewW;
  let viewH;
  try {
    ({ renderer, width: viewW, height: viewH } = createSafeRenderer(
      containerEl,
      "Interactive 3D 40-foot ISO shipping container displaying stacked cargo crates, RFID E-seal status, and SOLAS VGM gross weight parity"
    ));
  } catch (err) {
    console.warn("ClearPort 3D Container WebGL init failed:", err);
    renderContainerFallback(containerEl, spec);
    return null;
  }

  containerEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, viewW / viewH, 0.1, 50);

  scene.add(new THREE.AmbientLight(0xe2e8f0, 1.35));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
  keyLight.position.set(5, 7, 5);
  scene.add(keyLight);
  const fillLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
  fillLight.position.set(-5, 3, -4);
  scene.add(fillLight);

  const grid = new THREE.GridHelper(8, 16, 0x1e3a5f, 0x0f294a);
  grid.position.y = -0.92;
  scene.add(grid);

  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const L = 4.4;
  const H = 1.55;
  const W = 1.52;

  const floorMesh = new THREE.Mesh(
    new THREE.BoxGeometry(L, 0.1, W),
    new THREE.MeshPhongMaterial({ color: 0x1e293b, shininess: 20 })
  );
  floorMesh.position.y = -H / 2 - 0.05;
  rootGroup.add(floorMesh);

  const frameMat = new THREE.MeshPhongMaterial({ color: 0x0f3b70, shininess: 35 });
  const postGeo = new THREE.BoxGeometry(0.09, H + 0.08, 0.09);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, frameMat);
      post.position.set(sx * (L / 2 - 0.045), 0, sz * (W / 2 - 0.045));
      rootGroup.add(post);
    }
  }
  const topRailGeo = new THREE.BoxGeometry(L, 0.08, 0.08);
  for (const sz of [-1, 1]) {
    const rail = new THREE.Mesh(topRailGeo, frameMat);
    rail.position.set(0, H / 2, sz * (W / 2 - 0.04));
    rootGroup.add(rail);
  }
  const endRailGeo = new THREE.BoxGeometry(0.08, 0.08, W);
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(endRailGeo, frameMat);
    rail.position.set(sx * (L / 2 - 0.04), H / 2, 0);
    rootGroup.add(rail);
  }

  const shellGroup = new THREE.Group();
  rootGroup.add(shellGroup);

  const shellMat = new THREE.MeshPhongMaterial({
    color: 0x0052b8,
    transparent: true,
    opacity: 0.22,
    shininess: 40,
    depthWrite: false,
  });

  const sideWallGeo = new THREE.BoxGeometry(L - 0.14, H - 0.1, 0.04);
  const frontWall = new THREE.Mesh(sideWallGeo, shellMat);
  frontWall.position.set(0, 0, W / 2 - 0.02);
  const backWall = new THREE.Mesh(sideWallGeo, shellMat);
  backWall.position.set(0, 0, -W / 2 + 0.02);
  const roofPanel = new THREE.Mesh(new THREE.BoxGeometry(L - 0.14, 0.04, W - 0.14), shellMat);
  roofPanel.position.set(0, H / 2 - 0.02, 0);
  const closedEndWall = new THREE.Mesh(new THREE.BoxGeometry(0.04, H - 0.1, W - 0.14), shellMat);
  closedEndWall.position.set(-L / 2 + 0.02, 0, 0);
  shellGroup.add(frontWall, backWall, roofPanel, closedEndWall);

  const ribMat = new THREE.MeshPhongMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
  });
  const ribGeo = new THREE.BoxGeometry(0.035, H - 0.14, 0.06);
  for (let i = -8; i <= 8; i++) {
    const r1 = new THREE.Mesh(ribGeo, ribMat);
    r1.position.set(i * 0.24, 0, W / 2);
    const r2 = new THREE.Mesh(ribGeo, ribMat);
    r2.position.set(i * 0.24, 0, -W / 2);
    shellGroup.add(r1, r2);
  }

  const leftDoorPivot = new THREE.Group();
  leftDoorPivot.position.set(L / 2 - 0.02, 0, -W / 2 + 0.05);
  const rightDoorPivot = new THREE.Group();
  rightDoorPivot.position.set(L / 2 - 0.02, 0, W / 2 - 0.05);

  const doorMat = new THREE.MeshPhongMaterial({ color: 0x0a2e5c, shininess: 35 });
  const doorGeo = new THREE.BoxGeometry(0.05, H - 0.1, W / 2 - 0.07);
  const leftDoorMesh = new THREE.Mesh(doorGeo, doorMat);
  leftDoorMesh.position.set(0, 0, (W / 2 - 0.07) / 2);
  const rightDoorMesh = new THREE.Mesh(doorGeo, doorMat);
  rightDoorMesh.position.set(0, 0, -(W / 2 - 0.07) / 2);
  leftDoorPivot.add(leftDoorMesh);
  rightDoorPivot.add(rightDoorMesh);
  rootGroup.add(leftDoorPivot, rightDoorPivot);

  const sealMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const sealBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 16), sealMat);
  sealBeacon.position.set(L / 2 + 0.06, -0.08, 0);
  const sealRing = new THREE.Mesh(
    new THREE.RingGeometry(0.11, 0.15, 24),
    new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.75, side: THREE.DoubleSide })
  );
  sealRing.position.copy(sealBeacon.position);
  sealRing.rotation.y = Math.PI / 2;
  rootGroup.add(sealBeacon, sealRing);

  // Hoisted shared cargo geometries & materials — zero per-click GPU leaks!
  const crateW = 0.56;
  const crateH = 0.36;
  const crateD = 0.56;
  const sharedCrateGeo = new THREE.BoxGeometry(crateW, crateH, crateD);
  const sharedStrapGeo = new THREE.BoxGeometry(crateW + 0.015, 0.04, crateD + 0.015);
  const sharedPalletMat = new THREE.MeshPhongMaterial({ color: 0xd4a36a, shininess: 14 });
  const sharedStrapMat = new THREE.MeshBasicMaterial({ color: 0x0a2540 });
  const sharedOkMat = new THREE.MeshPhongMaterial({ color: 0x10b981, emissive: 0x047857, emissiveIntensity: 0.25 });
  const sharedWeightAlertMat = new THREE.MeshPhongMaterial({
    color: 0xef4444,
    emissive: 0xb91c1c,
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 0.92,
  });
  const sharedPkgAlertMat = new THREE.MeshPhongMaterial({
    color: 0xf59e0b,
    emissive: 0xb45309,
    emissiveIntensity: 0.35,
    transparent: true,
    opacity: 0.92,
  });
  const sharedCargoGeos = new Set([sharedCrateGeo, sharedStrapGeo]);
  const sharedCargoMats = new Set([sharedPalletMat, sharedStrapMat, sharedOkMat, sharedWeightAlertMat, sharedPkgAlertMat]);

  const cargoGroup = new THREE.Group();
  rootGroup.add(cargoGroup);

  let alertMeshes = [];
  const reduced = prefersReducedMotion();
  let autoPaused = reduced;
  let pointerInside = false;
  let disposed = false;
  let rafId = 0;
  let resizeRafId = 0;

  function rebuildCargoAndState(nextSpec, nextMode) {
    if (nextSpec) spec = { ...spec, ...nextSpec };
    if (nextMode) viewMode = nextMode;

    while (cargoGroup.children.length) {
      cargoGroup.remove(cargoGroup.children[cargoGroup.children.length - 1]);
    }
    alertMeshes = [];

    const totalCrates = Math.max(4, Math.min(36, Math.round(spec.packages || 30)));
    const cols = 6;
    const rows = 2;
    const layers = Math.min(3, Math.max(1, Math.ceil(totalCrates / (cols * rows))));
    const hasWeightDiff = spec.weightMismatch || Math.abs(spec.plGrossKg - spec.blGrossKg) > 0.5;
    sharedWeightAlertMat.emissiveIntensity = viewMode === "vgm" ? 0.58 : 0.3;

    let placed = 0;
    for (let y = 0; y < layers && placed < totalCrates; y++) {
      for (let x = 0; x < cols && placed < totalCrates; x++) {
        for (let z = 0; z < rows && placed < totalCrates; z++) {
          placed++;
          const isWeightAlert = hasWeightDiff && placed >= totalCrates - 1;
          const isPkgAlert = !isWeightAlert && spec.packageMismatch && placed === totalCrates - 2;
          const mat = isWeightAlert
            ? sharedWeightAlertMat
            : isPkgAlert
            ? sharedPkgAlertMat
            : spec.docsClean
            ? sharedOkMat
            : sharedPalletMat;

          const mesh = new THREE.Mesh(sharedCrateGeo, mat);
          mesh.position.set(
            -L / 2 + 0.52 + x * 0.65,
            -H / 2 + 0.21 + y * 0.42,
            z === 0 ? -0.34 : 0.34
          );
          cargoGroup.add(mesh);

          if (!isWeightAlert && !isPkgAlert) {
            const strap = new THREE.Mesh(sharedStrapGeo, sharedStrapMat);
            strap.position.copy(mesh.position);
            cargoGroup.add(strap);
          } else {
            alertMeshes.push(mesh);
          }
        }
      }
    }

    const isSolid = viewMode === "solid";
    const accentHex = spec.docsClean ? 0x047857 : hasWeightDiff ? 0xd97706 : 0x0066e5;
    shellMat.color.setHex(isSolid ? (spec.docsClean ? 0x065f46 : 0x0a3466) : accentHex);
    shellMat.opacity = isSolid ? 0.94 : viewMode === "vgm" ? 0.14 : 0.24;
    shellMat.depthWrite = isSolid;
    shellMat.needsUpdate = true;
    ribMat.opacity = isSolid ? 0.65 : 0.25;
    ribMat.color.setHex(spec.docsClean ? 0x34d399 : 0x38bdf8);

    const sealColor = spec.rfidSealed ? 0x10b981 : 0xf59e0b;
    sealMat.color.setHex(sealColor);
    sealRing.material.color.setHex(sealColor);
    sealBeacon.visible = isSolid;
    sealRing.visible = isSolid;
    requestSingleRender();
  }

  const orbit = {
    theta: savedContainerCamera.theta,
    phi: savedContainerCamera.phi,
    radius: savedContainerCamera.radius,
    targetTheta: savedContainerCamera.theta,
    targetPhi: savedContainerCamera.phi,
    targetRadius: savedContainerCamera.radius,
  };

  function renderFrame(now, dt) {
    const focusInside = containerEl.contains(document.activeElement);
    if (!isDragging && !autoPaused && !pointerInside && !focusInside) {
      orbit.targetTheta += dt * 0.14;
    }

    const ease = reduced ? 1 : Math.min(1, dt * 7);
    orbit.theta += (orbit.targetTheta - orbit.theta) * ease;
    orbit.phi += (orbit.targetPhi - orbit.phi) * ease;
    orbit.radius += (orbit.targetRadius - orbit.radius) * ease;

    savedContainerCamera.theta = orbit.theta;
    savedContainerCamera.phi = orbit.phi;
    savedContainerCamera.radius = orbit.radius;

    camera.position.set(
      orbit.radius * Math.sin(orbit.phi) * Math.sin(orbit.theta),
      orbit.radius * Math.cos(orbit.phi) + 0.18,
      orbit.radius * Math.sin(orbit.phi) * Math.cos(orbit.theta)
    );
    camera.lookAt(0, -0.05, 0);

    const targetDoorAngle = viewMode === "solid" ? 0 : 1.75;
    leftDoorPivot.rotation.y += (targetDoorAngle - leftDoorPivot.rotation.y) * ease;
    rightDoorPivot.rotation.y += (-targetDoorAngle - rightDoorPivot.rotation.y) * ease;

    const s = autoPaused ? 1 : 1 + Math.sin(now * 0.005) * 0.08;
    sealRing.scale.set(s * 1.12, s * 1.12, 1);
    for (const m of alertMeshes) {
      m.scale.set(1, s, 1);
    }

    renderer.render(scene, camera);
  }

  let singleRenderPending = false;
  function requestSingleRender() {
    if (disposed || !reduced || singleRenderPending) return;
    singleRenderPending = true;
    rafId = requestAnimationFrame((now) => {
      singleRenderPending = false;
      if (!disposed) renderFrame(now, 0.016);
    });
  }

  let activePointerId = null;
  let isDragging = false;
  let lastX = 0;
  let lastY = 0;

  const onPointerDown = (e) => {
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    activePointerId = e.pointerId;
    isDragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    try {
      renderer.domElement.setPointerCapture?.(e.pointerId);
    } catch {
      // Non-fatal fallback.
    }
    renderer.domElement.style.cursor = "grabbing";
  };

  const onPointerMove = (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    orbit.targetTheta -= dx * 0.011;
    orbit.targetPhi = THREE.MathUtils.clamp(orbit.targetPhi - dy * 0.009, 0.45, 1.48);
    requestSingleRender();
  };

  const onPointerEnd = (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    isDragging = false;
    activePointerId = null;
    if (renderer.domElement.hasPointerCapture?.(e.pointerId)) {
      renderer.domElement.releasePointerCapture(e.pointerId);
    }
    renderer.domElement.style.cursor = "grab";
  };

  const onPointerEnter = () => { pointerInside = true; };
  const onPointerLeave = () => { pointerInside = false; };

  const onKeyDown = (e) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      orbit.targetTheta -= 0.2;
      requestSingleRender();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      orbit.targetTheta += 0.2;
      requestSingleRender();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      orbit.targetPhi = THREE.MathUtils.clamp(orbit.targetPhi - 0.14, 0.45, 1.48);
      requestSingleRender();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      orbit.targetPhi = THREE.MathUtils.clamp(orbit.targetPhi + 0.14, 0.45, 1.48);
      requestSingleRender();
    }
  };

  const onContextLost = (e) => {
    e.preventDefault();
    disposed = true;
    cancelAnimationFrame(rafId);
    cancelAnimationFrame(resizeRafId);
    resizeObserver.disconnect();
    renderContainerFallback(containerEl, spec, "Graphics context paused by browser.");
  };

  renderer.domElement.style.cursor = "grab";
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerup", onPointerEnd);
  renderer.domElement.addEventListener("pointercancel", onPointerEnd);
  renderer.domElement.addEventListener("webglcontextlost", onContextLost);
  containerEl.addEventListener("pointerenter", onPointerEnter);
  containerEl.addEventListener("pointerleave", onPointerLeave);
  containerEl.addEventListener("keydown", onKeyDown);

  const resizeObserver = new ResizeObserver(() => {
    if (disposed || resizeRafId) return;
    resizeRafId = requestAnimationFrame(() => {
      resizeRafId = 0;
      if (disposed) return;
      const w = containerEl.clientWidth;
      const h = containerEl.clientHeight;
      if (w < 40 || h < 40) return;
      viewW = w;
      viewH = h;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      requestSingleRender();
    });
  });
  resizeObserver.observe(containerEl);

  rebuildCargoAndState(spec, viewMode);

  let lastTime = performance.now();
  function tick(now) {
    if (disposed || reduced) return;
    rafId = requestAnimationFrame(tick);
    if (document.hidden) {
      lastTime = now;
      return;
    }
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    renderFrame(now, dt);
  }

  if (reduced) {
    renderFrame(performance.now(), 0.016);
  } else {
    rafId = requestAnimationFrame(tick);
  }

  const handle = {
    update(nextOpts = {}) {
      rebuildCargoAndState(nextOpts, nextOpts.viewMode || viewMode);
    },
    setMode(mode) {
      rebuildCargoAndState(null, mode);
    },
    resetView() {
      orbit.targetTheta = 0.68;
      orbit.targetPhi = 1.12;
      orbit.targetRadius = 6.4;
      requestSingleRender();
    },
    togglePause() {
      autoPaused = !autoPaused;
      return autoPaused;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(rafId);
      cancelAnimationFrame(resizeRafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerEnd);
      renderer.domElement.removeEventListener("pointercancel", onPointerEnd);
      renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
      containerEl.removeEventListener("pointerenter", onPointerEnter);
      containerEl.removeEventListener("pointerleave", onPointerLeave);
      containerEl.removeEventListener("keydown", onKeyDown);
      disposeObject3D(scene, sharedCargoGeos, sharedCargoMats);
      for (const g of sharedCargoGeos) g.dispose();
      const seenMats = new Set();
      for (const m of sharedCargoMats) disposeMaterial(m, seenMats);
      releaseRenderer(renderer);
      if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
      activeHandles.delete(handle);
      if (activeContainerHandle === handle) activeContainerHandle = null;
    },
  };

  activeHandles.add(handle);
  activeContainerHandle = handle;
  return handle;
}

export function updateActiveContainerTwin(options) {
  if (activeContainerHandle) activeContainerHandle.update(options);
}

export function controlActiveContainerTwin(action, mode) {
  if (!activeContainerHandle) return null;
  if (action === "mode" && mode) activeContainerHandle.setMode(mode);
  else if (action === "reset") activeContainerHandle.resetView();
  else if (action === "toggle-pause") return activeContainerHandle.togglePause();
  return null;
}
