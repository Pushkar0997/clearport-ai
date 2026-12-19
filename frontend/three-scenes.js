/**
 * ClearPort — Cinema-Grade Sci-Fi Three.js Maritime Command Scenes (Dynamically Lazy-Loaded)
 *
 * Built on locally vendored Three.js r160 (`/vendor/three.module.min.js`) with zero external CDN
 * dependencies, custom GLSL Fresnel atmospheric shaders, procedural 2048x1024 night-telemetry Earth
 * & specular ocean textures, multi-shipment orbital fleet overlay, holographic CAD 40ft ISO 45G1
 * container digital twin with volumetric laser SOLAS VGM scanner, strict GPU disposal
 * (`forceContextLoss` + `dispose`), `webglcontextlost` recovery, coalesced ResizeObserver updates,
 * on-demand reduced-motion rendering, keyboard/pause a11y, and automatic HTML fallback:
 *
 * 1. `mountMaritimeGlobe`  — Sci-Fi Orbital Maritime & Fleet Command Globe (`/tracker` & `/ports`).
 * 2. `mountContainerTwin`  — Holographic CAD 40ft ISO Container & Laser VGM Twin (`/tracker`).
 */

import * as THREE from "/vendor/three.module.min.js";
import { MARITIME_PORTS, resolveActiveCorridor } from "/corridors.js";

// ---------------------------------------------------------------------------
// Shared Lifecycle Registry & Persistent Camera State
// ---------------------------------------------------------------------------

const activeHandles = new Set();
let activeGlobeHandle = null;
let activeContainerHandle = null;

const savedGlobeCamera = { lat: 21, lon: 42, dist: 2.95 };
const savedContainerCamera = { theta: 0.62, phi: 1.08, radius: 5.85 };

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
  const width = Math.max(240, containerEl.clientWidth || 640);
  const height = Math.max(220, containerEl.clientHeight || 420);
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: "default",
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.domElement.style.width = "100%";
  renderer.domElement.style.height = "100%";
  renderer.domElement.style.display = "block";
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
// High-Resolution Procedural Night-Telemetry Earth & Specular Ocean Maps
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
  // Europe (refined Western/North Sea & Mediterranean)
  [[-9, 37], [-9, 43], [-2, 43], [-5, 48], [2, 51], [4.5, 52], [6.5, 53.5], [9.8, 54.2], [11, 58], [5, 61], [15, 68], [28, 71], [40, 67], [32, 60], [21, 60], [20, 55], [14, 54], [28, 46], [29, 41], [23, 37], [18, 40], [14, 45], [8, 44], [3, 42], [-5, 36]],
  // UK & Ireland
  [[-6, 50], [2, 51], [1, 55], [-3, 58], [-6, 57], [-5, 52]],
  [[-10, 52], [-6, 52], [-6, 55], [-9, 55]],
  // Africa
  [[-17, 15], [-13, 28], [-6, 36], [10, 37], [12, 33], [25, 32], [32.5, 31], [34, 27], [39, 19], [43, 12], [51, 11], [42, -1], [40, -11], [35, -24], [28, -33], [19, -34.8], [15, -26], [12, -15], [9, -2], [9, 4], [-5, 5], [-15, 11]],
  // Madagascar
  [[44, -25], [47, -25], [50, -13], [47, -14], [44, -20]],
  // Arabia & Middle East
  [[35, 31], [40, 37], [48, 30], [56, 26], [59, 22], [52, 16], [43.5, 12.6], [39, 21], [35, 29]],
  // Eurasia / India / SE Asia (refined Indian coastline)
  [[36, 37], [42, 42], [48, 46], [40, 66], [68, 71], [104, 75], [138, 72], [170, 66], [162, 55], [141, 52], [132, 42], [129, 35], [122, 39], [122, 31], [120, 23], [109, 20], [109, 12], [103.8, 1.3], [100, 6], [98, 15], [94, 16], [90, 22], [86, 20], [82.5, 16.5], [80.3, 13], [77.5, 8.1], [74.8, 13], [72.9, 19], [69.7, 22.8], [67, 25], [57, 26], [48, 30], [38, 37]],
  // Sri Lanka
  [[79.8, 9.6], [81.8, 7.6], [80.6, 5.9], [79.8, 7.2]],
  // Japan
  [[130, 31], [135, 34], [141, 36], [145, 43], [140, 44], [136, 37], [131, 34]],
  // Indonesia & Philippines
  [[95, 5], [100, 1], [105, -6], [102, -4], [97, 2]],
  [[105, -6], [114, -8], [114, -7], [106, -6]],
  [[109, 1], [117, 6], [118, -3], [111, -3]],
  [[120, 18], [123, 14], [126, 7], [122, 8], [119, 15]],
  // Australia & New Zealand
  [[114, -22], [122, -17], [131, -12], [142, -11], [149, -20], [153, -28], [150, -37], [140, -38], [131, -32], [115, -34], [113, -26]],
  [[167, -46], [174, -41], [178, -37], [173, -35], [170, -42]],
];

const NIGHT_HUB_CLUSTERS = [
  // [lon, lat, radiusPx, color]
  [72.95, 18.95, 22, "rgba(251, 191, 36, 0.72)"],  // Mumbai / JNPT / Pune
  [73.86, 18.76, 16, "rgba(56, 189, 248, 0.65)"],  // Chakan MIDC Pune
  [69.71, 22.74, 16, "rgba(251, 191, 36, 0.60)"],  // Mundra / Gujarat
  [80.29, 13.09, 17, "rgba(251, 191, 36, 0.60)"],  // Chennai
  [77.20, 28.61, 18, "rgba(251, 191, 36, 0.55)"],  // Delhi NCR
  [4.48, 51.92, 24, "rgba(56, 189, 248, 0.72)"],   // Rotterdam / Benelux
  [9.99, 53.55, 20, "rgba(251, 191, 36, 0.62)"],   // Hamburg / N. Europe
  [-0.12, 51.50, 18, "rgba(251, 191, 36, 0.55)"],  // London
  [55.06, 25.01, 20, "rgba(251, 191, 36, 0.72)"],  // Dubai / Jebel Ali
  [32.55, 29.96, 16, "rgba(245, 158, 11, 0.70)"],  // Suez / Cairo
  [103.82, 1.26, 22, "rgba(56, 189, 248, 0.72)"],  // Singapore
  [121.47, 31.23, 24, "rgba(251, 191, 36, 0.65)"], // Shanghai
  [114.17, 22.32, 20, "rgba(251, 191, 36, 0.60)"], // Shenzhen / HK
  [139.69, 35.68, 20, "rgba(251, 191, 36, 0.58)"], // Tokyo
  [-74.04, 40.67, 24, "rgba(56, 189, 248, 0.68)"], // New York / NJ
  [-118.24, 33.74, 18, "rgba(251, 191, 36, 0.55)"],// Los Angeles / Long Beach
  [18.42, -33.92, 15, "rgba(245, 158, 11, 0.60)"], // Cape Town
];

let cachedEarthDiffuseCanvas = null;
let cachedEarthSpecularCanvas = null;

function buildProceduralEarthCanvases() {
  if (cachedEarthDiffuseCanvas && cachedEarthSpecularCanvas) {
    return { diffuse: cachedEarthDiffuseCanvas, specular: cachedEarthSpecularCanvas };
  }
  const w = 2048;
  const h = 1024;
  const toXY = (lon, lat) => [((lon + 180) / 360) * w, ((90 - lat) / 180) * h];

  // 1. Diffuse Night-Telemetry Tactical Earth Canvas
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  const oceanGrad = ctx.createLinearGradient(0, 0, 0, h);
  oceanGrad.addColorStop(0, "#020A16");
  oceanGrad.addColorStop(0.24, "#04162D");
  oceanGrad.addColorStop(0.5, "#061F3E");
  oceanGrad.addColorStop(0.76, "#04162D");
  oceanGrad.addColorStop(1, "#020A16");
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle bathymetry ocean sheen bands
  const sheen = ctx.createRadialGradient(w * 0.62, h * 0.44, 20, w * 0.62, h * 0.44, w * 0.45);
  sheen.addColorStop(0, "rgba(14, 165, 233, 0.14)");
  sheen.addColorStop(0.6, "rgba(2, 132, 199, 0.04)");
  sheen.addColorStop(1, "rgba(2, 11, 24, 0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);

  // Tactical 15-degree hydrographic graticule
  ctx.lineWidth = 1;
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = ((lon + 180) / 360) * w;
    ctx.strokeStyle = lon % 30 === 0 ? "rgba(56, 189, 248, 0.12)" : "rgba(56, 189, 248, 0.045)";
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = ((90 - lat) / 180) * h;
    ctx.strokeStyle = lat === 0 ? "rgba(56, 189, 248, 0.22)" : lat % 30 === 0 ? "rgba(56, 189, 248, 0.10)" : "rgba(56, 189, 248, 0.04)";
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Coastal shelf outer glow
  ctx.save();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.16)";
  ctx.lineWidth = 7;
  ctx.lineJoin = "round";
  for (const poly of WORLD_LAND_POLYGONS) {
    ctx.beginPath();
    poly.forEach(([lon, lat], idx) => {
      const [x, y] = toXY(lon, lat);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();

  // Landmass fill + crisp luminous coastline
  ctx.fillStyle = "#0B2444";
  ctx.strokeStyle = "#38BDF8";
  ctx.lineWidth = 1.65;
  ctx.lineJoin = "round";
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
    ctx.globalAlpha = 0.65;
    ctx.stroke();
    ctx.restore();
  }

  // Precision topographic dot-matrix inside continents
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
  ctx.fillStyle = "rgba(125, 211, 252, 0.28)";
  for (let y = 6; y < h; y += 9) {
    for (let x = 6; x < w; x += 9) {
      ctx.fillRect(x, y, 2.2, 2.2);
    }
  }
  ctx.restore();

  // Glowing Coastal Port & Industrial City Light Clusters
  for (const [lon, lat, r, col] of NIGHT_HUB_CLUSTERS) {
    const [cx, cy] = toXY(lon, lat);
    const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, r);
    g.addColorStop(0, "rgba(255, 255, 255, 0.92)");
    g.addColorStop(0.28, col);
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Specular Map (Ocean shiny, Land matte)
  const specCanvas = document.createElement("canvas");
  specCanvas.width = 1024;
  specCanvas.height = 512;
  const sctx = specCanvas.getContext("2d");
  sctx.fillStyle = "#5278a8";
  sctx.fillRect(0, 0, 1024, 512);
  sctx.fillStyle = "#080f1a";
  for (const poly of WORLD_LAND_POLYGONS) {
    sctx.beginPath();
    poly.forEach(([lon, lat], idx) => {
      const x = ((lon + 180) / 360) * 1024;
      const y = ((90 - lat) / 180) * 512;
      if (idx === 0) sctx.moveTo(x, y);
      else sctx.lineTo(x, y);
    });
    sctx.closePath();
    sctx.fill();
  }

  cachedEarthDiffuseCanvas = canvas;
  cachedEarthSpecularCanvas = specCanvas;
  return { diffuse: canvas, specular: specCanvas };
}

function buildRouteCurve(waypoints, radius = 1.016, liftPeak = 0.068) {
  const pts = waypoints.map(([lat, lon], idx) => {
    const t = waypoints.length > 1 ? idx / (waypoints.length - 1) : 0;
    const arcLift = Math.sin(t * Math.PI) * liftPeak;
    return latLonToVec3(lat, lon, radius + arcLift);
  });
  return new THREE.CatmullRomCurve3(pts, false, "catmullrom", 0.35);
}

function buildDetailedVesselGroup(accentHex, scale = 1.0) {
  const group = new THREE.Group();
  const hullMat = new THREE.MeshPhongMaterial({
    color: 0x0f172a,
    emissive: accentHex,
    emissiveIntensity: 0.35,
    shininess: 65,
  });
  const trimMat = new THREE.MeshBasicMaterial({ color: accentHex });
  const deckMat = new THREE.MeshPhongMaterial({ color: 0xe2e8f0, shininess: 40 });

  // Main hull body + tapered bow
  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.011, 0.052), hullMat);
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.022, 4), hullMat);
  bow.rotation.x = Math.PI / 2;
  bow.rotation.y = Math.PI / 4;
  bow.position.set(0, 0, 0.036);

  // Luminous waterline energy trim
  const waterline = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.003, 0.054), trimMat);
  waterline.position.set(0, -0.004, 0);

  // Terraced Navigation Bridge Tower
  const bridgeBase = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.014, 0.012), deckMat);
  bridgeBase.position.set(0, 0.011, -0.016);
  const bridgeWings = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.004, 0.006), deckMat);
  bridgeWings.position.set(0, 0.017, -0.016);
  const mastBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 10, 10), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  mastBeacon.position.set(0, 0.024, -0.016);

  // Multi-tier stacked container bays
  const bay1 = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.01, 0.014), new THREE.MeshBasicMaterial({ color: accentHex }));
  bay1.position.set(0, 0.009, 0.002);
  const bay2 = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.0085, 0.013), new THREE.MeshBasicMaterial({ color: 0x0ea5e9 }));
  bay2.position.set(0, 0.008, 0.018);

  group.add(hull, bow, waterline, bridgeBase, bridgeWings, mastBeacon, bay1, bay2);
  group.scale.setScalar(scale);
  return group;
}

function buildAtmosphereShaders() {
  const outerAtmoMat = new THREE.ShaderMaterial({
    uniforms: {
      glowColor: { value: new THREE.Color(0x38bdf8) },
      deepColor: { value: new THREE.Color(0x0284c7) },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 glowColor;
      uniform vec3 deepColor;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 viewDir = normalize(vViewPos);
        float ndv = max(dot(-n, viewDir), 0.0);
        float intensity = clamp(pow(ndv, 2.8) * 1.85, 0.0, 1.0);
        vec3 col = mix(deepColor, glowColor, intensity);
        gl_FragColor = vec4(col, intensity * 0.72);
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });

  const innerRimMat = new THREE.ShaderMaterial({
    uniforms: {
      rimColor: { value: new THREE.Color(0x7dd3fc) },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 rimColor;
      varying vec3 vNormal;
      varying vec3 vViewPos;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 viewDir = normalize(vViewPos);
        float rim = pow(1.0 - max(dot(n, viewDir), 0.0), 3.8);
        gl_FragColor = vec4(rimColor, rim * 0.45);
      }
    `,
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });

  return { outerAtmoMat, innerRimMat };
}

function renderGlobeFallback(containerEl, corridor, routeMode, reason) {
  const isReroute = routeMode === "reroute";
  containerEl.textContent = "";
  const wrap = document.createElement("div");
  wrap.className = "w-full h-full flex flex-col items-center justify-center p-6 text-center bg-ocean-deep text-white space-y-2.5";
  const badge = document.createElement("div");
  badge.className = "w-11 h-11 rounded-full bg-white/10 border border-sky-400/40 flex items-center justify-center font-mono text-xs text-sky-300";
  badge.textContent = "3D";
  const title = document.createElement("p");
  title.className = "font-display font-bold text-sm";
  title.textContent = corridor.label;
  const sub = document.createElement("p");
  sub.className = "text-xs text-slate-300 max-w-sm";
  const laneSummary = isReroute
    ? `${corridor.rerouteLabel} (${corridor.rerouteDays}d · ${corridor.rerouteNm})`
    : `${corridor.primaryLabel} (${corridor.primaryDays}d · ${corridor.primaryNm})`;
  sub.textContent = `${laneSummary}. ${reason || "Interactive 3D view paused in this browser environment; corridor controls remain active."}`;
  wrap.append(badge, title, sub);
  containerEl.appendChild(wrap);
}

// ---------------------------------------------------------------------------
// SCENE 1: Sci-Fi Orbital Maritime & Fleet Command Globe (`/tracker` & `/ports`)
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
  let fleetShipments = Array.isArray(options.fleetShipments) ? options.fleetShipments : [];
  let activeShipmentId = options.activeShipmentId || null;
  let showAllFleet = options.showAllFleet !== false;
  let focusStageIdx = typeof options.focusStageIdx === "number" ? options.focusStageIdx : null;
  const onSelectPort = typeof options.onSelectPort === "function" ? options.onSelectPort : null;
  const onSelectShipment = typeof options.onSelectShipment === "function" ? options.onSelectShipment : null;

  let activeCorridor = resolveActiveCorridor(originStr, destStr);
  containerEl.textContent = "";

  let renderer;
  let viewW;
  let viewH;
  try {
    ({ renderer, width: viewW, height: viewH } = createSafeRenderer(
      containerEl,
      "Interactive 3D orbital maritime command globe displaying global trade corridors, fleet vessels, inland factory links, Suez Canal, and Cape of Good Hope routes"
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
  const camera = new THREE.PerspectiveCamera(36, viewW / viewH, 0.1, 60);

  // Cinematic Three-Point Orbital Lighting
  scene.add(new THREE.AmbientLight(0xcfe8ff, 1.05));
  const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.55);
  keyLight.position.set(5, 3.2, 5.5);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.2);
  rimLight.position.set(-5, -1.5, -4);
  scene.add(rimLight);
  const zenithLight = new THREE.DirectionalLight(0x0ea5e9, 0.5);
  zenithLight.position.set(0, 6, -2);
  scene.add(zenithLight);

  // Deep Space Starfield Backdrop (Zero purple/violet — crisp arctic white & cyan)
  const starCount = 850;
  const starPositions = new Float32Array(starCount * 3);
  const starColors = new Float32Array(starCount * 3);
  const cWhite = new THREE.Color(0xe2f2ff);
  const cCyan = new THREE.Color(0x38bdf8);
  let seed = 4219;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < starCount; i++) {
    const r = 13 + nextRand() * 10;
    const u = nextRand() * 2 - 1;
    const theta = nextRand() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    starPositions[i * 3] = r * s * Math.cos(theta);
    starPositions[i * 3 + 1] = r * u;
    starPositions[i * 3 + 2] = r * s * Math.sin(theta);
    const col = nextRand() > 0.72 ? cCyan : cWhite;
    starColors[i * 3] = col.r;
    starColors[i * 3 + 1] = col.g;
    starColors[i * 3 + 2] = col.b;
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute("position", new THREE.BufferAttribute(starPositions, 3));
  starGeo.setAttribute("color", new THREE.BufferAttribute(starColors, 3));
  const starField = new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({
      size: 0.055,
      vertexColors: true,
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    })
  );
  scene.add(starField);

  const globeGroup = new THREE.Group();
  scene.add(globeGroup);

  const { diffuse, specular } = buildProceduralEarthCanvases();
  const earthTexture = new THREE.CanvasTexture(diffuse);
  earthTexture.colorSpace = THREE.SRGBColorSpace;
  earthTexture.anisotropy = 4;
  const specTexture = new THREE.CanvasTexture(specular);

  const earthMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 72, 54),
    new THREE.MeshPhongMaterial({
      map: earthTexture,
      specularMap: specTexture,
      specular: new THREE.Color(0x38bdf8),
      shininess: 26,
    })
  );
  globeGroup.add(earthMesh);

  // Custom GLSL Fresnel Atmospheric Glow & Rim Shaders
  const { outerAtmoMat, innerRimMat } = buildAtmosphereShaders();
  const outerAtmoMesh = new THREE.Mesh(new THREE.SphereGeometry(1.135, 64, 48), outerAtmoMat);
  const innerRimMesh = new THREE.Mesh(new THREE.SphereGeometry(1.004, 64, 48), innerRimMat);
  globeGroup.add(outerAtmoMesh, innerRimMesh);

  // Sci-Fi Orbital Telemetry Gimbal Rings
  const orbitalRingGroup = new THREE.Group();
  const buildCircleLine = (radius, segs, color, opacity) => {
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
    }
    return new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false })
    );
  };
  const primaryGimbal = buildCircleLine(1.22, 128, 0x38bdf8, 0.16);
  primaryGimbal.rotation.x = THREE.MathUtils.degToRad(14);
  orbitalRingGroup.add(primaryGimbal);

  // Graduated telemetry ticks along orbital gimbal
  const tickPts = [];
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const len = i % 6 === 0 ? 0.045 : 0.02;
    tickPts.push(
      new THREE.Vector3(Math.cos(a) * 1.22, 0, Math.sin(a) * 1.22),
      new THREE.Vector3(Math.cos(a) * (1.22 + len), 0, Math.sin(a) * (1.22 + len))
    );
  }
  const gimbalTicks = new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(tickPts),
    new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.28, depthWrite: false })
  );
  gimbalTicks.rotation.x = THREE.MathUtils.degToRad(14);
  orbitalRingGroup.add(gimbalTicks);

  const secondaryOrbit = buildCircleLine(1.31, 128, 0x0ea5e9, 0.1);
  secondaryOrbit.rotation.set(THREE.MathUtils.degToRad(-24), 0, THREE.MathUtils.degToRad(18));
  orbitalRingGroup.add(secondaryOrbit);
  globeGroup.add(orbitalRingGroup);

  // Interactive Holographic Port Beacons (Light Spires + Expanding Radar Rings)
  const pinGroup = new THREE.Group();
  globeGroup.add(pinGroup);
  const clickablePins = [];
  const pinMeta = [];
  const upVec = new THREE.Vector3(0, 1, 0);

  for (const port of Object.values(MARITIME_PORTS)) {
    const surfacePos = latLonToVec3(port.lat, port.lon, 1.006);
    const dir = surfacePos.clone().normalize();
    const isChokepoint = port.role === "chokepoint";
    const baseColor = isChokepoint ? 0xf59e0b : port.role === "origin" ? 0x10b981 : port.role === "waypoint" ? 0xf59e0b : 0x38bdf8;

    const beaconHeight = isChokepoint ? 0.072 : 0.056;
    const spireGeo = new THREE.CylinderGeometry(0.0022, 0.0055, beaconHeight, 10, 1, true);
    const spireMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const spireMesh = new THREE.Mesh(spireGeo, spireMat);
    const midPos = dir.clone().multiplyScalar(1.006 + beaconHeight * 0.5);
    spireMesh.position.copy(midPos);
    spireMesh.quaternion.setFromUnitVectors(upVec, dir);
    pinGroup.add(spireMesh);

    const tipPos = dir.clone().multiplyScalar(1.008 + beaconHeight);
    const pinMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(isChokepoint ? 0.017 : 0.014, 0),
      new THREE.MeshBasicMaterial({ color: baseColor })
    );
    pinMesh.position.copy(tipPos);
    pinMesh.userData = { portCode: port.code };
    pinGroup.add(pinMesh);
    clickablePins.push(pinMesh);

    // Expanding ground sonar wave ring
    const sonarRing = new THREE.Mesh(
      new THREE.RingGeometry(0.018, 0.028, 32),
      new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: isChokepoint ? 0.9 : 0.6,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    sonarRing.position.copy(dir.clone().multiplyScalar(1.008));
    sonarRing.lookAt(dir.clone().multiplyScalar(2));
    pinGroup.add(sonarRing);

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

    pinMeta.push({
      port,
      pos: tipPos,
      dir,
      pinMesh,
      spireMesh,
      sonarRing,
      pill,
      priority: 0,
      phaseOffset: Math.abs(port.lon) * 0.05,
    });
  }

  const routeGroup = new THREE.Group();
  const fleetGroup = new THREE.Group();
  globeGroup.add(fleetGroup, routeGroup);

  // Hoisted pulse geometry & material for streaming telemetry packets
  const pulseGeo = new THREE.SphereGeometry(0.0095, 10, 10);
  const pulseMatPrimary = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
  const pulseMatReroute = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  const hoistedRouteGeos = new Set([pulseGeo]);
  const hoistedRouteMats = new Set([pulseMatPrimary, pulseMatReroute]);

  let activeCurve = null;
  let vesselGroup = null;
  let pulseOrbs = [];
  let fleetTracks = [];
  let clickableFleetMeshes = [];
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

  function getTargetFocus(cor, mode, stageIdx = null) {
    const oPort = MARITIME_PORTS[cor.origin] || MARITIME_PORTS.INNSA;
    const dPort = MARITIME_PORTS[cor.dest] || MARITIME_PORTS.NLRTM;
    if (stageIdx !== null && stageIdx !== undefined) {
      if (stageIdx === 0 || stageIdx === 1) {
        return { lat: (oPort.factoryLat ?? oPort.lat) + 1.5, lon: (oPort.factoryLon ?? oPort.lon) - 1.5, dist: 2.32 };
      }
      if (stageIdx === 2 || stageIdx === 3) {
        return { lat: oPort.lat + 2, lon: oPort.lon - 2, dist: 2.42 };
      }
      if (stageIdx === 4) {
        return mode === "reroute"
          ? { lat: cor.rerouteFocusLat ?? cor.focusLat, lon: cor.rerouteFocusLon ?? cor.focusLon, dist: 3.1 }
          : { lat: cor.focusLat, lon: cor.focusLon, dist: 2.95 };
      }
      if (stageIdx === 5 || stageIdx === 6) {
        return { lat: dPort.lat - 2, lon: dPort.lon + 2, dist: 2.38 };
      }
    }
    return mode === "reroute"
      ? { lat: cor.rerouteFocusLat ?? cor.focusLat, lon: cor.rerouteFocusLon ?? cor.focusLon, dist: 3.15 }
      : { lat: cor.focusLat, lon: cor.focusLon, dist: 2.95 };
  }

  function clearGroupWithDispose(grp) {
    while (grp.children.length) {
      const child = grp.children[grp.children.length - 1];
      grp.remove(child);
      disposeObject3D(child, hoistedRouteGeos, hoistedRouteMats);
    }
  }

  function rebuildFleetOverlay() {
    clearGroupWithDispose(fleetGroup);
    fleetTracks = [];
    clickableFleetMeshes = [];
    if (!showAllFleet || !fleetShipments.length) return;

    fleetShipments.forEach((shp, idx) => {
      if (activeShipmentId && shp.id === activeShipmentId) return;
      const lane = resolveActiveCorridor(shp.origin_port || shp.origin_code, shp.dest_port || shp.dest_code);
      const curve = buildRouteCurve(lane.primaryWaypoints, 1.012, 0.048 + (idx % 3) * 0.01);
      const laneColor =
        shp.status === "ACTION_REQUIRED" ? 0xf59e0b : shp.status === "CLEARED" ? 0x10b981 : 0x0ea5e9;

      const tube = new THREE.Mesh(
        new THREE.TubeGeometry(curve, 52, 0.0034, 6, false),
        new THREE.MeshBasicMaterial({
          color: laneColor,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      fleetGroup.add(tube);

      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.015, 0),
        new THREE.MeshBasicMaterial({ color: laneColor })
      );
      beacon.userData = { shipmentId: shp.id };
      fleetGroup.add(beacon);
      clickableFleetMeshes.push(beacon);

      const stageFrac = Math.max(0.08, Math.min(0.92, ((Number(shp.current_stage_idx ?? 2) + 0.5) / 7)));
      fleetTracks.push({ curve, beacon, t: stageFrac, speed: 0.022 + (idx % 3) * 0.008 });
    });
  }

  function rebuildRoutes(nextOrigin, nextDest, nextMode, nextRisk, flyTo = false, nextStageIdx = undefined) {
    if (nextOrigin !== undefined) originStr = nextOrigin;
    if (nextDest !== undefined) destStr = nextDest;
    routeMode = nextMode === "reroute" ? "reroute" : "primary";
    riskLevel = String(nextRisk || "MODERATE").toUpperCase();
    if (nextStageIdx !== undefined) focusStageIdx = nextStageIdx;

    activeCorridor = resolveActiveCorridor(originStr, destStr);
    const cor = activeCorridor;
    const isReroute = routeMode === "reroute";

    clearGroupWithDispose(routeGroup);
    pulseOrbs = [];

    // 1. Inland Factory -> Origin Port Holographic Link Vector
    const oPort = MARITIME_PORTS[cor.origin] || MARITIME_PORTS.INNSA;
    if (oPort.factoryLat && oPort.factoryLon) {
      const facPos = latLonToVec3(oPort.factoryLat, oPort.factoryLon, 1.012);
      const portPos = latLonToVec3(oPort.lat, oPort.lon, 1.012);
      const midLift = facPos.clone().add(portPos).multiplyScalar(0.515);
      const facCurve = new THREE.QuadraticBezierCurve3(facPos, midLift, portPos);
      const facArc = new THREE.Mesh(
        new THREE.TubeGeometry(facCurve, 24, 0.0048, 6, false),
        new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.95 })
      );
      const facBeacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.013, 0),
        new THREE.MeshBasicMaterial({ color: 0x34d399 })
      );
      facBeacon.position.copy(facPos);
      routeGroup.add(facArc, facBeacon);
    }

    // 2. Volumetric Dual-Layer Sea Corridor Beams (Core + Additive Energy Sheath)
    const primaryCurve = buildRouteCurve(cor.primaryWaypoints, 1.014, 0.068);
    const rerouteCurve = buildRouteCurve(cor.rerouteWaypoints, 1.014, 0.088);

    const primaryCore = new THREE.Mesh(
      new THREE.TubeGeometry(primaryCurve, 96, isReroute ? 0.0032 : 0.0065, 8, false),
      new THREE.MeshBasicMaterial({
        color: isReroute ? 0x64748b : 0x7dd3fc,
        transparent: true,
        opacity: isReroute ? 0.35 : 0.98,
      })
    );
    const primaryGlow = new THREE.Mesh(
      new THREE.TubeGeometry(primaryCurve, 96, isReroute ? 0.006 : 0.0155, 8, false),
      new THREE.MeshBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: isReroute ? 0.08 : 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    routeGroup.add(primaryCore, primaryGlow);

    const rerouteCore = new THREE.Mesh(
      new THREE.TubeGeometry(rerouteCurve, 96, isReroute ? 0.0068 : 0.0032, 8, false),
      new THREE.MeshBasicMaterial({
        color: isReroute ? 0xfcd34d : 0xf59e0b,
        transparent: true,
        opacity: isReroute ? 0.98 : 0.38,
      })
    );
    const rerouteGlow = new THREE.Mesh(
      new THREE.TubeGeometry(rerouteCurve, 96, isReroute ? 0.016 : 0.007, 8, false),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: isReroute ? 0.28 : 0.09,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    routeGroup.add(rerouteCore, rerouteGlow);

    // 3. Streaming Directional Telemetry Data Pulses along Active Sea Lane
    activeCurve = isReroute ? rerouteCurve : primaryCurve;
    const pulseMat = isReroute ? pulseMatReroute : pulseMatPrimary;
    for (let i = 0; i < 8; i++) {
      const orb = new THREE.Mesh(pulseGeo, pulseMat);
      routeGroup.add(orb);
      pulseOrbs.push({ mesh: orb, offset: i / 8 });
    }

    // 4. Port Beacon Highlighting
    const isHighRisk = riskLevel === "CRITICAL" || riskLevel === "HIGH";
    for (const pm of pinMeta) {
      const isEndpoint = pm.port.code === cor.origin || pm.port.code === cor.dest;
      const isChoke = pm.port.code === "SUEZ" || pm.port.code === "CAPE";
      pm.priority = isEndpoint ? 3 : isChoke ? 2 : 1;
      pm.pill.classList.toggle("is-active", isEndpoint);
      pm.pill.classList.toggle("is-muted", !isEndpoint && !isChoke);
      pm.spireMesh.scale.y = isEndpoint ? 1.45 : 1.0;
      if (pm.port.code === "SUEZ") {
        const alertColor = isHighRisk ? 0xef4444 : 0xf59e0b;
        pm.pinMesh.material.color.setHex(alertColor);
        pm.spireMesh.material.color.setHex(alertColor);
        pm.sonarRing.material.color.setHex(alertColor);
        pm.pill.classList.toggle("is-danger", isHighRisk);
        pm.pill.classList.toggle("is-warn", !isHighRisk);
      }
    }

    // 5. Detailed Multi-Tier Container Vessel Model
    vesselGroup = buildDetailedVesselGroup(isReroute ? 0xf59e0b : 0x38bdf8, 1.15);
    routeGroup.add(vesselGroup);

    rebuildFleetOverlay();

    if (flyTo) {
      const f = getTargetFocus(cor, routeMode, focusStageIdx);
      camState.targetLat = f.lat;
      camState.targetLon = f.lon;
      if (typeof f.dist === "number") camState.targetDist = f.dist;
    }
    requestSingleRender();
  }

  // Projection & Priority Screen-Space De-Collision
  const projVec = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  const tangentLook = new THREE.Vector3();
  const sortedPins = [...pinMeta];

  function renderFrame(now, dt) {
    const focusInside = containerEl.contains(document.activeElement);
    if (!isDragging && !autoPaused && !pointerInside && !focusInside) {
      camState.targetLon = ((camState.targetLon + dt * 1.15 + 540) % 360) - 180;
    }

    const ease = reduced ? 1 : Math.min(1, dt * 5.8);
    camState.lat += (camState.targetLat - camState.lat) * ease;
    camState.lon += shortestLonDelta(camState.lon, camState.targetLon) * ease;
    camState.dist += (camState.targetDist - camState.dist) * ease;

    savedGlobeCamera.lat = camState.lat;
    savedGlobeCamera.lon = camState.lon;
    savedGlobeCamera.dist = camState.dist;

    camera.position.copy(latLonToVec3(camState.lat, camState.lon, camState.dist));
    camera.lookAt(0, 0, 0);

    // Subtle Orbital Gimbal Rotation
    if (!autoPaused) {
      orbitalRingGroup.rotation.y += dt * 0.045;
      starField.rotation.y -= dt * 0.008;
    }

    // Active Vessel + Streaming Telemetry Pulses
    if (activeCurve && vesselGroup) {
      if (!autoPaused) vesselT = (vesselT + dt * 0.055) % 1;
      const p = activeCurve.getPointAt(vesselT);
      const tangent = activeCurve.getTangentAt(vesselT);
      tangentLook.copy(p).addScaledVector(tangent, 0.08);
      vesselGroup.position.copy(p);
      vesselGroup.up.copy(p).normalize();
      vesselGroup.lookAt(tangentLook);

      for (const orb of pulseOrbs) {
        const pt = (vesselT + orb.offset) % 1;
        orb.mesh.position.copy(activeCurve.getPointAt(pt));
        const sc = 0.65 + Math.sin(pt * Math.PI) * 0.6;
        orb.mesh.scale.setScalar(sc);
      }
    }

    // Background Fleet Vessels
    for (const ft of fleetTracks) {
      if (!autoPaused) ft.t = (ft.t + dt * ft.speed) % 1;
      ft.beacon.position.copy(ft.curve.getPointAt(ft.t));
    }

    // Expanding Ground Sonar Radar Ripples + Port Pill Projection
    camDir.copy(camera.position).normalize();
    sortedPins.sort((a, b) => b.priority - a.priority);
    const placedBoxes = [];
    const padX = viewW < 420 ? 34 : 44;
    const padTop = viewW < 420 ? 58 : 54;
    const padBottom = viewW < 420 ? 64 : 62;

    for (const pm of sortedPins) {
      const wave = autoPaused ? 0.35 : ((now * 0.00055 + pm.phaseOffset) % 1);
      const ringScale = 0.85 + wave * 1.95;
      pm.sonarRing.scale.set(ringScale, ringScale, 1);
      pm.sonarRing.material.opacity = (1 - wave) * (pm.priority >= 2 ? 0.85 : 0.45);
      if (!autoPaused) pm.pinMesh.rotation.y += dt * 1.4;

      const dot = pm.dir.dot(camDir);
      let visible = false;
      if (dot > 0.22) {
        projVec.copy(pm.pos).project(camera);
        const x = (projVec.x * 0.5 + 0.5) * viewW;
        const y = (-projVec.y * 0.5 + 0.5) * viewH;
        const inSafeZone = x >= padX && x <= viewW - padX && y >= padTop && y <= viewH - padBottom;
        const collides = placedBoxes.some((b) => Math.abs(x - b.x) < 58 && Math.abs(y - b.y) < 28);

        if ((pm.priority === 3 && x >= 26 && x <= viewW - 26 && y >= 20 && y <= viewH - 36) || (inSafeZone && !collides)) {
          visible = true;
          placedBoxes.push({ x, y });
          const flipBelow = y < (viewW < 420 ? 78 : 64);
          pm.pill.style.transform = flipBelow
            ? `translate(-50%, 38%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
            : `translate(-50%, -138%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
        }
      }
      pm.pill.classList.toggle("is-hidden", !visible);
      pm.pill.setAttribute("aria-hidden", String(!visible));
      pm.pill.tabIndex = visible ? 0 : -1;
    }

    renderer.render(scene, camera);
  }

  let loopActive = !reduced;
  let singleRenderPending = false;
  function requestSingleRender() {
    if (disposed || loopActive || singleRenderPending) return;
    singleRenderPending = true;
    rafId = requestAnimationFrame((now) => {
      singleRenderPending = false;
      if (!disposed) renderFrame(now, 0.016);
    });
  }

  // Pointer Drag Orbit + Raycast Click on Ports & Fleet Vessels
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
    } catch { /* non-fatal */ }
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
    if (dragDistance < 6) {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      if (onSelectShipment && clickableFleetMeshes.length) {
        const fleetHits = raycaster.intersectObjects(clickableFleetMeshes, false);
        if (fleetHits.length > 0) {
          const sid = fleetHits[0].object.userData?.shipmentId;
          if (sid) {
            onSelectShipment(sid);
            return;
          }
        }
      }
      if (onSelectPort) {
        const hits = raycaster.intersectObjects(clickablePins, false);
        if (hits.length > 0) {
          const code = hits[0].object.userData?.portCode;
          if (code && MARITIME_PORTS[code]) onSelectPort(MARITIME_PORTS[code]);
        }
      }
    }
  };

  const onPointerCancel = (e) => { endDrag(e); };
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

  let handle = null;
  function teardownGlobe(skipForceLoss = false) {
    if (disposed) return;
    disposed = true;
    loopActive = false;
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
    disposeObject3D(scene, hoistedRouteGeos, hoistedRouteMats);
    for (const g of hoistedRouteGeos) g.dispose();
    const seenM = new Set();
    for (const m of hoistedRouteMats) disposeMaterial(m, seenM);
    if (!skipForceLoss) {
      releaseRenderer(renderer);
    } else {
      try { renderer.dispose(); } catch { /* context already lost */ }
    }
    if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    if (labelLayer.parentNode) labelLayer.parentNode.removeChild(labelLayer);
    if (handle) {
      activeHandles.delete(handle);
      if (activeGlobeHandle === handle) activeGlobeHandle = null;
    }
  }

  const onContextLost = (e) => {
    e.preventDefault();
    teardownGlobe(true);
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

  rebuildRoutes(originStr, destStr, routeMode, riskLevel, true, focusStageIdx);

  let lastTime = performance.now();
  function tick(now) {
    if (disposed || !loopActive) return;
    rafId = requestAnimationFrame(tick);
    if (document.hidden) {
      lastTime = now;
      return;
    }
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    renderFrame(now, dt);
  }

  if (!loopActive) {
    renderFrame(performance.now(), 0.016);
  } else {
    rafId = requestAnimationFrame(tick);
  }

  handle = {
    update(nextOpts = {}) {
      if (Array.isArray(nextOpts.fleetShipments)) fleetShipments = nextOpts.fleetShipments;
      if (nextOpts.activeShipmentId !== undefined) activeShipmentId = nextOpts.activeShipmentId;
      if (typeof nextOpts.showAllFleet === "boolean") showAllFleet = nextOpts.showAllFleet;
      rebuildRoutes(
        nextOpts.originPort,
        nextOpts.destPort,
        nextOpts.routeMode ?? routeMode,
        nextOpts.riskLevel ?? riskLevel,
        Boolean(nextOpts.flyTo),
        nextOpts.focusStageIdx
      );
    },
    focusStage(stageIdx) {
      focusStageIdx = typeof stageIdx === "number" ? stageIdx : null;
      const f = getTargetFocus(activeCorridor, routeMode, focusStageIdx);
      camState.targetLat = f.lat;
      camState.targetLon = f.lon;
      if (typeof f.dist === "number") camState.targetDist = f.dist;
      requestSingleRender();
    },
    setShowAllFleet(val) {
      showAllFleet = Boolean(val);
      rebuildFleetOverlay();
      requestSingleRender();
    },
    zoom(delta) {
      camState.targetDist = THREE.MathUtils.clamp(camState.targetDist + delta, 2.05, 4.4);
      requestSingleRender();
    },
    resetView() {
      focusStageIdx = null;
      const f = getTargetFocus(activeCorridor, routeMode, null);
      camState.targetLat = f.lat;
      camState.targetLon = f.lon;
      camState.targetDist = f.dist;
      requestSingleRender();
    },
    togglePause() {
      autoPaused = !autoPaused;
      if (!autoPaused && !loopActive && !disposed) {
        loopActive = true;
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
      return autoPaused;
    },
    isPaused() {
      return autoPaused;
    },
    dispose() {
      teardownGlobe(false);
    },
  };

  activeHandles.add(handle);
  activeGlobeHandle = handle;
  return handle;
}

export function updateActiveMaritimeGlobe(options) {
  if (activeGlobeHandle) activeGlobeHandle.update(options);
}

export function controlActiveMaritimeGlobe(action, payload) {
  if (!activeGlobeHandle) return null;
  if (action === "zoom-in") activeGlobeHandle.zoom(-0.35);
  else if (action === "zoom-out") activeGlobeHandle.zoom(0.35);
  else if (action === "reset") activeGlobeHandle.resetView();
  else if (action === "toggle-pause") return activeGlobeHandle.togglePause();
  else if (action === "focus-stage") activeGlobeHandle.focusStage(payload);
  else if (action === "toggle-fleet") activeGlobeHandle.setShowAllFleet(payload);
  return null;
}

// ---------------------------------------------------------------------------
// SCENE 2: Holographic CAD 40ft ISO Container & Laser VGM Twin (`/tracker`)
// ---------------------------------------------------------------------------

let cachedCadFloorCanvas = null;

function buildCadFloorCanvas() {
  if (cachedCadFloorCanvas) return cachedCadFloorCanvas;
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Obsidian radial telemetry vignette
  const bg = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.49);
  bg.addColorStop(0, "rgba(14, 165, 233, 0.16)");
  bg.addColorStop(0.35, "rgba(6, 21, 41, 0.72)");
  bg.addColorStop(0.75, "rgba(2, 11, 24, 0.35)");
  bg.addColorStop(1, "rgba(2, 11, 24, 0)");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Fine CAD blueprint sub-grid clipped to circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.46, 0, Math.PI * 2);
  ctx.clip();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.085)";
  ctx.lineWidth = 1;
  for (let i = 0; i <= size; i += 32) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
  }
  ctx.restore();

  // Concentric radar range rings
  [0.18, 0.30, 0.41, 0.46].forEach((rf, idx) => {
    ctx.strokeStyle = idx === 3 ? "rgba(56, 189, 248, 0.42)" : "rgba(56, 189, 248, 0.22)";
    ctx.lineWidth = idx === 3 ? 2 : 1.25;
    ctx.beginPath();
    ctx.arc(cx, cy, size * rf, 0, Math.PI * 2);
    ctx.stroke();
  });

  // 72 compass degree ticks around outer ring
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const major = i % 6 === 0;
    const r0 = size * 0.46;
    const r1 = r0 - (major ? 18 : 8);
    ctx.strokeStyle = major ? "rgba(125, 211, 252, 0.65)" : "rgba(56, 189, 248, 0.28)";
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  cachedCadFloorCanvas = canvas;
  return canvas;
}

function buildContainerStencilCanvas(containerNo, docsClean) {
  const w = 1024;
  const h = 384;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = docsClean ? "#053328" : "#072040";
  ctx.fillRect(0, 0, w, h);

  // Corrugated steel vertical ribs
  for (let x = 24; x < w - 24; x += 26) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.065)";
    ctx.fillRect(x, 18, 10, h - 36);
    ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
    ctx.fillRect(x + 10, 18, 8, h - 36);
  }

  // Top & Bottom Structural Rails
  ctx.fillStyle = docsClean ? "#047857" : "#0c3a6e";
  ctx.fillRect(0, 0, w, 24);
  ctx.fillRect(0, h - 24, w, 24);

  // Cyan / Emerald Telemetry Accent Stripe
  ctx.fillStyle = docsClean ? "#10b981" : "#38bdf8";
  ctx.fillRect(28, 42, 16, h - 84);

  // Crisp Stenciled ISO 45G1 Markings
  ctx.fillStyle = "rgba(248, 250, 252, 0.92)";
  ctx.font = "700 44px 'JetBrains Mono', monospace";
  ctx.fillText(String(containerNo || "MSKU 904821 4").slice(0, 18), 64, 108);

  ctx.fillStyle = docsClean ? "#6ee7b7" : "#7dd3fc";
  ctx.font = "600 22px 'JetBrains Mono', monospace";
  ctx.fillText("ISO 45G1  ·  40' HIGH CUBE  ·  SOLAS VGM TWIN", 64, 146);

  ctx.fillStyle = "rgba(203, 213, 225, 0.72)";
  ctx.font = "500 18px 'JetBrains Mono', monospace";
  ctx.fillText("MAX GROSS  32,500 KG    |    TARE  3,750 KG    |    NET CAP  28,750 KG", 64, h - 54);

  return canvas;
}

function renderContainerFallback(containerEl, spec, reason) {
  const diffKg = Math.abs(spec.plGrossKg - spec.blGrossKg);
  containerEl.textContent = "";
  const wrap = document.createElement("div");
  wrap.className = "w-full h-full flex flex-col items-center justify-center p-5 text-center bg-ocean-deep text-white space-y-2";
  const badge = document.createElement("div");
  badge.className = "px-2.5 py-1 rounded bg-white/10 font-mono text-[11px] text-sky-300";
  badge.textContent = `40' HC ISO · ${spec.containerNumber || "MSKU 904821 4"}`;
  const title = document.createElement("p");
  title.className = "font-display font-bold text-sm";
  title.textContent = `${spec.packages} ISPM-15 Crates · ${spec.plGrossKg.toLocaleString("en-US")} kg Packing List`;
  const sub = document.createElement("p");
  sub.className = `text-xs ${diffKg > 0.5 ? "text-amber-300" : "text-emerald-300"}`;
  sub.textContent =
    reason ||
    (diffKg > 0.5
      ? `SOLAS VGM Variance: ${diffKg.toFixed(1)} kg vs B/L (${spec.blGrossKg.toLocaleString("en-US")} kg)`
      : "SOLAS VGM & B/L Gross Weight Verified");
  wrap.append(badge, title, sub);
  containerEl.appendChild(wrap);
}

export function mountContainerTwin(containerEl, options = {}) {
  if (!containerEl) return null;
  if (activeContainerHandle) {
    activeContainerHandle.dispose();
    activeContainerHandle = null;
  }

  let viewMode = options.viewMode || "xray";
  let spec = {
    containerNumber: String(options.containerNumber || "MSKU 904821 4"),
    packages: Math.max(1, Math.round(safeFiniteNumber(options.packages, 30))),
    plGrossKg: safeFiniteNumber(options.plGrossKg, 0),
    blGrossKg: safeFiniteNumber(options.blGrossKg, 0),
    weightMismatch: Boolean(options.weightMismatch),
    packageMismatch: Boolean(options.packageMismatch),
    rfidSealed: Boolean(options.rfidSealed),
    docsClean: Boolean(options.docsClean),
  };

  containerEl.textContent = "";
  let renderer;
  let viewW;
  let viewH;
  try {
    ({ renderer, width: viewW, height: viewH } = createSafeRenderer(
      containerEl,
      "Interactive 3D holographic CAD 40-foot ISO container displaying stacked cargo crates, laser SOLAS VGM scanner, and RFID E-seal telemetry"
    ));
  } catch (err) {
    console.warn("ClearPort 3D Container WebGL init failed:", err);
    renderContainerFallback(containerEl, spec);
    return null;
  }

  containerEl.appendChild(renderer.domElement);

  // Projected 3D CAD Telemetry Callout Layer
  const calloutLayer = document.createElement("div");
  calloutLayer.className = "three-label-layer";
  containerEl.appendChild(calloutLayer);

  const makeCadTag = (cls) => {
    const el = document.createElement("div");
    el.className = `three-cad-callout ${cls}`;
    calloutLayer.appendChild(el);
    return el;
  };
  const topDimTag = makeCadTag("is-cyan");
  const sealTag = makeCadTag("is-warn");
  const vgmTag = makeCadTag("is-danger");

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, viewW / viewH, 0.1, 60);

  // Sci-Fi Studio CAD Lighting
  scene.add(new THREE.AmbientLight(0xdbeafe, 1.15));
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.55);
  keyLight.position.set(6, 8, 6);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.15);
  rimLight.position.set(-6, 3, -5);
  scene.add(rimLight);
  const underLight = new THREE.DirectionalLight(0x0ea5e9, 0.45);
  underLight.position.set(0, -4, 3);
  scene.add(underLight);

  // Obsidian Radial Telemetry Floor Platform
  const floorTex = new THREE.CanvasTexture(buildCadFloorCanvas());
  floorTex.colorSpace = THREE.SRGBColorSpace;
  const floorDeck = new THREE.Mesh(
    new THREE.CircleGeometry(4.8, 64),
    new THREE.MeshBasicMaterial({ map: floorTex, transparent: true, depthWrite: false })
  );
  floorDeck.rotation.x = -Math.PI / 2;
  floorDeck.position.y = -0.98;
  scene.add(floorDeck);

  // Floating Ambient Telemetry Motes
  const moteCount = 120;
  const motePos = new Float32Array(moteCount * 3);
  let mSeed = 8841;
  const mRand = () => {
    mSeed = (mSeed * 16807) % 2147483647;
    return (mSeed - 1) / 2147483646;
  };
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = (mRand() - 0.5) * 9.5;
    motePos[i * 3 + 1] = -0.8 + mRand() * 3.6;
    motePos[i * 3 + 2] = (mRand() - 0.5) * 7.5;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute("position", new THREE.BufferAttribute(motePos, 3));
  const motes = new THREE.Points(
    moteGeo,
    new THREE.PointsMaterial({ color: 0x38bdf8, size: 0.032, transparent: true, opacity: 0.42, depthWrite: false })
  );
  scene.add(motes);

  const rootGroup = new THREE.Group();
  scene.add(rootGroup);

  const L = 4.6;
  const H = 1.62;
  const W = 1.56;

  // Heavy Chassis Base & Floor Deck
  const floorMesh = new THREE.Mesh(
    new THREE.BoxGeometry(L, 0.11, W),
    new THREE.MeshPhongMaterial({ color: 0x0f172a, specular: 0x38bdf8, shininess: 45 })
  );
  floorMesh.position.y = -H / 2 - 0.055;
  rootGroup.add(floorMesh);

  // Metallic ISO Frame + 8 Precision ISO Corner Castings
  const frameMat = new THREE.MeshPhongMaterial({ color: 0x16365c, specular: 0x7dd3fc, shininess: 70 });
  const castingMat = new THREE.MeshPhongMaterial({ color: 0x334155, specular: 0xe2e8f0, shininess: 95 });
  const castingGeo = new THREE.BoxGeometry(0.16, 0.16, 0.16);
  const postGeo = new THREE.BoxGeometry(0.09, H + 0.06, 0.09);

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, frameMat);
      post.position.set(sx * (L / 2 - 0.045), 0, sz * (W / 2 - 0.045));
      rootGroup.add(post);
      for (const sy of [-1, 1]) {
        const corner = new THREE.Mesh(castingGeo, castingMat);
        corner.position.set(sx * (L / 2 - 0.03), sy * (H / 2 + 0.01), sz * (W / 2 - 0.03));
        rootGroup.add(corner);
      }
    }
  }
  const topRailGeo = new THREE.BoxGeometry(L, 0.085, 0.085);
  for (const sz of [-1, 1]) {
    const rail = new THREE.Mesh(topRailGeo, frameMat);
    rail.position.set(0, H / 2, sz * (W / 2 - 0.04));
    rootGroup.add(rail);
  }
  const endRailGeo = new THREE.BoxGeometry(0.085, 0.085, W);
  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(endRailGeo, frameMat);
    rail.position.set(sx * (L / 2 - 0.04), H / 2, 0);
    rootGroup.add(rail);
  }

  // Holographic Cyan Blueprint CAD Outer Wireframe Envelope (dispose temp box geo immediately)
  const tmpEnvBox = new THREE.BoxGeometry(L + 0.03, H + 0.03, W + 0.03);
  const cadEnvelopeGeo = new THREE.EdgesGeometry(tmpEnvBox);
  tmpEnvBox.dispose();
  const cadEnvelopeMat = new THREE.LineBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const cadEnvelope = new THREE.LineSegments(cadEnvelopeGeo, cadEnvelopeMat);
  rootGroup.add(cadEnvelope);

  // Corrugated Side Walls with Live Stenciled Container Markings
  const initialStencilTex = new THREE.CanvasTexture(buildContainerStencilCanvas(spec.containerNumber, spec.docsClean));
  initialStencilTex.colorSpace = THREE.SRGBColorSpace;
  initialStencilTex.anisotropy = 4;

  const shellMat = new THREE.MeshPhongMaterial({
    map: initialStencilTex,
    specular: new THREE.Color(0x7dd3fc),
    shininess: 50,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });
  const plainShellMat = new THREE.MeshPhongMaterial({
    color: 0x0a2e5c,
    specular: new THREE.Color(0x38bdf8),
    shininess: 45,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
  });

  const sideWallGeo = new THREE.BoxGeometry(L - 0.16, H - 0.12, 0.035);
  const frontWall = new THREE.Mesh(sideWallGeo, shellMat);
  frontWall.position.set(0, 0, W / 2 - 0.018);
  const backWall = new THREE.Mesh(sideWallGeo, shellMat);
  backWall.position.set(0, 0, -W / 2 + 0.018);
  const roofPanel = new THREE.Mesh(new THREE.BoxGeometry(L - 0.16, 0.035, W - 0.16), plainShellMat);
  roofPanel.position.set(0, H / 2 - 0.018, 0);
  const closedEndWall = new THREE.Mesh(new THREE.BoxGeometry(0.035, H - 0.12, W - 0.16), plainShellMat);
  closedEndWall.position.set(-L / 2 + 0.018, 0, 0);
  rootGroup.add(frontWall, backWall, roofPanel, closedEndWall);

  // Swinging Rear Doors + 4 Metallic Vertical Locking Rods
  const leftDoorPivot = new THREE.Group();
  leftDoorPivot.position.set(L / 2 - 0.02, 0, -W / 2 + 0.05);
  const rightDoorPivot = new THREE.Group();
  rightDoorPivot.position.set(L / 2 - 0.02, 0, W / 2 - 0.05);

  const doorMat = new THREE.MeshPhongMaterial({ color: 0x0a2c56, specular: 0x7dd3fc, shininess: 55 });
  const rodMat = new THREE.MeshPhongMaterial({ color: 0xcbd5e1, shininess: 110 });
  const doorW = W / 2 - 0.07;
  const doorGeo = new THREE.BoxGeometry(0.05, H - 0.1, doorW);
  const rodGeo = new THREE.CylinderGeometry(0.014, 0.014, H - 0.16, 8);

  const buildDoor = (dir) => {
    const grp = new THREE.Group();
    const panel = new THREE.Mesh(doorGeo, doorMat);
    panel.position.set(0, 0, dir * (doorW / 2));
    grp.add(panel);
    for (const frac of [0.3, 0.72]) {
      const rod = new THREE.Mesh(rodGeo, rodMat);
      rod.position.set(0.035, 0, dir * (doorW * frac));
      grp.add(rod);
    }
    return grp;
  };
  leftDoorPivot.add(buildDoor(1));
  rightDoorPivot.add(buildDoor(-1));
  rootGroup.add(leftDoorPivot, rightDoorPivot);

  // RFID Bottle E-Seal Telemetry Beacon
  const sealMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
  const sealBeacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), sealMat);
  sealBeacon.position.set(L / 2 + 0.08, -0.06, 0);
  const sealRing = new THREE.Mesh(
    new THREE.RingGeometry(0.12, 0.165, 32),
    new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  sealRing.position.copy(sealBeacon.position);
  sealRing.rotation.y = Math.PI / 2;
  rootGroup.add(sealBeacon, sealRing);

  // Volumetric Laser SOLAS VGM Scan Frame (Sweeps container continuously!)
  const scanGroup = new THREE.Group();
  const scanSheetMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.16,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const scanSheet = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.18, H + 0.18), scanSheetMat);
  scanSheet.rotation.y = Math.PI / 2;
  const tmpScanBox = new THREE.BoxGeometry(0.02, H + 0.2, W + 0.2);
  const scanBorderGeo = new THREE.EdgesGeometry(tmpScanBox);
  tmpScanBox.dispose();
  const scanBorderMat = new THREE.LineBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const scanBorder = new THREE.LineSegments(scanBorderGeo, scanBorderMat);
  scanGroup.add(scanSheet, scanBorder);
  rootGroup.add(scanGroup);

  // Hoisted Shared Cargo Geometries & Materials (Zero per-click GPU leaks!)
  const crateW = 0.58;
  const crateH = 0.36;
  const crateD = 0.58;
  const sharedCrateGeo = new THREE.BoxGeometry(crateW, crateH, crateD);
  const sharedCrateEdges = new THREE.EdgesGeometry(sharedCrateGeo);
  const tmpAlertBox = new THREE.BoxGeometry(crateW + 0.06, crateH + 0.06, crateD + 0.06);
  const sharedAlertCageGeo = new THREE.EdgesGeometry(tmpAlertBox);
  tmpAlertBox.dispose();
  const sharedSkidGeo = new THREE.BoxGeometry(crateW, 0.045, crateD);

  const sharedPalletMat = new THREE.MeshPhongMaterial({ color: 0x1e3a5f, specular: 0x38bdf8, shininess: 35 });
  const sharedSkidMat = new THREE.MeshPhongMaterial({ color: 0x334155, shininess: 20 });
  const sharedCrateEdgeMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.52 });
  const sharedOkMat = new THREE.MeshPhongMaterial({ color: 0x059669, emissive: 0x047857, emissiveIntensity: 0.32, shininess: 40 });
  const sharedOkEdgeMat = new THREE.LineBasicMaterial({ color: 0x6ee7b7, transparent: true, opacity: 0.72 });
  const sharedWeightAlertMat = new THREE.MeshPhongMaterial({
    color: 0xef4444,
    emissive: 0xb91c1c,
    emissiveIntensity: 0.5,
    transparent: true,
    opacity: 0.92,
  });
  const sharedWeightCageMat = new THREE.LineBasicMaterial({ color: 0xfca5a5, transparent: true, opacity: 0.95 });
  const sharedPkgAlertMat = new THREE.MeshPhongMaterial({
    color: 0xf59e0b,
    emissive: 0xb45309,
    emissiveIntensity: 0.48,
    transparent: true,
    opacity: 0.92,
  });
  const sharedPkgCageMat = new THREE.LineBasicMaterial({ color: 0xfde68a, transparent: true, opacity: 0.95 });

  const sharedCargoGeos = new Set([sharedCrateGeo, sharedCrateEdges, sharedAlertCageGeo, sharedSkidGeo]);
  const sharedCargoMats = new Set([
    sharedPalletMat,
    sharedSkidMat,
    sharedCrateEdgeMat,
    sharedOkMat,
    sharedOkEdgeMat,
    sharedWeightAlertMat,
    sharedWeightCageMat,
    sharedPkgAlertMat,
    sharedPkgCageMat,
  ]);

  const cargoGroup = new THREE.Group();
  rootGroup.add(cargoGroup);

  let alertMeshes = [];
  let lastStencilKey = `${spec.containerNumber}::${spec.docsClean}`;
  const reduced = prefersReducedMotion();
  let autoPaused = reduced;
  let pointerInside = false;
  let disposed = false;
  let rafId = 0;
  let resizeRafId = 0;

  function rebuildCargoAndState(nextSpec, nextMode) {
    if (nextSpec) spec = { ...spec, ...nextSpec };
    if (nextMode) viewMode = nextMode;

    // Refresh corrugated container stencil only when container ID or clean status changes
    const stencilKey = `${spec.containerNumber}::${spec.docsClean}`;
    if (stencilKey !== lastStencilKey) {
      lastStencilKey = stencilKey;
      const oldTex = shellMat.map;
      const nextTex = new THREE.CanvasTexture(buildContainerStencilCanvas(spec.containerNumber, spec.docsClean));
      nextTex.colorSpace = THREE.SRGBColorSpace;
      nextTex.anisotropy = 4;
      shellMat.map = nextTex;
      shellMat.needsUpdate = true;
      if (oldTex) oldTex.dispose();
    }

    while (cargoGroup.children.length) {
      cargoGroup.remove(cargoGroup.children[cargoGroup.children.length - 1]);
    }
    alertMeshes = [];

    const totalCrates = Math.max(4, Math.min(36, Math.round(spec.packages || 30)));
    const cols = 6;
    const rows = 2;
    const layers = Math.min(3, Math.max(1, Math.ceil(totalCrates / (cols * rows))));
    const diffKg = Math.abs(spec.plGrossKg - spec.blGrossKg);
    const hasWeightDiff = spec.weightMismatch || diffKg > 0.5;
    sharedWeightAlertMat.emissiveIntensity = viewMode === "vgm" ? 0.68 : 0.42;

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

          const px = -L / 2 + 0.55 + x * 0.68;
          const py = -H / 2 + 0.23 + y * 0.44;
          const pz = z === 0 ? -0.35 : 0.35;

          const mesh = new THREE.Mesh(sharedCrateGeo, mat);
          mesh.position.set(px, py, pz);
          cargoGroup.add(mesh);

          const skid = new THREE.Mesh(sharedSkidGeo, sharedSkidMat);
          skid.position.set(px, py - crateH / 2 - 0.025, pz);
          cargoGroup.add(skid);

          if (isWeightAlert || isPkgAlert) {
            const cage = new THREE.LineSegments(sharedAlertCageGeo, isWeightAlert ? sharedWeightCageMat : sharedPkgCageMat);
            cage.position.set(px, py, pz);
            cargoGroup.add(cage);
            alertMeshes.push(mesh, cage);
          } else {
            const edge = new THREE.LineSegments(sharedCrateEdges, spec.docsClean ? sharedOkEdgeMat : sharedCrateEdgeMat);
            edge.position.set(px, py, pz);
            cargoGroup.add(edge);
          }
        }
      }
    }

    const isSolid = viewMode === "solid";
    shellMat.opacity = isSolid ? 0.96 : viewMode === "vgm" ? 0.14 : 0.28;
    shellMat.depthWrite = isSolid;
    shellMat.needsUpdate = true;

    plainShellMat.opacity = isSolid ? 0.92 : viewMode === "vgm" ? 0.09 : 0.16;
    plainShellMat.depthWrite = isSolid;
    plainShellMat.color.setHex(spec.docsClean ? 0x064e3b : 0x082346);
    plainShellMat.needsUpdate = true;

    const cadHex = spec.docsClean ? 0x10b981 : hasWeightDiff && viewMode === "vgm" ? 0xef4444 : 0x38bdf8;
    cadEnvelopeMat.color.setHex(cadHex);
    cadEnvelopeMat.opacity = isSolid ? 0.25 : 0.65;

    // Laser scanner tint adapts live to VGM status
    const scanHex = spec.docsClean ? 0x10b981 : hasWeightDiff ? 0xef4444 : 0x38bdf8;
    scanSheetMat.color.setHex(scanHex);
    scanBorderMat.color.setHex(spec.docsClean ? 0x6ee7b7 : hasWeightDiff ? 0xfca5a5 : 0x7dd3fc);
    scanGroup.visible = !isSolid;

    // RFID Bottle Seal Beacon
    const sealColor = spec.rfidSealed ? 0x10b981 : 0xf59e0b;
    sealMat.color.setHex(sealColor);
    sealRing.material.color.setHex(sealColor);
    sealBeacon.visible = true;
    sealRing.visible = true;

    // Update 3D-Projected CAD Callouts
    topDimTag.textContent = `40' HC · 12.19m · ${spec.containerNumber}`;
    sealTag.textContent = spec.rfidSealed ? "RFID E-SEAL: LOCKED" : "RFID E-SEAL: PENDING";
    sealTag.className = `three-cad-callout ${spec.rfidSealed ? "is-ok" : "is-warn"}`;
    if (hasWeightDiff) {
      vgmTag.textContent = `SOLAS VGM Δ ${diffKg.toFixed(0)} KG`;
      vgmTag.className = "three-cad-callout is-danger";
    } else {
      vgmTag.textContent = `SOLAS VGM VERIFIED · ${spec.plGrossKg.toLocaleString("en-US")} KG`;
      vgmTag.className = "three-cad-callout is-ok";
    }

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

  const anchorTop = new THREE.Vector3(-0.3, H / 2 + 0.28, 0);
  const anchorSeal = new THREE.Vector3(L / 2 + 0.14, 0.2, 0);
  const anchorVgm = new THREE.Vector3(L / 2 - 0.85, -0.1, 0.48);
  const tmpProj = new THREE.Vector3();

  function projectCallout(el, worldVec, padTop = 50, padBottom = 56) {
    tmpProj.copy(worldVec).project(camera);
    if (tmpProj.z > 1) {
      el.classList.add("is-hidden");
      return;
    }
    const rawX = (tmpProj.x * 0.5 + 0.5) * viewW;
    const rawY = (-tmpProj.y * 0.5 + 0.5) * viewH;
    const x = Math.max(88, Math.min(viewW - 88, rawX));
    const y = Math.max(padTop, Math.min(viewH - padBottom, rawY));
    el.classList.remove("is-hidden");
    el.style.transform = `translate(-50%, -50%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  function renderFrame(now, dt) {
    const focusInside = containerEl.contains(document.activeElement);
    if (!isDragging && !autoPaused && !pointerInside && !focusInside) {
      orbit.targetTheta += dt * 0.15;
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
      orbit.radius * Math.cos(orbit.phi) + 0.22,
      orbit.radius * Math.sin(orbit.phi) * Math.cos(orbit.theta)
    );
    camera.lookAt(0, -0.05, 0);

    const targetDoorAngle = viewMode === "solid" ? 0 : 1.85;
    leftDoorPivot.rotation.y += (targetDoorAngle - leftDoorPivot.rotation.y) * ease;
    rightDoorPivot.rotation.y += (-targetDoorAngle - rightDoorPivot.rotation.y) * ease;

    // Volumetric Laser VGM Scan Sweep along Container X-Axis
    if (scanGroup.visible) {
      const sweep = autoPaused ? 0.25 : Math.sin(now * 0.0014);
      scanGroup.position.x = sweep * (L / 2 - 0.18);
    }

    const s = autoPaused ? 1 : 1 + Math.sin(now * 0.0055) * 0.08;
    sealRing.scale.set(s * 1.15, s * 1.15, 1);
    if (!autoPaused) {
      sealBeacon.rotation.y += dt * 1.8;
      motes.rotation.y += dt * 0.03;
    }
    for (const m of alertMeshes) {
      m.scale.set(1, s, 1);
    }

    // Project 3D CAD Callout Badges (hide on very narrow viewports to avoid clutter)
    const showCadTags = viewW >= 460;
    if (showCadTags) {
      projectCallout(topDimTag, anchorTop, 56, 72);
      projectCallout(sealTag, anchorSeal, 56, 72);
      projectCallout(vgmTag, anchorVgm, 56, 72);
    } else {
      topDimTag.classList.add("is-hidden");
      sealTag.classList.add("is-hidden");
      vgmTag.classList.add("is-hidden");
    }

    renderer.render(scene, camera);
  }

  let loopActive = !reduced;
  let singleRenderPending = false;
  function requestSingleRender() {
    if (disposed || loopActive || singleRenderPending) return;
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
    } catch { /* non-fatal */ }
    renderer.domElement.style.cursor = "grabbing";
  };

  const onPointerMove = (e) => {
    if (!isDragging || e.pointerId !== activePointerId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    orbit.targetTheta -= dx * 0.011;
    orbit.targetPhi = THREE.MathUtils.clamp(orbit.targetPhi - dy * 0.009, 0.42, 1.48);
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
      orbit.targetPhi = THREE.MathUtils.clamp(orbit.targetPhi - 0.14, 0.42, 1.48);
      requestSingleRender();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      orbit.targetPhi = THREE.MathUtils.clamp(orbit.targetPhi + 0.14, 0.42, 1.48);
      requestSingleRender();
    }
  };

  let handle = null;
  function teardownContainer(skipForceLoss = false) {
    if (disposed) return;
    disposed = true;
    loopActive = false;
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
    if (!skipForceLoss) {
      releaseRenderer(renderer);
    } else {
      try { renderer.dispose(); } catch { /* context already lost */ }
    }
    if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    if (calloutLayer.parentNode) calloutLayer.parentNode.removeChild(calloutLayer);
    if (handle) {
      activeHandles.delete(handle);
      if (activeContainerHandle === handle) activeContainerHandle = null;
    }
  }

  const onContextLost = (e) => {
    e.preventDefault();
    teardownContainer(true);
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
    if (disposed || !loopActive) return;
    rafId = requestAnimationFrame(tick);
    if (document.hidden) {
      lastTime = now;
      return;
    }
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    renderFrame(now, dt);
  }

  if (!loopActive) {
    renderFrame(performance.now(), 0.016);
  } else {
    rafId = requestAnimationFrame(tick);
  }

  handle = {
    update(nextOpts = {}) {
      rebuildCargoAndState(nextOpts, nextOpts.viewMode || viewMode);
    },
    setMode(mode) {
      rebuildCargoAndState(null, mode);
    },
    zoom(delta) {
      orbit.targetRadius = THREE.MathUtils.clamp(orbit.targetRadius + delta, 4.1, 8.5);
      requestSingleRender();
    },
    resetView() {
      orbit.targetTheta = 0.62;
      orbit.targetPhi = 1.08;
      orbit.targetRadius = 5.85;
      requestSingleRender();
    },
    togglePause() {
      autoPaused = !autoPaused;
      if (!autoPaused && !loopActive && !disposed) {
        loopActive = true;
        lastTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
      return autoPaused;
    },
    isPaused() {
      return autoPaused;
    },
    dispose() {
      teardownContainer(false);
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
  else if (action === "zoom-in") activeContainerHandle.zoom(-0.65);
  else if (action === "zoom-out") activeContainerHandle.zoom(0.65);
  else if (action === "reset") activeContainerHandle.resetView();
  else if (action === "toggle-pause") return activeContainerHandle.togglePause();
  return null;
}
