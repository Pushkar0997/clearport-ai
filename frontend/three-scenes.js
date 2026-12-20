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
import { FACTORY_ROAD_ROUTES, MARITIME_PORTS, resolveActiveCorridor } from "/corridors.js?v=20261220f";
import { createLocalDioramaController, disposeLocalEnvForRenderer } from "/local-diorama.js?v=20261220f";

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
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
  [[-166, 65], [-152, 70], [-132, 69], [-110, 68], [-94, 62], [-80, 63], [-64, 59], [-55, 51], [-66, 44], [-71, 41], [-74, 40.5], [-76, 35], [-81, 25], [-83, 30], [-90, 29], [-97, 26], [-96, 19], [-88, 21], [-84, 10], [-78, 8], [-86, 12], [-93, 15], [-105, 20], [-112, 31], [-117, 32], [-124, 40], [-125, 49], [-136, 58], [-152, 60], [-162, 55]],
  // Greenland
  [[-52, 60], [-42, 60], [-22, 70], [-18, 81], [-45, 83], [-66, 76], [-56, 68]],
  // South America
  [[-78, 9], [-71, 12], [-61, 10], [-50, 1], [-35, -6], [-38, -14], [-42, -23], [-52, -33], [-62, -41], [-68, -54], [-74, -52], [-73, -40], [-71, -18], [-81, -5], [-79, 2]],
  // Europe (refined Atlantic, North Sea & Mediterranean coastline)
  [[-9.2, 37.0], [-9.3, 41.2], [-8.8, 43.4], [-2.0, 43.4], [-1.3, 46.2], [-4.6, 48.4], [-1.8, 49.6], [1.8, 51.0], [3.6, 51.5], [4.5, 52.1], [6.2, 53.4], [8.5, 53.8], [9.8, 54.0], [8.4, 57.1], [10.6, 57.7], [11.5, 56.0], [10.7, 59.9], [5.2, 60.4], [10.5, 64.0], [16.5, 69.0], [28.0, 71.0], [40.0, 67.0], [31.5, 60.0], [21.5, 60.4], [20.5, 55.2], [14.2, 54.0], [28.5, 46.5], [29.0, 41.1], [23.8, 37.9], [20.5, 39.6], [18.4, 40.3], [15.6, 38.1], [13.5, 41.8], [13.8, 45.6], [9.0, 44.4], [5.3, 43.3], [3.1, 42.3], [-0.4, 38.3], [-5.4, 36.1]],
  // UK & Ireland
  [[-5.7, 50.1], [1.4, 51.1], [1.7, 52.6], [-0.2, 53.7], [-1.6, 55.6], [-2.0, 57.6], [-3.2, 58.6], [-5.5, 58.4], [-5.8, 55.6], [-3.5, 53.4], [-5.2, 51.7]],
  [[-10.1, 51.7], [-6.1, 52.2], [-5.6, 54.6], [-8.4, 55.2], [-9.9, 53.5]],
  // Africa (refined Red Sea, Horn & Cape coastlines)
  [[-17.4, 14.7], [-16.2, 20.8], [-13.2, 27.9], [-9.6, 30.4], [-5.8, 35.8], [3.0, 36.8], [10.3, 37.2], [11.5, 33.2], [20.0, 32.8], [25.2, 31.6], [30.0, 31.2], [32.6, 31.2], [33.8, 27.2], [37.2, 21.5], [39.0, 18.0], [42.6, 13.0], [43.4, 11.6], [48.9, 11.3], [51.3, 11.8], [49.0, 5.0], [41.5, -1.6], [39.5, -6.8], [40.6, -11.0], [40.7, -15.0], [35.4, -20.0], [35.4, -24.0], [32.6, -26.0], [31.0, -29.8], [27.9, -33.0], [20.0, -34.8], [18.3, -34.1], [15.0, -26.6], [12.0, -16.8], [13.2, -8.8], [9.4, 0.4], [9.3, 4.0], [3.4, 6.4], [-4.0, 5.2], [-7.7, 4.4], [-13.6, 9.5]],
  // Madagascar
  [[44.0, -25.1], [47.1, -25.0], [50.4, -15.3], [49.3, -12.0], [46.5, -15.7], [44.2, -20.3]],
  // Arabia & Middle East (accurate Persian Gulf, Oman & Red Sea)
  [[34.9, 31.5], [36.2, 36.8], [42.0, 37.2], [48.0, 30.0], [50.2, 26.2], [51.5, 25.3], [54.4, 24.5], [56.3, 26.1], [59.8, 22.5], [58.0, 20.1], [54.1, 17.0], [49.1, 14.5], [45.0, 12.8], [43.4, 12.6], [42.6, 16.5], [39.1, 21.5], [37.0, 25.2], [34.8, 28.0], [34.9, 29.5]],
  // Eurasia / India / SE Asia (high-resolution Gujarat, Konkan, Malabar, Coromandel & Bengal coasts)
  [[36.0, 37.0], [42.0, 42.0], [48.0, 46.0], [40.0, 66.0], [68.0, 71.0], [104.0, 75.0], [138.0, 72.0], [170.0, 66.0], [162.0, 55.0], [141.0, 52.0], [132.0, 42.0], [129.0, 35.0], [122.0, 39.0], [122.0, 31.0], [120.0, 23.0], [109.0, 20.0], [109.0, 12.0], [105.0, 8.6], [103.8, 1.3], [101.4, 3.0], [100.2, 5.4], [98.4, 9.8], [97.6, 15.8], [94.3, 16.0], [92.2, 20.9], [89.0, 21.8], [87.0, 21.5], [85.8, 19.8], [83.3, 17.7], [81.6, 16.4], [80.1, 15.2], [80.3, 13.1], [79.8, 10.3], [78.8, 9.2], [77.5, 8.1], [76.2, 9.9], [74.8, 12.9], [73.8, 15.4], [73.2, 17.6], [72.8, 19.0], [72.7, 20.8], [72.5, 22.1], [71.4, 20.8], [69.0, 22.2], [70.2, 22.8], [68.5, 23.6], [67.0, 24.9], [62.0, 25.2], [56.5, 27.1], [52.0, 27.8], [48.5, 30.0], [41.5, 37.2]],
  // Sri Lanka
  [[79.9, 9.8], [81.3, 8.5], [81.8, 7.1], [80.6, 5.9], [79.8, 6.9], [79.7, 8.4]],
  // Japan
  [[130, 31], [135, 34], [141, 36], [145, 43], [140, 44], [136, 37], [131, 34]],
  // Indonesia & Philippines
  [[95.3, 5.5], [99.8, 2.8], [104.5, -1.6], [105.7, -5.9], [102.2, -3.8], [97.4, 2.1]],
  [[105.3, -6.1], [110.5, -6.8], [114.4, -8.3], [113.8, -7.7], [108.5, -7.7], [105.8, -6.8]],
  [[109.1, 1.2], [116.8, 6.8], [118.8, 1.0], [116.0, -3.5], [111.5, -3.2]],
  [[120, 18], [123, 14], [126, 7], [122, 8], [119, 15]],
  // Australia & New Zealand
  [[114, -22], [122, -17], [131, -12], [142, -11], [149, -20], [153, -28], [150, -37], [140, -38], [131, -32], [115, -34], [113, -26]],
  [[167, -46], [174, -41], [178, -37], [173, -35], [170, -42]],
];

const NIGHT_HUB_CLUSTERS = [
  // Subtle crisp pinpoint port/city markers (no oversized muddy glare)
  [72.95, 18.95, 9, "rgba(56, 189, 248, 0.55)"],   // Mumbai / JNPT
  [73.86, 18.76, 7, "rgba(52, 211, 153, 0.55)"],   // Chakan MIDC Pune
  [69.71, 22.74, 8, "rgba(56, 189, 248, 0.50)"],   // Mundra
  [80.29, 13.09, 8, "rgba(56, 189, 248, 0.50)"],   // Chennai
  [4.48, 51.92, 10, "rgba(56, 189, 248, 0.55)"],   // Rotterdam
  [9.99, 53.55, 9, "rgba(56, 189, 248, 0.50)"],    // Hamburg
  [55.06, 25.01, 9, "rgba(251, 191, 36, 0.52)"],   // Jebel Ali
  [32.55, 29.96, 8, "rgba(245, 158, 11, 0.52)"],   // Suez
  [103.82, 1.26, 9, "rgba(56, 189, 248, 0.55)"],   // Singapore
  [-74.04, 40.67, 10, "rgba(56, 189, 248, 0.52)"], // New York
];

let cachedEarthDiffuseCanvas = null;
let cachedEarthSpecularCanvas = null;

function buildProceduralEarthCanvases() {
  if (cachedEarthDiffuseCanvas && cachedEarthSpecularCanvas) {
    return { diffuse: cachedEarthDiffuseCanvas, specular: cachedEarthSpecularCanvas };
  }
  const w = 1536;
  const h = 768;
  const toXY = (lon, lat) => [((lon + 180) / 360) * w, ((90 - lat) / 180) * h];

  // 1. Crisp Dark-Slate Cartographic Earth Canvas (lightweight, refined, zero clutter)
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");

  const oceanGrad = ctx.createLinearGradient(0, 0, 0, h);
  oceanGrad.addColorStop(0, "#051428");
  oceanGrad.addColorStop(0.25, "#082242");
  oceanGrad.addColorStop(0.5, "#0b2e56");
  oceanGrad.addColorStop(0.75, "#082242");
  oceanGrad.addColorStop(1, "#051428");
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, w, h);

  // Whisper-subtle 15-degree cartographic graticule
  ctx.lineWidth = 0.75;
  for (let lon = -180; lon <= 180; lon += 15) {
    const x = ((lon + 180) / 360) * w;
    ctx.strokeStyle = lon % 30 === 0 ? "rgba(125, 211, 252, 0.065)" : "rgba(125, 211, 252, 0.025)";
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = ((90 - lat) / 180) * h;
    ctx.strokeStyle = lat === 0 ? "rgba(125, 211, 252, 0.12)" : lat % 30 === 0 ? "rgba(125, 211, 252, 0.06)" : "rgba(125, 211, 252, 0.022)";
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Soft shallow coastal bathymetry glow around continents + natural satellite earth landmass tone
  ctx.save();
  ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(45, 160, 200, 0.22)";
  ctx.lineWidth = 7.5;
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

  const landGrad = ctx.createLinearGradient(0, 0, 0, h);
  landGrad.addColorStop(0, "#1d3247");
  landGrad.addColorStop(0.32, "#243b42");
  landGrad.addColorStop(0.5, "#2b423a");
  landGrad.addColorStop(0.7, "#243942");
  landGrad.addColorStop(1, "#1c2d40");
  ctx.fillStyle = landGrad;
  ctx.strokeStyle = "rgba(148, 205, 232, 0.5)";
  ctx.lineWidth = 1.1;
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
    ctx.stroke();
  }

  // Fine subtle interior topo dots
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
  ctx.fillStyle = "rgba(125, 211, 252, 0.15)";
  for (let y = 5; y < h; y += 8) {
    for (let x = 5; x < w; x += 8) {
      ctx.fillRect(x, y, 1.4, 1.4);
    }
  }
  ctx.restore();

  // Subtle pinpoint city hubs
  for (const [lon, lat, r, col] of NIGHT_HUB_CLUSTERS) {
    const [cx, cy] = toXY(lon, lat);
    const g = ctx.createRadialGradient(cx, cy, 0.5, cx, cy, r);
    g.addColorStop(0, "rgba(255, 255, 255, 0.75)");
    g.addColorStop(0.35, col);
    g.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Specular Map (Ocean subtly reflective, Land matte)
  const specCanvas = document.createElement("canvas");
  specCanvas.width = 768;
  specCanvas.height = 384;
  const sctx = specCanvas.getContext("2d");
  sctx.fillStyle = "#3f628c";
  sctx.fillRect(0, 0, 768, 384);
  sctx.fillStyle = "#080f1a";
  for (const poly of WORLD_LAND_POLYGONS) {
    sctx.beginPath();
    poly.forEach(([lon, lat], idx) => {
      const x = ((lon + 180) / 360) * 768;
      const y = ((90 - lat) / 180) * 384;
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
  const onZoomDetailChange = typeof options.onZoomDetailChange === "function" ? options.onZoomDetailChange : null;
  const onSelectLocalLandmark = typeof options.onSelectLocalLandmark === "function" ? options.onSelectLocalLandmark : null;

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

  // Smooth atmospheric cloud-mist transition veil for silky Earth <-> Local 3D dives
  const diveVeil = document.createElement("div");
  diveVeil.className = "local-dive-veil";
  diveVeil.setAttribute("aria-hidden", "true");
  containerEl.appendChild(diveVeil);
  let transitionSeq = 0;
  let transitionTimers = [];
  let transitionPhase = "idle"; // "idle" | "diving" | "switching" | "rising"
  let transitionTargetPlace = null;

  function clearDiveTimers() {
    for (const id of transitionTimers) clearTimeout(id);
    transitionTimers = [];
  }

  function cancelTransition() {
    clearDiveTimers();
    transitionSeq++;
    transitionPhase = "idle";
    transitionTargetPlace = null;
    diveVeil.classList.remove("is-active");
  }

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

  // Calm Minimal Starfield Backdrop (320 crisp static points — 60% lighter on iGPU)
  const starCount = 320;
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
    const col = nextRand() > 0.78 ? cCyan : cWhite;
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
      size: 0.045,
      vertexColors: true,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    })
  );
  scene.add(starField);

  const globeGroup = new THREE.Group();
  scene.add(globeGroup);

  const { diffuse, specular } = buildProceduralEarthCanvases();
  const earthTexture = new THREE.CanvasTexture(diffuse);
  earthTexture.colorSpace = THREE.SRGBColorSpace;
  earthTexture.anisotropy = 2;
  const specTexture = new THREE.CanvasTexture(specular);

  const earthMesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 48, 36),
    new THREE.MeshPhongMaterial({
      map: earthTexture,
      specularMap: specTexture,
      specular: new THREE.Color(0x38bdf8),
      shininess: 22,
    })
  );
  globeGroup.add(earthMesh);

  // Subtle GLSL Fresnel Atmospheric Glow & Rim Shaders (lightweight 40x28 mesh)
  const { outerAtmoMat, innerRimMat } = buildAtmosphereShaders();
  const outerAtmoMesh = new THREE.Mesh(new THREE.SphereGeometry(1.12, 40, 28), outerAtmoMat);
  const innerRimMesh = new THREE.Mesh(new THREE.SphereGeometry(1.003, 40, 28), innerRimMat);
  globeGroup.add(outerAtmoMesh, innerRimMesh);

  // Single Whisper-Subtle Static Equatorial Hairline (replaces heavy 3-ring spinner)
  const orbitalRingGroup = new THREE.Group();
  const eqPts = [];
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    eqPts.push(new THREE.Vector3(Math.cos(a) * 1.18, 0, Math.sin(a) * 1.18));
  }
  const primaryGimbal = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(eqPts),
    new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.11, depthWrite: false })
  );
  primaryGimbal.rotation.x = THREE.MathUtils.degToRad(12);
  orbitalRingGroup.add(primaryGimbal);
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

    const beaconHeight = isChokepoint ? 0.046 : 0.036;
    const spireGeo = new THREE.CylinderGeometry(0.0014, 0.0036, beaconHeight, 8, 1, true);
    const spireMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const spireMesh = new THREE.Mesh(spireGeo, spireMat);
    const midPos = dir.clone().multiplyScalar(1.005 + beaconHeight * 0.5);
    spireMesh.position.copy(midPos);
    spireMesh.quaternion.setFromUnitVectors(upVec, dir);
    pinGroup.add(spireMesh);

    const tipPos = dir.clone().multiplyScalar(1.007 + beaconHeight);
    const pinMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(isChokepoint ? 0.012 : 0.010, 0),
      new THREE.MeshBasicMaterial({ color: baseColor })
    );
    pinMesh.position.copy(tipPos);
    pinMesh.userData = { portCode: port.code };
    pinGroup.add(pinMesh);
    clickablePins.push(pinMesh);

    // Subtle sonar ring — animated ONLY on the focused/endpoint node (never all 10 at once)
    const sonarRing = new THREE.Mesh(
      new THREE.RingGeometry(0.014, 0.020, 24),
      new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    sonarRing.position.copy(dir.clone().multiplyScalar(1.007));
    sonarRing.lookAt(dir.clone().multiplyScalar(2));
    pinGroup.add(sonarRing);

    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = `three-port-pill ${isChokepoint ? "is-warn" : ""}`;
    pill.textContent = port.code;
    pill.title = `${port.name} (${port.city}) — Click for detailed view`;
    pill.setAttribute("aria-label", `Inspect ${port.name}`);
    pill.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    pill.addEventListener("click", (ev) => {
      ev.stopPropagation();
      focusPlaceInternal(port.code, { openDetail: true });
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

  // Dedicated Clickable Factory Pill (shows small factory icon + name on globe)
  const factoryPill = document.createElement("button");
  factoryPill.type = "button";
  factoryPill.className = "three-port-pill is-factory is-hidden";
  factoryPill.setAttribute("aria-hidden", "true");
  factoryPill.tabIndex = -1;
  factoryPill.addEventListener("pointerdown", (ev) => ev.stopPropagation());
  factoryPill.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const facCode = `FACTORY:${activeCorridor.origin}`;
    focusPlaceInternal(facCode, { openDetail: true });
    if (onSelectPort) {
      const op = MARITIME_PORTS[activeCorridor.origin] || MARITIME_PORTS.INNSA;
      onSelectPort({ ...op, code: facCode, role: "factory", name: op.factoryName || "Factory Dispatch" });
    }
  });
  labelLayer.appendChild(factoryPill);
  let factoryMeta = null;

  const routeGroup = new THREE.Group();
  const fleetGroup = new THREE.Group();
  globeGroup.add(fleetGroup, routeGroup);

  // Hoisted crisp tiny telemetry pulse geometry (lightweight)
  const pulseGeo = new THREE.SphereGeometry(0.0058, 8, 8);
  const pulseMatPrimary = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });
  const pulseMatReroute = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  const hoistedRouteGeos = new Set([pulseGeo]);
  const hoistedRouteMats = new Set([pulseMatPrimary, pulseMatReroute]);

  let activeCurve = null;
  let vesselGroup = null;
  let pulseOrbs = [];
  let fleetTracks = [];
  let clickableFleetMeshes = [];
  let clickableFactoryMeshes = [];
  let vesselT = 0.28;
  const reduced = prefersReducedMotion();
  let autoPaused = reduced;
  let cameraLocked = false;
  let focusedPlaceCode = null;
  let detailOverlayOpen = false;
  let localDiorama = null;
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

  function getPlaceCoords(placeCode) {
    if (String(placeCode || "").startsWith("FACTORY:")) {
      const originCode = String(placeCode).split(":")[1] || activeCorridor.origin;
      const op = MARITIME_PORTS[originCode] || MARITIME_PORTS.INNSA;
      return { lat: op.factoryLat ?? op.lat, lon: op.factoryLon ?? op.lon };
    }
    const p = MARITIME_PORTS[placeCode];
    return p ? { lat: p.lat, lon: p.lon } : { lat: activeCorridor.focusLat, lon: activeCorridor.focusLon };
  }

  function findNearestPlaceToCamera() {
    if (focusedPlaceCode) return focusedPlaceCode;
    const oPort = MARITIME_PORTS[activeCorridor.origin] || MARITIME_PORTS.INNSA;
    const candidates = [
      ...Object.values(MARITIME_PORTS).map((p) => ({ code: p.code, lat: p.lat, lon: p.lon })),
    ];
    if (oPort.factoryLat && oPort.factoryLon) {
      candidates.push({ code: `FACTORY:${oPort.code}`, lat: oPort.factoryLat, lon: oPort.factoryLon });
    }
    let bestCode = activeCorridor.origin;
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.hypot(c.lat - camState.lat, shortestLonDelta(camState.lon, c.lon));
      if (d < bestDist) {
        bestDist = d;
        bestCode = c.code;
      }
    }
    return bestCode;
  }

  function hideGlobePills() {
    for (const pm of pinMeta) {
      pm.pill.classList.add("is-hidden");
      pm.pill.setAttribute("aria-hidden", "true");
      pm.pill.tabIndex = -1;
    }
    factoryPill.classList.add("is-hidden");
    factoryPill.setAttribute("aria-hidden", "true");
    factoryPill.tabIndex = -1;
  }

  function activateLocalDiorama(placeCode) {
    if (!placeCode || disposed) return;
    if (localDiorama && localDiorama.placeCode === placeCode) {
      detailOverlayOpen = true;
      hideGlobePills();
      requestSingleRender();
      return;
    }
    if (localDiorama) {
      localDiorama.dispose();
      localDiorama = null;
    }
    detailOverlayOpen = true;
    hideGlobePills();
    localDiorama = createLocalDioramaController({
      placeCode,
      renderer,
      labelLayer,
      reducedMotion: reduced,
      onSelectLandmark: (landmarkId) => {
        if (onSelectLocalLandmark) onSelectLocalLandmark(landmarkId);
      },
      onRequestExitToEarth: () => {
        if (handle) handle.zoomOutToEarth();
      },
    });
    requestSingleRender();
  }

  function deactivateLocalDiorama() {
    detailOverlayOpen = false;
    if (localDiorama) {
      localDiorama.dispose();
      localDiorama = null;
    }
    requestSingleRender();
  }

  function focusPlaceInternal(placeCode, { openDetail = true } = {}) {
    cameraLocked = true;
    focusedPlaceCode = placeCode;
    const coords = getPlaceCoords(placeCode);
    camState.targetLat = coords.lat;
    camState.targetLon = coords.lon;
    camState.targetDist = openDetail ? 1.38 : 2.15;

    if (!openDetail) {
      cancelTransition();
      requestSingleRender();
      return;
    }

    // Prevent trackpad scroll-in or rapid clicks from starving an active transition to the same place
    if ((transitionPhase === "diving" || transitionPhase === "switching") && transitionTargetPlace === placeCode) {
      return;
    }

    clearDiveTimers();
    const mySeq = ++transitionSeq;
    transitionTargetPlace = placeCode;

    if (reduced) {
      transitionPhase = "idle";
      transitionTargetPlace = null;
      activateLocalDiorama(placeCode);
      if (onZoomDetailChange) onZoomDetailChange({ open: true, placeCode, reason: "click" });
      return;
    }

    if (detailOverlayOpen && localDiorama) {
      // Smooth atmospheric crossfade when switching between two 3D Local Worlds (e.g. Expressway <-> Port)
      transitionPhase = "switching";
      diveVeil.classList.add("is-active");
      transitionTimers.push(
        setTimeout(() => {
          if (disposed || mySeq !== transitionSeq) return;
          activateLocalDiorama(placeCode);
          if (onZoomDetailChange) onZoomDetailChange({ open: true, placeCode, reason: "switch" });
          transitionTimers.push(
            setTimeout(() => {
              if (!disposed && mySeq === transitionSeq) {
                diveVeil.classList.remove("is-active");
                transitionPhase = "idle";
                transitionTargetPlace = null;
              }
            }, 60)
          );
        }, 260)
      );
      return;
    }

    // Silky 520ms Orbital Earth Dive -> Cloud Mist Veil -> Settle gently into Local 3D World!
    transitionPhase = "diving";
    requestSingleRender();
    transitionTimers.push(
      setTimeout(() => {
        if (disposed || mySeq !== transitionSeq) return;
        diveVeil.classList.add("is-active");
      }, 210)
    );
    transitionTimers.push(
      setTimeout(() => {
        if (disposed || mySeq !== transitionSeq) return;
        activateLocalDiorama(placeCode);
        if (onZoomDetailChange) onZoomDetailChange({ open: true, placeCode, reason: "click" });
        transitionTimers.push(
          setTimeout(() => {
            if (!disposed && mySeq === transitionSeq) {
              diveVeil.classList.remove("is-active");
              transitionPhase = "idle";
              transitionTargetPlace = null;
            }
          }, 70)
        );
      }, 520)
    );
  }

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
        new THREE.TubeGeometry(curve, 36, 0.0020, 5, false),
        new THREE.MeshBasicMaterial({
          color: laneColor,
          transparent: true,
          opacity: 0.24,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      fleetGroup.add(tube);

      const beacon = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.011, 0),
        new THREE.MeshBasicMaterial({ color: laneColor })
      );
      beacon.userData = { shipmentId: shp.id };
      const stageFrac = Math.max(0.08, Math.min(0.92, ((Number(shp.current_stage_idx ?? 2) + 0.5) / 7)));
      beacon.position.copy(curve.getPointAt(stageFrac));
      fleetGroup.add(beacon);
      clickableFleetMeshes.push(beacon);

      // Calm static positioned background vessels (reduces visual noise & CPU load)
      fleetTracks.push({ curve, beacon, t: stageFrac, speed: 0 });
    });
  }

  function buildMiniFactoryMesh() {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const roofMat = new THREE.MeshBasicMaterial({ color: 0x6ee7b7 });
    const hall = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.012, 0.016), bodyMat);
    hall.position.set(0, 0.006, 0);
    const roof1 = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.009, 3), roofMat);
    roof1.position.set(-0.005, 0.015, 0);
    const roof2 = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.009, 3), roofMat);
    roof2.position.set(0.005, 0.015, 0);
    const chimney = new THREE.Mesh(new THREE.CylinderGeometry(0.0022, 0.003, 0.022, 6), roofMat);
    chimney.position.set(0.009, 0.014, -0.004);
    g.add(hall, roof1, roof2, chimney);
    return g;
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
    clickableFactoryMeshes = [];
    factoryMeta = null;

    // 1. Detailed Multi-Waypoint Inland Factory -> Origin Port Highway Route + 3D Factory Marker
    const oPort = MARITIME_PORTS[cor.origin] || MARITIME_PORTS.INNSA;
    const roadRoute = FACTORY_ROAD_ROUTES[cor.origin];
    if (oPort.factoryLat && oPort.factoryLon) {
      const roadPts = (roadRoute?.waypoints?.length ? roadRoute.waypoints : [
        { lat: oPort.factoryLat, lon: oPort.factoryLon },
        { lat: oPort.lat, lon: oPort.lon },
      ]).map((wp) => latLonToVec3(wp.lat, wp.lon, 1.008));

      const roadCurve = new THREE.CatmullRomCurve3(roadPts, false, "catmullrom", 0.25);
      const roadArc = new THREE.Mesh(
        new THREE.TubeGeometry(roadCurve, 28, 0.0032, 6, false),
        new THREE.MeshBasicMaterial({ color: 0x34d399, transparent: true, opacity: 0.95 })
      );
      routeGroup.add(roadArc);

      // Subtle highway intermediate waypoint dots (Toll / CFS)
      for (let i = 1; i < roadPts.length - 1; i++) {
        const stopDot = new THREE.Mesh(
          new THREE.SphereGeometry(0.0048, 8, 8),
          new THREE.MeshBasicMaterial({ color: 0xa7f3d0 })
        );
        stopDot.position.copy(roadPts[i]);
        routeGroup.add(stopDot);
      }

      // Miniature 3D Factory Marker oriented cleanly normal to Earth's surface
      const facSurface = latLonToVec3(oPort.factoryLat, oPort.factoryLon, 1.006);
      const facDir = facSurface.clone().normalize();
      const facMesh = buildMiniFactoryMesh();
      facMesh.position.copy(facSurface);
      facMesh.quaternion.setFromUnitVectors(upVec, facDir);
      facMesh.traverse((ch) => {
        if (ch.isMesh) {
          ch.userData = { placeCode: `FACTORY:${cor.origin}` };
          clickableFactoryMeshes.push(ch);
        }
      });
      routeGroup.add(facMesh);

      factoryPill.textContent = `Factory · ${oPort.factoryShort || "Plant"}`;
      factoryPill.title = `${oPort.factoryName} (${roadRoute ? `${roadRoute.totalKm} km road route` : "Inland link"}) — Click to view road corridor`;
      factoryMeta = {
        pos: facDir.clone().multiplyScalar(1.032),
        dir: facDir,
      };
    } else {
      factoryPill.classList.add("is-hidden");
      factoryPill.setAttribute("aria-hidden", "true");
    }

    // 2. Refined Razor-Crisp Sea Corridor Arcs (subtle silk core + soft glow sheath)
    const primaryCurve = buildRouteCurve(cor.primaryWaypoints, 1.012, 0.056);
    const rerouteCurve = buildRouteCurve(cor.rerouteWaypoints, 1.012, 0.072);

    const primaryCore = new THREE.Mesh(
      new THREE.TubeGeometry(primaryCurve, 64, isReroute ? 0.0022 : 0.0038, 6, false),
      new THREE.MeshBasicMaterial({
        color: isReroute ? 0x64748b : 0x7dd3fc,
        transparent: true,
        opacity: isReroute ? 0.28 : 0.92,
      })
    );
    const primaryGlow = new THREE.Mesh(
      new THREE.TubeGeometry(primaryCurve, 64, isReroute ? 0.004 : 0.0085, 6, false),
      new THREE.MeshBasicMaterial({
        color: 0x0ea5e9,
        transparent: true,
        opacity: isReroute ? 0.06 : 0.17,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    routeGroup.add(primaryCore, primaryGlow);

    const rerouteCore = new THREE.Mesh(
      new THREE.TubeGeometry(rerouteCurve, 64, isReroute ? 0.0040 : 0.0022, 6, false),
      new THREE.MeshBasicMaterial({
        color: isReroute ? 0xfcd34d : 0xf59e0b,
        transparent: true,
        opacity: isReroute ? 0.92 : 0.28,
      })
    );
    const rerouteGlow = new THREE.Mesh(
      new THREE.TubeGeometry(rerouteCurve, 64, isReroute ? 0.009 : 0.0045, 6, false),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        transparent: true,
        opacity: isReroute ? 0.18 : 0.06,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    routeGroup.add(rerouteCore, rerouteGlow);

    // 3. Minimal Subtle Telemetry Pulses (2 crisp gliding beacons instead of 8 noisy orbs)
    activeCurve = isReroute ? rerouteCurve : primaryCurve;
    const pulseMat = isReroute ? pulseMatReroute : pulseMatPrimary;
    for (let i = 0; i < 2; i++) {
      const orb = new THREE.Mesh(pulseGeo, pulseMat);
      routeGroup.add(orb);
      pulseOrbs.push({ mesh: orb, offset: i * 0.5 });
    }

    // 4. Port Beacon Highlighting
    const isHighRisk = riskLevel === "CRITICAL" || riskLevel === "HIGH";
    for (const pm of pinMeta) {
      const isEndpoint = pm.port.code === cor.origin || pm.port.code === cor.dest;
      const isChoke = pm.port.code === "SUEZ" || pm.port.code === "CAPE";
      pm.priority = isEndpoint ? 3 : isChoke ? 2 : 1;
      pm.pill.classList.toggle("is-active", isEndpoint);
      pm.pill.classList.toggle("is-muted", !isEndpoint && !isChoke);
      pm.spireMesh.scale.y = isEndpoint ? 1.35 : 0.9;
      if (pm.port.code === "SUEZ") {
        const alertColor = isHighRisk ? 0xef4444 : 0xf59e0b;
        pm.pinMesh.material.color.setHex(alertColor);
        pm.spireMesh.material.color.setHex(alertColor);
        pm.sonarRing.material.color.setHex(alertColor);
        pm.pill.classList.toggle("is-danger", isHighRisk);
        pm.pill.classList.toggle("is-warn", !isHighRisk);
      }
    }

    // 5. Sleek Scaled Container Vessel Model
    vesselGroup = buildDetailedVesselGroup(isReroute ? 0xf59e0b : 0x38bdf8, 0.92);
    routeGroup.add(vesselGroup);

    rebuildFleetOverlay();

    if (flyTo) {
      if (!detailOverlayOpen) {
        focusedPlaceCode = null;
        cameraLocked = false;
      }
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
    // Render realistic golden-hour 3D Local Digital Twin inside the SAME single WebGL canvas
    if (detailOverlayOpen && localDiorama) {
      localDiorama.render(renderer, now, dt, viewW, viewH, autoPaused);
      return;
    }
    if (detailOverlayOpen) return;

    const focusInside = containerEl.contains(document.activeElement);
    // Gentle drift ONLY in global Earth overview when camera is NOT locked on an inspected place
    if (!isDragging && !autoPaused && !cameraLocked && !pointerInside && !focusInside && camState.dist > 2.65) {
      camState.targetLon = ((camState.targetLon + dt * 0.35 + 540) % 360) - 180;
    }

    const ease = reduced ? 1 : Math.min(1, dt * 3.8);
    camState.lat += (camState.targetLat - camState.lat) * ease;
    camState.lon += shortestLonDelta(camState.lon, camState.targetLon) * ease;
    camState.dist += (camState.targetDist - camState.dist) * ease;

    savedGlobeCamera.lat = camState.lat;
    savedGlobeCamera.lon = camState.lon;
    savedGlobeCamera.dist = camState.dist;

    camera.position.copy(latLonToVec3(camState.lat, camState.lon, camState.dist));
    camera.lookAt(0, 0, 0);

    // Subtle Active Vessel + 2 Gentle Telemetry Pulses (lightweight & calm)
    if (activeCurve && vesselGroup) {
      if (!autoPaused) vesselT = (vesselT + dt * 0.022) % 1;
      const p = activeCurve.getPointAt(vesselT);
      const tangent = activeCurve.getTangentAt(vesselT);
      tangentLook.copy(p).addScaledVector(tangent, 0.08);
      vesselGroup.position.copy(p);
      vesselGroup.up.copy(p).normalize();
      vesselGroup.lookAt(tangentLook);

      for (const orb of pulseOrbs) {
        const pt = (vesselT + orb.offset) % 1;
        orb.mesh.position.copy(activeCurve.getPointAt(pt));
        const sc = 0.72 + Math.sin(pt * Math.PI) * 0.35;
        orb.mesh.scale.setScalar(sc);
      }
    }

    // Subtle Sonar Ring ONLY on the single focused node (or active origin) + Clean Pill Projection
    camDir.copy(camera.position).normalize();
    sortedPins.sort((a, b) => b.priority - a.priority);
    const placedBoxes = [];
    const padX = viewW < 420 ? 34 : 44;
    const padTop = viewW < 420 ? 58 : 54;
    const padBottom = viewW < 420 ? 64 : 62;
    const activePulseCode = focusedPlaceCode && !String(focusedPlaceCode).startsWith("FACTORY:")
      ? focusedPlaceCode
      : activeCorridor.origin;

    for (const pm of sortedPins) {
      const isPulseTarget = pm.port.code === activePulseCode;
      if (isPulseTarget) {
        const wave = autoPaused ? 0.35 : ((now * 0.00042) % 1);
        const ringScale = 0.9 + wave * 1.45;
        pm.sonarRing.scale.set(ringScale, ringScale, 1);
        pm.sonarRing.material.opacity = (1 - wave) * 0.65;
      } else {
        pm.sonarRing.material.opacity = 0;
      }

      const dot = pm.dir.dot(camDir);
      let visible = false;
      if (dot > 0.24) {
        projVec.copy(pm.pos).project(camera);
        const x = (projVec.x * 0.5 + 0.5) * viewW;
        const y = (-projVec.y * 0.5 + 0.5) * viewH;
        const inSafeZone = x >= padX && x <= viewW - padX && y >= padTop && y <= viewH - padBottom;
        const collides = placedBoxes.some((b) => Math.abs(x - b.x) < 62 && Math.abs(y - b.y) < 30);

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

    // Project Clickable Factory Pill offset cleanly below/right of Origin Port so they never collide
    if (factoryMeta) {
      const fDot = factoryMeta.dir.dot(camDir);
      let fVis = false;
      if (fDot > 0.28) {
        projVec.copy(factoryMeta.pos).project(camera);
        const fx = (projVec.x * 0.5 + 0.5) * viewW;
        const fy = (-projVec.y * 0.5 + 0.5) * viewH;
        if (fx >= 44 && fx <= viewW - 44 && fy >= 42 && fy <= viewH - 58) {
          fVis = true;
          factoryPill.style.transform = `translate(18%, -42%) translate(${fx.toFixed(1)}px, ${fy.toFixed(1)}px)`;
        }
      }
      factoryPill.classList.toggle("is-hidden", !fVis);
      factoryPill.setAttribute("aria-hidden", String(!fVis));
      factoryPill.tabIndex = fVis ? 0 : -1;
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
    if (detailOverlayOpen && localDiorama) {
      localDiorama.orbitBy(dx, dy);
      requestSingleRender();
      return;
    }
    if (dragDistance > 4) cameraLocked = true;
    camState.targetLon = ((camState.targetLon - dx * 0.34 + 540) % 360) - 180;
    camState.targetLat = THREE.MathUtils.clamp(camState.targetLat + dy * 0.28, -68, 72);
    requestSingleRender();
  };

  const onWheel = (e) => {
    e.preventDefault();
    if (transitionPhase === "rising" || transitionPhase === "switching") return;
    if (transitionPhase === "diving") {
      if (e.deltaY > 0) {
        cancelTransition();
        camState.targetDist = Math.min(4.2, camState.dist + 0.35);
        requestSingleRender();
      }
      return;
    }
    if (detailOverlayOpen && localDiorama) {
      localDiorama.zoomBy(e.deltaY > 0 ? 4.2 : -4.2);
      requestSingleRender();
      return;
    }
    cameraLocked = true;
    const delta = e.deltaY > 0 ? 0.26 : -0.26;
    const nextDist = THREE.MathUtils.clamp(camState.targetDist + delta, 1.58, 4.2);
    camState.targetDist = nextDist;
    if (delta < 0 && nextDist <= 1.78 && !detailOverlayOpen) {
      const nearest = findNearestPlaceToCamera();
      focusPlaceInternal(nearest, { openDetail: true });
      return;
    }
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
    if (detailOverlayOpen) return;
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
      if (clickableFactoryMeshes.length) {
        const facHits = raycaster.intersectObjects(clickableFactoryMeshes, false);
        if (facHits.length > 0) {
          const facCode = facHits[0].object.userData?.placeCode || `FACTORY:${activeCorridor.origin}`;
          focusPlaceInternal(facCode, { openDetail: true });
          if (onSelectPort) {
            const op = MARITIME_PORTS[activeCorridor.origin] || MARITIME_PORTS.INNSA;
            onSelectPort({ ...op, code: facCode, role: "factory", name: op.factoryName || "Factory Dispatch" });
          }
          return;
        }
      }
      if (onSelectPort) {
        const hits = raycaster.intersectObjects(clickablePins, false);
        if (hits.length > 0) {
          const code = hits[0].object.userData?.portCode;
          if (code && MARITIME_PORTS[code]) {
            focusPlaceInternal(code, { openDetail: true });
            onSelectPort(MARITIME_PORTS[code]);
          }
        }
      }
    }
  };

  const onPointerCancel = (e) => { endDrag(e); };
  const onPointerEnter = () => { pointerInside = true; };
  const onPointerLeave = () => { pointerInside = false; };

  const onKeyDown = (e) => {
    if (detailOverlayOpen && localDiorama) {
      if (e.key === "ArrowLeft") { e.preventDefault(); localDiorama.orbitBy(36, 0); requestSingleRender(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); localDiorama.orbitBy(-36, 0); requestSingleRender(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); localDiorama.orbitBy(0, 24); requestSingleRender(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); localDiorama.orbitBy(0, -24); requestSingleRender(); }
      return;
    }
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
    cancelTransition();
    cancelAnimationFrame(rafId);
    cancelAnimationFrame(resizeRafId);
    resizeObserver.disconnect();
    renderer.domElement.removeEventListener("pointerdown", onPointerDown);
    renderer.domElement.removeEventListener("pointermove", onPointerMove);
    renderer.domElement.removeEventListener("pointerup", onPointerUp);
    renderer.domElement.removeEventListener("pointercancel", onPointerCancel);
    renderer.domElement.removeEventListener("wheel", onWheel);
    renderer.domElement.removeEventListener("webglcontextlost", onContextLost);
    containerEl.removeEventListener("pointerenter", onPointerEnter);
    containerEl.removeEventListener("pointerleave", onPointerLeave);
    containerEl.removeEventListener("keydown", onKeyDown);
    if (localDiorama) {
      localDiorama.dispose();
      localDiorama = null;
    }
    disposeLocalEnvForRenderer(renderer);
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
    if (diveVeil.parentNode) diveVeil.parentNode.removeChild(diveVeil);
    if (handle) {
      activeHandles.delete(handle);
      if (activeGlobeHandle === handle) activeGlobeHandle = null;
    }
  }

  const onContextLost = (e) => {
    e.preventDefault();
    if (detailOverlayOpen && onZoomDetailChange) {
      onZoomDetailChange({ open: false, placeCode: null, reason: "context-lost" });
    }
    teardownGlobe(true);
    renderGlobeFallback(containerEl, activeCorridor, routeMode, "Graphics context paused by browser.");
  };

  renderer.domElement.style.cursor = "grab";
  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerup", onPointerUp);
  renderer.domElement.addEventListener("pointercancel", onPointerCancel);
  renderer.domElement.addEventListener("wheel", onWheel, { passive: false });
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
      if (nextOpts.flyTo) cancelTransition();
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
      cancelTransition();
      focusStageIdx = typeof stageIdx === "number" ? stageIdx : null;
      cameraLocked = true;
      const oPort = MARITIME_PORTS[activeCorridor.origin] || MARITIME_PORTS.INNSA;
      const dPort = MARITIME_PORTS[activeCorridor.dest] || MARITIME_PORTS.NLRTM;
      if (stageIdx === 0 || stageIdx === 1) focusedPlaceCode = `FACTORY:${oPort.code}`;
      else if (stageIdx === 2 || stageIdx === 3) focusedPlaceCode = oPort.code;
      else if (stageIdx === 4) focusedPlaceCode = routeMode === "reroute" ? "CAPE" : "SUEZ";
      else if (stageIdx === 5 || stageIdx === 6) focusedPlaceCode = dPort.code;
      const f = getTargetFocus(activeCorridor, routeMode, focusStageIdx);
      camState.targetLat = f.lat;
      camState.targetLon = f.lon;
      if (typeof f.dist === "number") camState.targetDist = f.dist;
      requestSingleRender();
    },
    focusPlace(placeCode, opts = {}) {
      focusPlaceInternal(placeCode, opts);
    },
    zoomOutToEarth() {
      if (transitionPhase === "rising") return;
      clearDiveTimers();
      const mySeq = ++transitionSeq;
      const f = getTargetFocus(activeCorridor, routeMode, null);

      const finishReturn = () => {
        if (disposed || mySeq !== transitionSeq) return;
        deactivateLocalDiorama();
        focusedPlaceCode = null;
        cameraLocked = false;
        camState.dist = reduced ? Math.max(2.75, f.dist) : 1.56;
        camState.targetLat = f.lat;
        camState.targetLon = f.lon;
        camState.targetDist = Math.max(2.75, f.dist);
        if (onZoomDetailChange) onZoomDetailChange({ open: false, placeCode: null, reason: "zoom-out" });
        requestSingleRender();
        transitionTimers.push(
          setTimeout(() => {
            if (!disposed && mySeq === transitionSeq) {
              diveVeil.classList.remove("is-active");
              transitionPhase = "idle";
              transitionTargetPlace = null;
            }
          }, 60)
        );
      };

      if (reduced || !detailOverlayOpen || !localDiorama) {
        transitionPhase = "idle";
        transitionTargetPlace = null;
        diveVeil.classList.remove("is-active");
        finishReturn();
        return;
      }

      // Smooth drone ascent + atmospheric cloud veil -> Orbital Earth graceful pull-back
      transitionPhase = "rising";
      transitionTargetPlace = null;
      localDiorama.startPullOutAscent();
      diveVeil.classList.add("is-active");
      transitionTimers.push(setTimeout(finishReturn, 290));
    },
    setDetailOverlayOpen(isOpen, placeCode = null) {
      if (isOpen && placeCode) {
        activateLocalDiorama(placeCode);
      } else if (!isOpen) {
        cancelTransition();
        deactivateLocalDiorama();
      } else {
        detailOverlayOpen = Boolean(isOpen);
        if (!detailOverlayOpen) requestSingleRender();
      }
    },
    focusLocalLandmark(landmarkId) {
      if (localDiorama) {
        localDiorama.focusLandmark(landmarkId);
        requestSingleRender();
      }
    },
    setLocalPov(povMode) {
      if (localDiorama) {
        localDiorama.setPovMode(povMode);
        requestSingleRender();
      }
    },
    setShowAllFleet(val) {
      showAllFleet = Boolean(val);
      rebuildFleetOverlay();
      requestSingleRender();
    },
    zoom(delta) {
      if (transitionPhase === "rising" || transitionPhase === "switching") return;
      if (transitionPhase === "diving") {
        if (delta > 0) {
          cancelTransition();
          camState.targetDist = Math.min(4.2, camState.dist + delta);
          requestSingleRender();
        }
        return;
      }
      if (detailOverlayOpen && localDiorama) {
        localDiorama.zoomBy(delta * 14);
        requestSingleRender();
        return;
      }
      cameraLocked = true;
      const nextDist = THREE.MathUtils.clamp(camState.targetDist + delta, 1.58, 4.2);
      camState.targetDist = nextDist;
      if (delta < 0 && nextDist <= 1.78 && !detailOverlayOpen) {
        const nearest = findNearestPlaceToCamera();
        focusPlaceInternal(nearest, { openDetail: true });
        return;
      }
      requestSingleRender();
    },
    resetView() {
      cancelTransition();
      deactivateLocalDiorama();
      focusedPlaceCode = null;
      cameraLocked = false;
      focusStageIdx = null;
      const f = getTargetFocus(activeCorridor, routeMode, null);
      camState.targetLat = f.lat;
      camState.targetLon = f.lon;
      camState.targetDist = f.dist;
      if (onZoomDetailChange) onZoomDetailChange({ open: false, placeCode: null, reason: "reset" });
      requestSingleRender();
    },
    togglePause() {
      autoPaused = !autoPaused;
      if (!autoPaused) {
        cameraLocked = false;
        if (!loopActive && !disposed) {
          loopActive = true;
          lastTime = performance.now();
          rafId = requestAnimationFrame(tick);
        }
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
  if (action === "zoom-in") activeGlobeHandle.zoom(-0.38);
  else if (action === "zoom-out") activeGlobeHandle.zoom(0.38);
  else if (action === "reset") activeGlobeHandle.resetView();
  else if (action === "toggle-pause") return activeGlobeHandle.togglePause();
  else if (action === "focus-stage") activeGlobeHandle.focusStage(payload);
  else if (action === "focus-place") activeGlobeHandle.focusPlace(payload?.code ?? payload, payload?.opts || {});
  else if (action === "zoom-out-earth") activeGlobeHandle.zoomOutToEarth();
  else if (action === "set-detail-open") {
    if (payload && typeof payload === "object") activeGlobeHandle.setDetailOverlayOpen(payload.open, payload.placeCode);
    else activeGlobeHandle.setDetailOverlayOpen(payload);
  }
  else if (action === "local-focus") activeGlobeHandle.focusLocalLandmark(payload);
  else if (action === "local-pov") activeGlobeHandle.setLocalPov(payload);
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
