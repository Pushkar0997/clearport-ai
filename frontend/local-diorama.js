/**
 * ClearPort — Photorealistic Late-Afternoon Golden-Hour 3D Digital Twin Engine
 *
 * Engineered for AAA game-grade coastal realism inside the unified single-canvas
 * WebGLRenderer (`canvas count === 1`):
 *   - Physical Rayleigh + Mie late-afternoon sky dome with drifting GLSL FBM volumetric clouds
 *   - Cached PMREM environment map (`scene.environment`) for physically-based steel, glass & ocean reflections
 *   - Real-time `PCFSoftShadowMap` golden-hour raking shadows + soft contact-AO shadows under every vehicle
 *   - High-frequency procedural PBR diffuse + bump + roughness maps (weathered asphalt, sun-bleached concrete,
 *     geological basalt/laterite/grass terrain, architectural standing-seam siding, corrugated ISO steel,
 *     alpha-tested botanical leaf canopy clusters)
 *   - Detailed multi-part articulated semi-trucks (wheels, axles, aerodynamic hood, chrome grille, reflective
 *     tinted windshield, exhaust stacks, mudguards, weathered 40ft container), realistic multi-deck ships,
 *     and articulated Ship-to-Shore gantry cranes with weighted industrial hoist motion
 *   - Critically-damped cinema gimbal camera (`smoothDamp`) with gentle elevated arc flights — zero jarring snaps!
 */

import * as THREE from "/vendor/three.module.min.js";
import { FACTORY_ROAD_ROUTES, MARITIME_PORTS, PORT_LOCAL_INTEL } from "/corridors.js?v=20261220f";

// ---------------------------------------------------------------------------
// Deterministic Noise Helpers for High-Frequency Procedural PBR Textures
// ---------------------------------------------------------------------------

function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x, y, octaves = 4) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise2(x * freq, y * freq);
    freq *= 2.03;
    amp *= 0.5;
  }
  return val;
}

// ---------------------------------------------------------------------------
// Cached Photorealistic Procedural PBR Textures (Diffuse, Bump, Roughness, Foliage)
// ---------------------------------------------------------------------------

let cachedAssets = null;
const cachedEnvMaps = new WeakMap();

function getCachedPbrTextures() {
  if (cachedAssets) return cachedAssets;

  let seed = 48271;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // 1. Weathered Sun-Baked 4-Lane Asphalt Highway (Diffuse + Bump + Roughness)
  const roadCanvas = document.createElement("canvas");
  roadCanvas.width = 512;
  roadCanvas.height = 512;
  const rctx = roadCanvas.getContext("2d");
  rctx.fillStyle = "#3f434a";
  rctx.fillRect(0, 0, 512, 512);

  // Fine mineral tarmac aggregate grain + subtle bitumen patch variation
  for (let i = 0; i < 16000; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const v = 48 + Math.floor(rand() * 34);
    rctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    rctx.fillRect(x, y, 2, 2);
  }
  // Realistic dusty laterite shoulders on outer margins
  const leftDust = rctx.createLinearGradient(0, 0, 38, 0);
  leftDust.addColorStop(0, "rgba(138, 114, 90, 0.72)");
  leftDust.addColorStop(1, "rgba(138, 114, 90, 0)");
  rctx.fillStyle = leftDust;
  rctx.fillRect(0, 0, 38, 512);
  const rightDust = rctx.createLinearGradient(474, 0, 512, 0);
  rightDust.addColorStop(0, "rgba(138, 114, 90, 0)");
  rightDust.addColorStop(1, "rgba(138, 114, 90, 0.72)");
  rctx.fillStyle = rightDust;
  rctx.fillRect(474, 0, 38, 512);

  // Darkened polished rubber tire-track channels
  rctx.fillStyle = "rgba(24, 26, 30, 0.34)";
  [104, 184, 328, 408].forEach((tx) => rctx.fillRect(tx - 18, 0, 36, 512));

  // Realistic slightly weathered sun-faded road markings (never neon)
  rctx.fillStyle = "rgba(226, 224, 214, 0.82)";
  rctx.fillRect(36, 0, 6, 512);
  rctx.fillRect(470, 0, 6, 512);
  // Warm weathered ochre-amber center double divider
  rctx.fillStyle = "rgba(218, 168, 68, 0.88)";
  rctx.fillRect(247, 0, 5, 512);
  rctx.fillRect(260, 0, 5, 512);
  // Dashed lane separators
  rctx.fillStyle = "rgba(228, 226, 218, 0.78)";
  for (let y = 14; y < 512; y += 64) {
    rctx.fillRect(144, y, 5, 30);
    rctx.fillRect(363, y, 5, 30);
  }
  // Subtle micro-wear speckles over paint lines so paint looks driven-on
  for (let i = 0; i < 600; i++) {
    rctx.fillStyle = "rgba(56, 60, 66, 0.45)";
    rctx.fillRect(rand() * 512, rand() * 512, 3, 2);
  }
  const asphaltTex = new THREE.CanvasTexture(roadCanvas);
  asphaltTex.wrapS = THREE.RepeatWrapping;
  asphaltTex.wrapT = THREE.RepeatWrapping;
  asphaltTex.colorSpace = THREE.SRGBColorSpace;
  asphaltTex.anisotropy = 4;

  // Asphalt micro-bump map for grazing golden sun specular glint
  const roadBumpCanvas = document.createElement("canvas");
  roadBumpCanvas.width = 256;
  roadBumpCanvas.height = 256;
  const rbCtx = roadBumpCanvas.getContext("2d");
  const rbImg = rbCtx.createImageData(256, 256);
  for (let i = 0; i < rbImg.data.length; i += 4) {
    const v = 90 + Math.floor(rand() * 110);
    rbImg.data[i] = v;
    rbImg.data[i + 1] = v;
    rbImg.data[i + 2] = v;
    rbImg.data[i + 3] = 255;
  }
  rbCtx.putImageData(rbImg, 0, 0);
  const asphaltBump = new THREE.CanvasTexture(roadBumpCanvas);
  asphaltBump.wrapS = THREE.RepeatWrapping;
  asphaltBump.wrapT = THREE.RepeatWrapping;

  // 2. Sun-Bleached Maritime Concrete Quay & Container Yard Apron
  const concCanvas = document.createElement("canvas");
  concCanvas.width = 512;
  concCanvas.height = 512;
  const cctx = concCanvas.getContext("2d");
  cctx.fillStyle = "#8a8a84";
  cctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 4) {
    for (let x = 0; x < 512; x += 4) {
      const n = fbm2(x * 0.035, y * 0.035, 3);
      const v = Math.floor(114 + n * 42);
      cctx.fillStyle = `rgb(${v},${v - 1},${v - 5})`;
      cctx.fillRect(x, y, 4, 4);
    }
  }
  // Slab expansion joints & weathered crane track stains
  cctx.strokeStyle = "rgba(52, 55, 58, 0.36)";
  cctx.lineWidth = 2;
  for (let g = 0; g <= 512; g += 64) {
    cctx.beginPath(); cctx.moveTo(g, 0); cctx.lineTo(g, 512); cctx.stroke();
    cctx.beginPath(); cctx.moveTo(0, g); cctx.lineTo(512, g); cctx.stroke();
  }
  // Faded maritime yellow safety lane borders
  cctx.strokeStyle = "rgba(214, 172, 66, 0.45)";
  cctx.lineWidth = 4;
  cctx.strokeRect(12, 12, 488, 488);
  const concreteTex = new THREE.CanvasTexture(concCanvas);
  concreteTex.wrapS = THREE.RepeatWrapping;
  concreteTex.wrapT = THREE.RepeatWrapping;
  concreteTex.colorSpace = THREE.SRGBColorSpace;
  concreteTex.anisotropy = 4;

  // 3. Weathered Corrugated Steel ISO Container Texture (Diffuse + Bump)
  const ribCanvas = document.createElement("canvas");
  ribCanvas.width = 256;
  ribCanvas.height = 128;
  const bctx = ribCanvas.getContext("2d");
  bctx.fillStyle = "#d8dce0";
  bctx.fillRect(0, 0, 256, 128);
  for (let x = 0; x < 256; x += 12) {
    bctx.fillStyle = "rgba(22, 28, 36, 0.28)";
    bctx.fillRect(x, 8, 4, 112);
    bctx.fillStyle = "rgba(255, 255, 255, 0.24)";
    bctx.fillRect(x + 4, 8, 3, 112);
  }
  // Top/bottom steel structural rails & subtle weathering grime at bottom edge
  bctx.fillStyle = "rgba(28, 34, 42, 0.34)";
  bctx.fillRect(0, 0, 256, 9);
  bctx.fillRect(0, 118, 256, 10);
  const rustGrad = bctx.createLinearGradient(0, 92, 0, 128);
  rustGrad.addColorStop(0, "rgba(88, 62, 44, 0)");
  rustGrad.addColorStop(1, "rgba(88, 62, 44, 0.28)");
  bctx.fillStyle = rustGrad;
  bctx.fillRect(0, 92, 256, 36);
  // Subtle crisp white ISO code stencil patch
  bctx.fillStyle = "rgba(250, 250, 248, 0.78)";
  bctx.fillRect(198, 20, 42, 6);
  bctx.fillRect(212, 30, 28, 4);
  const corrugatedTex = new THREE.CanvasTexture(ribCanvas);
  corrugatedTex.colorSpace = THREE.SRGBColorSpace;

  // 4. Realistic Architectural Industrial Cladding & Reflective Glass Facade
  const facCanvas = document.createElement("canvas");
  facCanvas.width = 512;
  facCanvas.height = 256;
  const fctx = facCanvas.getContext("2d");
  // Concrete lower dado + galvanized architectural metal upper panels
  fctx.fillStyle = "#b5b4ae";
  fctx.fillRect(0, 172, 512, 84);
  fctx.fillStyle = "#cfd5dc";
  fctx.fillRect(0, 0, 512, 172);
  for (let x = 0; x < 512; x += 12) {
    fctx.fillStyle = x % 24 === 0 ? "rgba(38, 48, 60, 0.14)" : "rgba(255, 255, 255, 0.12)";
    fctx.fillRect(x, 0, 4, 172);
  }
  // Subtle industrial blue-slate architectural fascia band
  fctx.fillStyle = "#2b4560";
  fctx.fillRect(0, 0, 512, 24);
  // Realistic recessed dark-tinted clerestory glass windows with aluminum mullions (zero cartoon neon yellow!)
  for (let col = 22; col < 490; col += 58) {
    fctx.fillStyle = "#1b2c3d";
    fctx.fillRect(col, 48, 44, 52);
    // Warm sunlit sky reflection gradient inside glass pane
    const gl = fctx.createLinearGradient(col, 48, col, 100);
    gl.addColorStop(0, "rgba(130, 178, 214, 0.42)");
    gl.addColorStop(0.55, "rgba(242, 204, 152, 0.24)");
    gl.addColorStop(1, "rgba(28, 40, 54, 0.65)");
    fctx.fillStyle = gl;
    fctx.fillRect(col + 2, 50, 40, 48);
    // Aluminum frame mullions
    fctx.strokeStyle = "#8a949e";
    fctx.lineWidth = 2;
    fctx.strokeRect(col, 48, 44, 52);
    fctx.beginPath();
    fctx.moveTo(col + 22, 48); fctx.lineTo(col + 22, 100);
    fctx.stroke();
  }
  // Industrial corrugated steel loading bay rolling shutters along bottom dado
  for (let bay = 26; bay < 480; bay += 92) {
    fctx.fillStyle = "#5a636d";
    fctx.fillRect(bay, 182, 56, 74);
    for (let sy = 186; sy < 254; sy += 6) {
      fctx.fillStyle = "rgba(20, 26, 32, 0.34)";
      fctx.fillRect(bay, sy, 56, 2);
    }
    // Hazard frame stripes beside loading dock
    fctx.fillStyle = "#c9963a";
    fctx.fillRect(bay - 4, 182, 4, 74);
    fctx.fillRect(bay + 56, 182, 4, 74);
  }
  const buildingTex = new THREE.CanvasTexture(facCanvas);
  buildingTex.wrapS = THREE.RepeatWrapping;
  buildingTex.wrapT = THREE.ClampToEdgeWrapping;
  buildingTex.colorSpace = THREE.SRGBColorSpace;
  buildingTex.anisotropy = 4;

  // 5. High-Frequency Geological Terrain Detail Texture (Rocky Basalt, Grass, Soil Micro-Detail)
  const terCanvas = document.createElement("canvas");
  terCanvas.width = 512;
  terCanvas.height = 512;
  const tctx = terCanvas.getContext("2d");
  const tImg = tctx.createImageData(512, 512);
  for (let y = 0; y < 512; y++) {
    for (let x = 0; x < 512; x++) {
      const n1 = fbm2(x * 0.045, y * 0.045, 4);
      const n2 = valueNoise2(x * 0.28, y * 0.28);
      const v = Math.floor(158 + (n1 - 0.5) * 86 + (n2 - 0.5) * 44);
      const idx = (y * 512 + x) * 4;
      tImg.data[idx] = Math.min(255, Math.max(80, v + 6));
      tImg.data[idx + 1] = Math.min(255, Math.max(80, v + 3));
      tImg.data[idx + 2] = Math.min(255, Math.max(70, v - 8));
      tImg.data[idx + 3] = 255;
    }
  }
  tctx.putImageData(tImg, 0, 0);
  const terrainDetailTex = new THREE.CanvasTexture(terCanvas);
  terrainDetailTex.wrapS = THREE.RepeatWrapping;
  terrainDetailTex.wrapT = THREE.RepeatWrapping;
  terrainDetailTex.repeat.set(16, 14);
  terrainDetailTex.colorSpace = THREE.SRGBColorSpace;
  terrainDetailTex.anisotropy = 4;

  // 6. Botanical Leafy Foliage Cluster Alpha-Tested Card Texture (Replaces Low-Poly Cones/Balls!)
  const leafCanvas = document.createElement("canvas");
  leafCanvas.width = 256;
  leafCanvas.height = 256;
  const lctx = leafCanvas.getContext("2d");
  lctx.clearRect(0, 0, 256, 256);
  // Subtle organic dark branches
  lctx.strokeStyle = "#3a2d20";
  lctx.lineWidth = 6;
  lctx.lineCap = "round";
  lctx.beginPath();
  lctx.moveTo(128, 248); lctx.lineTo(128, 118);
  lctx.moveTo(128, 185); lctx.lineTo(80, 130);
  lctx.moveTo(128, 175); lctx.lineTo(176, 124);
  lctx.stroke();
  // Layered organic leaf dabs with sunlit top & shaded undersides
  const leafShades = ["#2a3e24", "#364f2c", "#446036", "#536e3f", "#24361f"];
  for (let i = 0; i < 160; i++) {
    const angle = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.65) * 84;
    const cx = 128 + Math.cos(angle) * rad * 1.05;
    const cy = 108 + Math.sin(angle) * rad * 0.85;
    const rx = 10 + rand() * 16;
    const ry = 7 + rand() * 11;
    // Top leaves catch warm sun, lower leaves darker shaded
    const shadeIdx = cy < 95 ? (rand() > 0.4 ? 3 : 2) : cy > 140 ? 4 : Math.floor(rand() * 3);
    lctx.fillStyle = leafShades[shadeIdx];
    lctx.beginPath();
    lctx.ellipse(cx, cy, rx, ry, rand() * Math.PI, 0, Math.PI * 2);
    lctx.fill();
  }
  const foliageTex = new THREE.CanvasTexture(leafCanvas);
  foliageTex.colorSpace = THREE.SRGBColorSpace;

  // 7. Soft Contact-AO Shadow Decal Texture (grounds vehicles & ships realistically!)
  const aoCanvas = document.createElement("canvas");
  aoCanvas.width = 128;
  aoCanvas.height = 128;
  const actx = aoCanvas.getContext("2d");
  const aoGrad = actx.createRadialGradient(64, 64, 8, 64, 64, 60);
  aoGrad.addColorStop(0, "rgba(10, 14, 20, 0.72)");
  aoGrad.addColorStop(0.55, "rgba(10, 14, 20, 0.34)");
  aoGrad.addColorStop(1, "rgba(10, 14, 20, 0)");
  actx.fillStyle = aoGrad;
  actx.fillRect(0, 0, 128, 128);
  const contactAoTex = new THREE.CanvasTexture(aoCanvas);

  // 8. Soft Warm Sunlight / Lamp Atmospheric Halo Texture
  const glowCanvas = document.createElement("canvas");
  glowCanvas.width = 128;
  glowCanvas.height = 128;
  const gctx = glowCanvas.getContext("2d");
  const gGrad = gctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  gGrad.addColorStop(0, "rgba(255, 245, 220, 0.92)");
  gGrad.addColorStop(0.32, "rgba(255, 214, 152, 0.38)");
  gGrad.addColorStop(0.72, "rgba(245, 178, 96, 0.08)");
  gGrad.addColorStop(1, "rgba(245, 178, 96, 0)");
  gctx.fillStyle = gGrad;
  gctx.fillRect(0, 0, 128, 128);
  const glowTex = new THREE.CanvasTexture(glowCanvas);
  glowTex.colorSpace = THREE.SRGBColorSpace;

  const textureSet = new Set([
    asphaltTex,
    asphaltBump,
    concreteTex,
    corrugatedTex,
    buildingTex,
    terrainDetailTex,
    foliageTex,
    contactAoTex,
    glowTex,
  ]);
  cachedAssets = {
    asphaltTex,
    asphaltBump,
    concreteTex,
    corrugatedTex,
    buildingTex,
    terrainDetailTex,
    foliageTex,
    contactAoTex,
    glowTex,
    textureSet,
  };
  return cachedAssets;
}

// Authentic weathered global shipping container colors (realistic natural saturation — ZERO neon!)
const REAL_CONTAINER_PALETTE = [
  0x4f7696, // Weathered Maersk Ice-Blue
  0x8b3a2e, // Aged Hamburg-Sud Oxide Red
  0xb5682b, // Sun-faded Hapag-Lloyd Ochre Orange
  0x2e5b52, // Evergreen Weathered Sea-Green
  0x3d4854, // Industrial Slate Steel
  0x355078, // Aged CMA CGM Navy
  0xd3d5d0, // Off-White Reefer
  0x7a4c36, // Weathered Brown Oxide
];

// ---------------------------------------------------------------------------
// Real-Time Physical Late-Afternoon Golden-Hour Sky Dome + Volumetric FBM Clouds
// ---------------------------------------------------------------------------

function buildPhotorealSkyDome(sunDir) {
  const geo = new THREE.SphereGeometry(210, 40, 24);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uZenith: { value: new THREE.Color(0x1e4d82) },
      uMidSky: { value: new THREE.Color(0x6196c4) },
      uHorizon: { value: new THREE.Color(0xdcc7b0) },
      uSunGlow: { value: new THREE.Color(0xffdfa8) },
      uCloudBright: { value: new THREE.Color(0xfff1dc) },
      uCloudShade: { value: new THREE.Color(0x7c8ea6) },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uSunGlow;
      uniform vec3 uCloudBright;
      uniform vec3 uCloudShade;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.04 + vec2(13.7, -7.3);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vDir);
        vec3 sDir = normalize(uSunDir);
        float h = clamp(d.y, 0.0, 1.0);

        // Natural Rayleigh atmospheric gradient (coastal late afternoon)
        vec3 sky = mix(uHorizon, uMidSky, smoothstep(0.0, 0.24, h));
        sky = mix(sky, uZenith, smoothstep(0.18, 0.85, h));

        // Warm Mie forward-scattering around low coastal sun (strict GLSL ES pow base >= 0.0001)
        float sunDot = max(dot(d, sDir), 0.0001);
        float mieWide = pow(sunDot, 5.0) * 0.42;
        float mieTight = pow(sunDot, 48.0) * 0.72;
        float sunDisc = smoothstep(0.9985, 0.9996, sunDot) * 2.2;
        sky += uSunGlow * (mieWide + mieTight + sunDisc) * smoothstep(-0.06, 0.12, d.y);

        // Gently drifting realistic late-afternoon cumulus & cirrus cloud deck
        if (d.y > 0.025) {
          vec2 cloudUv = d.xz / (d.y + 0.18) * 1.45 + vec2(uTime * 0.008, uTime * 0.003);
          float c1 = fbm(cloudUv);
          float c2 = fbm(cloudUv * 2.2 - vec2(uTime * 0.005, 0.0));
          float density = smoothstep(0.49, 0.82, c1 * 0.75 + c2 * 0.25);
          // Fade clouds smoothly into distant horizon haze
          density *= smoothstep(0.025, 0.18, d.y) * smoothstep(0.95, 0.35, d.y);
          // Sunlit warm golden rim on sun-facing clouds + cool shadow base
          float silverLining = pow(sunDot, 3.0) * 0.65 + (1.0 - c2) * 0.35;
          vec3 cloudCol = mix(uCloudShade, uCloudBright, clamp(silverLining, 0.0, 1.0));
          cloudCol += uSunGlow * pow(sunDot, 6.0) * 0.38;
          sky = mix(sky, cloudCol, clamp(density * 0.85, 0.0, 0.88));
        } else {
          // Seamless horizon continuity down into lower ocean bounce
          sky = mix(uHorizon, vec3(0.14, 0.28, 0.40), smoothstep(0.025, -0.25, d.y));
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  return { mesh: new THREE.Mesh(geo, mat), material: mat };
}

function getOrBuildPmremEnvMap(renderer, sunDir) {
  if (!renderer) return null;
  const cached = cachedEnvMaps.get(renderer);
  if (cached) return cached.texture;
  try {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new THREE.Scene();
    const sky = buildPhotorealSkyDome(sunDir);
    envScene.add(sky.mesh);
    // CRITICAL: far = 400 (default is 100!) so the r = 210 sky dome is captured for golden-hour IBL reflections!
    const rt = pmrem.fromScene(envScene, 0.035, 0.1, 400);
    sky.mesh.geometry.dispose();
    sky.material.dispose();
    pmrem.dispose();
    cachedEnvMaps.set(renderer, rt);
    return rt.texture;
  } catch (err) {
    console.warn("ClearPort 3D PMREM fallback:", err);
    return null;
  }
}

export function disposeLocalEnvForRenderer(renderer) {
  if (!renderer) return;
  const rt = cachedEnvMaps.get(renderer);
  if (rt) {
    try {
      rt.dispose();
    } catch { /* non-fatal */ }
    cachedEnvMaps.delete(renderer);
  }
}

// ---------------------------------------------------------------------------
// Photorealistic Coastal Ocean Water Shader (Multi-Swell + Subsurface Teal + Sun Glitter)
// ---------------------------------------------------------------------------

function buildPhotorealOcean(width, depth, sunDir, foamEdgeCoord = null, foamAxis = "x") {
  const geo = new THREE.PlaneGeometry(width, depth, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uDeepWater: { value: new THREE.Color(0x0b314d) },
      uSubsurfaceTeal: { value: new THREE.Color(0x1b627b) },
      uSkyReflect: { value: new THREE.Color(0x88b4d8) },
      uSunColor: { value: new THREE.Color(0xffe1b0) },
      uFogColor: { value: new THREE.Color(0xc5ced6) },
      uFogDensity: { value: 0.0052 },
      uFoamEdge: { value: foamEdgeCoord !== null ? foamEdgeCoord : 9999.0 },
      uFoamAxis: { value: foamAxis === "z" ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uDeepWater;
      uniform vec3 uSubsurfaceTeal;
      uniform vec3 uSkyReflect;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uFoamEdge;
      uniform float uFoamAxis;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz;
        float t = uTime * 0.78;
        // Layered realistic coastal sea swells + high-frequency capillary ripples
        float w1 = sin(p.x * 0.36 + p.y * 0.24 + t * 1.15);
        float w2 = cos(p.x * 0.72 - p.y * 0.58 + t * 1.55);
        float w3 = sin(p.x * 1.65 + p.y * 1.42 - t * 2.05);
        float w4 = cos(p.x * 3.4 - p.y * 2.9 + t * 2.65);
        float w5 = sin(p.x * 6.2 + p.y * 5.4 - t * 3.1);

        vec3 n = normalize(vec3(
          w1 * 0.05 + w2 * 0.036 + w3 * 0.022 + w4 * 0.012 + w5 * 0.007,
          1.0,
          w1 * 0.038 - w2 * 0.044 + w3 * 0.024 - w4 * 0.011 + w5 * 0.006
        ));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 sunDir = normalize(uSunDir);
        float ndv = clamp(dot(n, viewDir), 0.0, 0.9999);
        float fresnel = 0.04 + 0.96 * pow(max(1.0 - ndv, 0.0001), 4.2);

        // Coastal subsurface emerald-teal scatter through sunlit wave crests
        float crest = clamp(0.45 + w1 * 0.22 + w2 * 0.14, 0.0, 1.0);
        vec3 baseCol = mix(uDeepWater, uSubsurfaceTeal, crest);
        float reflSun = max(dot(reflect(-viewDir, n), sunDir), 0.0001);
        vec3 reflectCol = mix(uSkyReflect, uSunColor, pow(reflSun, 4.0) * 0.45);
        vec3 waterCol = mix(baseCol, reflectCol, clamp(fresnel * 0.85, 0.0, 0.86));

        // Blazing realistic golden-hour sun glitter path on ocean waves
        vec3 halfVec = normalize(sunDir + viewDir);
        float ndh = max(dot(n, halfVec), 0.0001);
        float specBroad = pow(ndh, 48.0) * 0.45;
        float specGlint = pow(ndh, 340.0) * 2.1;
        waterCol += uSunColor * (specBroad + specGlint);

        // Realistic coastal surf & seawall whitewater lapping
        if (uFoamEdge < 5000.0) {
          float coord = mix(vWorldPos.x, vWorldPos.z, uFoamAxis);
          float distToEdge = abs(coord - uFoamEdge);
          float surfWave = 0.55 + 0.45 * sin(p.y * 1.15 + p.x * 1.15 - t * 2.0 + w3 * 1.4);
          float foamBand = smoothstep(2.8, 0.0, distToEdge) * surfWave;
          float innerFoam = smoothstep(0.75, 0.0, distToEdge);
          waterCol = mix(waterCol, vec3(0.89, 0.93, 0.95), clamp(foamBand * 0.55 + innerFoam * 0.45, 0.0, 0.82));
        }

        // Exponential aerial haze matching scene.fog
        float dist = length(cameraPosition - vWorldPos);
        float fd = dist * uFogDensity;
        float fogFactor = 1.0 - exp(-(fd * fd));
        waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 0.9));

        gl_FragColor = vec4(waterCol, 1.0);
      }
    `,
    fog: false,
  });
  return { mesh: new THREE.Mesh(geo, mat), material: mat };
}

// ---------------------------------------------------------------------------
// High-Detail Realistic Maritime & Industrial Vehicle / Prop Builders
// ---------------------------------------------------------------------------

function buildDetailedContainerShip(textures, { length = 24, width = 4.2, hullColor = 0x1d2b3a, withWake = false } = {}) {
  const ship = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.48, metalness: 0.42 });
  const redKeelMat = new THREE.MeshStandardMaterial({ color: 0x7c2c24, roughness: 0.62, metalness: 0.18 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x4b5661, roughness: 0.78, metalness: 0.18 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xe6e6e1, roughness: 0.42, metalness: 0.12 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x162636, roughness: 0.08, metalness: 0.92 });
  const funnelMat = new THREE.MeshStandardMaterial({ color: 0xb05327, roughness: 0.48, metalness: 0.3 });

  const bodyLen = length * 0.78;
  const keel = new THREE.Mesh(new THREE.BoxGeometry(width, 0.54, bodyLen), redKeelMat);
  keel.position.set(0, 0.14, -length * 0.06);
  const hull = new THREE.Mesh(new THREE.BoxGeometry(width, 1.22, bodyLen), hullMat);
  hull.position.set(0, 0.96, -length * 0.06);
  hull.castShadow = true;
  hull.receiveShadow = true;
  const deck = new THREE.Mesh(new THREE.BoxGeometry(width * 0.96, 0.12, bodyLen * 0.98), deckMat);
  deck.position.set(0, 1.6, -length * 0.06);
  deck.receiveShadow = true;

  // Sculpted raked bow + bulbous nose
  const bowShape = new THREE.Shape();
  bowShape.moveTo(-width * 0.5, 0);
  bowShape.lineTo(width * 0.5, 0);
  bowShape.quadraticCurveTo(width * 0.42, length * 0.16, 0, length * 0.25);
  bowShape.quadraticCurveTo(-width * 0.42, length * 0.16, -width * 0.5, 0);
  const bowGeo = new THREE.ExtrudeGeometry(bowShape, { depth: 1.6, bevelEnabled: false });
  bowGeo.rotateX(Math.PI / 2);
  const bowMesh = new THREE.Mesh(bowGeo, hullMat);
  bowMesh.position.set(0, 1.6, bodyLen * 0.5 - length * 0.06);
  bowMesh.castShadow = true;
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(width * 0.18, 10, 8), redKeelMat);
  bulb.scale.set(0.85, 0.65, 1.9);
  bulb.position.set(0, 0.18, bodyLen * 0.5 + length * 0.18);

  // Realistic multi-deck accommodation superstructure + bridge wings + radar dome
  const bridgeZ = -length * 0.26;
  const towerLower = new THREE.Mesh(new THREE.BoxGeometry(width * 0.86, 2.5, length * 0.11), whiteMat);
  towerLower.position.set(0, 2.85, bridgeZ);
  towerLower.castShadow = true;
  const bridgeWings = new THREE.Mesh(new THREE.BoxGeometry(width * 1.2, 0.46, length * 0.052), whiteMat);
  bridgeWings.position.set(0, 4.2, bridgeZ + 0.14);
  bridgeWings.castShadow = true;
  const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(width * 1.06, 0.22, length * 0.055), glassMat);
  bridgeGlass.position.set(0, 4.24, bridgeZ + 0.17);
  const funnel = new THREE.Mesh(new THREE.BoxGeometry(width * 0.28, 1.5, length * 0.06), funnelMat);
  funnel.position.set(0, 3.35, bridgeZ - length * 0.09);
  funnel.castShadow = true;
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 1.7, 6), whiteMat);
  mast.position.set(0, 5.2, bridgeZ + 0.1);
  const radome = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), whiteMat);
  radome.position.set(0.65, 4.65, bridgeZ + 0.05);

  ship.add(keel, hull, deck, bowMesh, bulb, towerLower, bridgeWings, bridgeGlass, funnel, mast, radome);

  // Instanced Multi-Tier Weathered Container Stacks on Deck
  const boxGeo = new THREE.BoxGeometry(0.76, 0.44, 1.75);
  const boxMat = new THREE.MeshStandardMaterial({
    map: textures.corrugatedTex,
    roughness: 0.56,
    metalness: 0.26,
  });
  const cols = Math.max(3, Math.floor((width - 0.5) / 0.84));
  const bayZSlots = [];
  for (let z = -bodyLen * 0.42; z <= bodyLen * 0.42; z += 2.05) {
    if (Math.abs(z - bridgeZ) < length * 0.13) continue;
    bayZSlots.push(z);
  }
  const matrices = [];
  const colors = [];
  const dummy = new THREE.Object3D();
  const colorObj = new THREE.Color();
  let cSeed = 313;
  const nextC = () => {
    cSeed = (cSeed * 48271) % 2147483647;
    return cSeed;
  };
  for (const bz of bayZSlots) {
    for (let cx = 0; cx < cols; cx++) {
      const tiers = 2 + (nextC() % 3);
      for (let t = 0; t < tiers; t++) {
        dummy.position.set((cx - (cols - 1) * 0.5) * 0.84, 1.88 + t * 0.46, bz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        matrices.push(dummy.matrix.clone());
        colorObj.setHex(REAL_CONTAINER_PALETTE[nextC() % REAL_CONTAINER_PALETTE.length]);
        colors.push(colorObj.clone());
      }
    }
  }
  if (matrices.length > 0) {
    const inst = new THREE.InstancedMesh(boxGeo, boxMat, matrices.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    for (let i = 0; i < matrices.length; i++) {
      inst.setMatrixAt(i, matrices[i]);
      inst.setColorAt(i, colors[i]);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    ship.add(inst);
  } else {
    boxGeo.dispose();
    boxMat.dispose();
  }

  if (withWake) {
    const wakeGeo = new THREE.PlaneGeometry(width * 1.25, length * 0.78);
    wakeGeo.rotateX(-Math.PI / 2);
    const wake = new THREE.Mesh(
      wakeGeo,
      new THREE.MeshBasicMaterial({
        map: textures.glowTex,
        color: 0xe6f0f5,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      })
    );
    wake.position.set(0, 0.08, -length * 0.82);
    ship.add(wake);
  }

  return ship;
}

function buildStsGantryCrane(textures, { paintColor = 0x2f638d, boomDir = -1, animated = false } = {}) {
  const crane = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: paintColor, roughness: 0.42, metalness: 0.56 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x2c333b, roughness: 0.58, metalness: 0.55 });
  const cabMat = new THREE.MeshStandardMaterial({ color: 0xe5e4de, roughness: 0.38, metalness: 0.2 });

  const legGeo = new THREE.BoxGeometry(0.3, 6.4, 0.3);
  for (const [lx, lz] of [[-1.35, -1.55], [1.35, -1.55], [-1.35, 1.55], [1.35, 1.55]]) {
    const leg = new THREE.Mesh(legGeo, steelMat);
    leg.position.set(lx, 3.2, lz);
    leg.castShadow = true;
    crane.add(leg);
  }
  const bogieL = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.4, 3.7), darkMat);
  bogieL.position.set(-1.35, 0.2, 0);
  const bogieR = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.4, 3.7), darkMat);
  bogieR.position.set(1.35, 0.2, 0);
  const cross1 = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.38, 3.4), steelMat);
  cross1.position.set(0, 4.5, 0);
  cross1.castShadow = true;
  const apexL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.7, 0.24), steelMat);
  apexL.position.set(-1.05, 7.8, 0);
  const apexR = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.7, 0.24), steelMat);
  apexR.position.set(1.05, 7.8, 0);
  const apexTop = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.32, 0.48), steelMat);
  apexTop.position.set(0, 9.5, 0);
  const boom = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.46, 10.8), steelMat);
  boom.position.set(0, 5.9, boomDir * 2.1);
  boom.castShadow = true;
  const machHouse = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.98, 2.25), cabMat);
  machHouse.position.set(0, 6.55, -boomDir * 1.1);
  machHouse.castShadow = true;
  crane.add(bogieL, bogieR, cross1, apexL, apexR, apexTop, boom, machHouse);

  const stayMat = new THREE.LineBasicMaterial({ color: 0x6b7785 });
  const stayPts = [
    new THREE.Vector3(-0.9, 9.4, 0), new THREE.Vector3(-0.35, 6.1, boomDir * 6.9),
    new THREE.Vector3(0.9, 9.4, 0), new THREE.Vector3(0.35, 6.1, boomDir * 6.9),
    new THREE.Vector3(-0.9, 9.4, 0), new THREE.Vector3(-0.35, 6.1, -boomDir * 2.9),
    new THREE.Vector3(0.9, 9.4, 0), new THREE.Vector3(0.35, 6.1, -boomDir * 2.9),
  ];
  crane.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(stayPts), stayMat));

  let trolleyGroup = null;
  let hoistGroup = null;
  if (animated) {
    trolleyGroup = new THREE.Group();
    trolleyGroup.position.set(0, 5.56, boomDir * 3.2);
    trolleyGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.36, 0.96), darkMat));

    hoistGroup = new THREE.Group();
    const wireGeo = new THREE.CylinderGeometry(0.03, 0.03, 2.4, 4);
    const wireMat = new THREE.MeshStandardMaterial({ color: 0x5c646d, metalness: 0.7, roughness: 0.35 });
    const w1 = new THREE.Mesh(wireGeo, wireMat); w1.position.set(-0.36, -1.2, 0);
    const w2 = new THREE.Mesh(wireGeo, wireMat); w2.position.set(0.36, -1.2, 0);
    const spreader = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.16, 0.8), new THREE.MeshStandardMaterial({ color: 0xd1942e, roughness: 0.45, metalness: 0.35 }));
    spreader.position.set(0, -2.4, 0);
    const liftedBox = new THREE.Mesh(
      new THREE.BoxGeometry(1.75, 0.64, 0.76),
      new THREE.MeshStandardMaterial({ map: textures.corrugatedTex, color: 0xb5682b, roughness: 0.52, metalness: 0.25 })
    );
    liftedBox.position.set(0, -2.8, 0);
    liftedBox.castShadow = true;
    hoistGroup.add(w1, w2, spreader, liftedBox);
    trolleyGroup.add(hoistGroup);
    crane.add(trolleyGroup);
  }

  return { group: crane, trolleyGroup, hoistGroup, boomDir };
}

function buildPhotorealSemiTruck(textures, { containerColor = 0x4f7696, cabColor = 0xe8e8e2, isHero = false } = {}) {
  const truck = new THREE.Group();
  const cabMat = new THREE.MeshStandardMaterial({ color: cabColor, roughness: 0.28, metalness: 0.45 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd8dee4, roughness: 0.14, metalness: 0.92 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x101c28, roughness: 0.08, metalness: 0.94 });
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0x252a30, roughness: 0.68, metalness: 0.45 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x181a1d, roughness: 0.88, metalness: 0.08 });
  const boxMat = new THREE.MeshStandardMaterial({
    map: textures.corrugatedTex,
    color: containerColor,
    roughness: 0.52,
    metalness: 0.28,
  });

  // Grounding Soft Contact-AO Shadow Plane right under tires/chassis (eliminates floating toy look!)
  const aoGeo = new THREE.PlaneGeometry(1.38, 3.85);
  aoGeo.rotateX(-Math.PI / 2);
  const aoPlane = new THREE.Mesh(
    aoGeo,
    new THREE.MeshBasicMaterial({ map: textures.contactAoTex, transparent: true, opacity: 0.78, depthWrite: false })
  );
  aoPlane.position.set(0, 0.02, -0.05);
  truck.add(aoPlane);

  // Heavy steel flatbed trailer chassis + mudguards + 40ft ISO shipping container
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.12, 2.75), chassisMat);
  chassis.position.set(0, 0.26, -0.25);
  const container = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.72, 2.24), boxMat);
  container.position.set(0, 0.68, -0.52);
  container.castShadow = true;
  container.receiveShadow = true;

  // Sculpted Aerodynamic Tractor Cab (+Z forward) + Sleeper + Wind Deflector + Chrome Grille
  const cab = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.64, 0.66), cabMat);
  cab.position.set(0, 0.62, 0.94);
  cab.castShadow = true;
  const roofDeflector = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.14, 0.42), cabMat);
  roofDeflector.position.set(0, 0.98, 0.84);
  roofDeflector.rotation.x = 0.28;
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.36, 0.44), cabMat);
  hood.position.set(0, 0.48, 1.44);
  hood.castShadow = true;
  const bumper = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.12, 0.1), chromeMat);
  bumper.position.set(0, 0.24, 1.68);
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.24, 0.04), chromeMat);
  grille.position.set(0, 0.46, 1.67);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.24, 0.06), glassMat);
  windshield.position.set(0, 0.76, 1.27);
  windshield.rotation.x = -0.14;
  // Twin vertical chrome exhaust stacks behind sleeper cab
  const exhaustGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.75, 6);
  const ex1 = new THREE.Mesh(exhaustGeo, chromeMat); ex1.position.set(-0.34, 0.76, 0.62);
  const ex2 = new THREE.Mesh(exhaustGeo, chromeMat); ex2.position.set(0.34, 0.76, 0.62);

  // Realistic 5-Axle Rubber Tires + Alloy Wheel Hubs
  const wheelGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.11, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.075, 0.075, 0.125, 8);
  hubGeo.rotateZ(Math.PI / 2);
  for (const wz of [1.38, 0.78, 0.42, -1.06, -1.42]) {
    for (const wx of [-0.33, 0.33]) {
      const w = new THREE.Mesh(wheelGeo, tireMat);
      w.position.set(wx, 0.16, wz);
      const hub = new THREE.Mesh(hubGeo, chromeMat);
      hub.position.set(wx, 0.16, wz);
      truck.add(w, hub);
    }
  }

  // Crisp LED Headlamps & Brake Lights
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xc92a2a });
  const hl1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.04), headMat); hl1.position.set(-0.22, 0.36, 1.67);
  const hl2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.04), headMat); hl2.position.set(0.22, 0.36, 1.67);
  const tl1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.04), tailMat); tl1.position.set(-0.24, 0.28, -1.64);
  const tl2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.04), tailMat); tl2.position.set(0.24, 0.28, -1.64);

  truck.add(chassis, container, cab, roofDeflector, hood, bumper, grille, windshield, ex1, ex2, hl1, hl2, tl1, tl2);

  if (isHero) {
    // Subtle realistic warm headlight sheen on tarmac (soft radial alpha falloff — ZERO geometric cone!)
    const poolGeo = new THREE.PlaneGeometry(1.5, 3.0);
    poolGeo.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(
      poolGeo,
      new THREE.MeshBasicMaterial({
        map: textures.glowTex,
        color: 0xffefd0,
        transparent: true,
        opacity: 0.28,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    pool.position.set(0, 0.04, 3.05);
    truck.add(pool);
  }
  return truck;
}

function buildCustomsXrayArch() {
  const arch = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0xd8dad6, roughness: 0.44, metalness: 0.36 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xc27b26, roughness: 0.48, metalness: 0.28 });
  const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.48, 2.9, 1.45), frameMat); p1.position.set(-1.85, 1.45, 0); p1.castShadow = true;
  const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.48, 2.9, 1.45), frameMat); p2.position.set(1.85, 1.45, 0); p2.castShadow = true;
  const top = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.56, 1.55), frameMat); top.position.set(0, 3.05, 0); top.castShadow = true;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(4.26, 0.14, 1.6), accentMat); stripe.position.set(0, 2.84, 0);
  const curtain = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 2.6),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  curtain.position.set(0, 1.38, 0);
  arch.add(p1, p2, top, stripe, curtain);
  return { group: arch, curtain };
}

function buildFloodlightMasts(positions, textures) {
  const group = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x7e858c, roughness: 0.46, metalness: 0.65 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xe6e8e4, emissive: 0xffe4b3, emissiveIntensity: 0.65, roughness: 0.3 });
  const poolMat = new THREE.MeshBasicMaterial({
    map: textures.glowTex,
    color: 0xffe2b0,
    transparent: true,
    opacity: 0.22,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const poleGeo = new THREE.CylinderGeometry(0.06, 0.12, 6.2, 6);
  const headGeo = new THREE.BoxGeometry(0.9, 0.24, 0.36);
  const poolGeo = new THREE.PlaneGeometry(7.6, 7.6);
  poolGeo.rotateX(-Math.PI / 2);

  for (const [x, y, z] of positions) {
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(x, y + 3.1, z);
    pole.castShadow = true;
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.set(x, y + 6.25, z);
    const pool = new THREE.Mesh(poolGeo, poolMat);
    pool.position.set(x, y + 0.06, z);
    group.add(pole, head, pool);
  }
  return group;
}

function addContainerStacksInstanced(scene, textures, blocks) {
  const boxGeo = new THREE.BoxGeometry(1.75, 0.66, 0.78);
  const boxMat = new THREE.MeshStandardMaterial({
    map: textures.corrugatedTex,
    roughness: 0.54,
    metalness: 0.26,
  });
  const matrices = [];
  const colors = [];
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let seed = 7331;
  const next = () => {
    seed = (seed * 48271) % 2147483647;
    return seed;
  };
  for (const b of blocks) {
    for (let r = 0; r < b.rows; r++) {
      for (let c = 0; c < b.cols; c++) {
        const tiers = 1 + (next() % (b.maxTiers || 4));
        for (let t = 0; t < tiers; t++) {
          dummy.position.set(b.x + c * 1.98, b.y + 0.34 + t * 0.68, b.z + r * 0.96);
          dummy.rotation.set(0, b.rotY || 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          matrices.push(dummy.matrix.clone());
          col.setHex(REAL_CONTAINER_PALETTE[next() % REAL_CONTAINER_PALETTE.length]);
          colors.push(col.clone());
        }
      }
    }
  }
  if (!matrices.length) {
    boxGeo.dispose();
    boxMat.dispose();
    return null;
  }
  const inst = new THREE.InstancedMesh(boxGeo, boxMat, matrices.length);
  inst.castShadow = true;
  inst.receiveShadow = true;
  for (let i = 0; i < matrices.length; i++) {
    inst.setMatrixAt(i, matrices[i]);
    inst.setColorAt(i, colors[i]);
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  scene.add(inst);
  return inst;
}

// ---------------------------------------------------------------------------
// Botanical Crossed-Card Foliage Trees (Photorealistic Organic Silhouettes!)
// ---------------------------------------------------------------------------

function addBotanicalTreesInstanced(scene, textures, treePlacements) {
  if (!treePlacements.length) return;
  const cardGeo = new THREE.PlaneGeometry(2.6, 2.9);
  const cardMat = new THREE.MeshStandardMaterial({
    map: textures.foliageTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0.02,
  });
  // Two crossed foliage cards per tree = full 3D volumetric silhouette from any orbit angle!
  const inst = new THREE.InstancedMesh(cardGeo, cardMat, treePlacements.length * 2);
  inst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const tints = [0xdbe2cc, 0xc8d4b8, 0xe2e4ce, 0xbec9ad];

  let idx = 0;
  for (let i = 0; i < treePlacements.length; i++) {
    const { x, y, z, scale, rot } = treePlacements[i];
    tint.setHex(tints[i % tints.length]);
    for (let k = 0; k < 2; k++) {
      dummy.position.set(x, y + 1.25 * scale, z);
      dummy.rotation.set(0, rot + k * (Math.PI * 0.5), 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
      inst.setColorAt(idx, tint);
      idx++;
    }
  }
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  scene.add(inst);
}

// ---------------------------------------------------------------------------
// Curved 4-Lane Divided Asphalt Highway Ribbon + Concrete Guardrail Fascia
// ---------------------------------------------------------------------------

function buildHighwayRibbonGeometry(curve, segments, halfWidth) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const curbPos = [];
  const curbNorm = [];
  const curbIdx = [];
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3();

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t).normalize();
    side.crossVectors(tan, up).normalize();
    const vCoord = t * 18;

    const lx = p.x - side.x * halfWidth;
    const ly = p.y + 0.18;
    const lz = p.z - side.z * halfWidth;
    const rx = p.x + side.x * halfWidth;
    const ry = p.y + 0.18;
    const rz = p.z + side.z * halfWidth;

    positions.push(lx, ly, lz, rx, ry, rz);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, vCoord, 1, vCoord);

    // Concrete jersey guardrail & viaduct deck side fascia
    curbPos.push(
      lx, ly + 0.24, lz,
      lx, ly - 0.6, lz,
      rx, ry + 0.24, rz,
      rx, ry - 0.6, rz
    );
    curbNorm.push(-side.x, 0, -side.z, -side.x, 0, -side.z, side.x, 0, side.z, side.x, 0, side.z);

    if (i < segments) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      const cb = i * 4;
      curbIdx.push(
        cb, cb + 1, cb + 4, cb + 1, cb + 5, cb + 4,
        cb + 2, cb + 6, cb + 3, cb + 3, cb + 6, cb + 7
      );
    }
  }
  const topGeo = new THREE.BufferGeometry();
  topGeo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  topGeo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  topGeo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  topGeo.setIndex(indices);

  const curbGeo = new THREE.BufferGeometry();
  curbGeo.setAttribute("position", new THREE.Float32BufferAttribute(curbPos, 3));
  curbGeo.setAttribute("normal", new THREE.Float32BufferAttribute(curbNorm, 3));
  curbGeo.setIndex(curbIdx);
  return { topGeo, curbGeo };
}

// ---------------------------------------------------------------------------
// WORLD 1: Photorealistic Inland Factory -> Port Expressway (`FACTORY:*`)
// ---------------------------------------------------------------------------

function buildFactoryCorridorWorld(scene, textures, sunDir, originCode) {
  const road = FACTORY_ROAD_ROUTES[originCode] || FACTORY_ROAD_ROUTES.INNSA;
  const waypoints = road.waypoints || [];
  const port = MARITIME_PORTS[originCode] || MARITIME_PORTS.INNSA;

  // 1. High-Resolution Sculpted Relief Terrain (Sahyadri Ghats / Kutch / Oragadam)
  const terrainW = 160;
  const terrainD = 128;
  const terrainGeo = new THREE.PlaneGeometry(terrainW, terrainD, 96, 64);
  terrainGeo.rotateX(-Math.PI / 2);

  const roadZAtX = (x) => Math.sin((x + 30) * 0.088) * 6.5 - Math.cos((x + 12) * 0.05) * 2.2;
  const roadYAtX = (x) => {
    const t = THREE.MathUtils.clamp((x + 32) / 59, 0, 1);
    const base = THREE.MathUtils.lerp(4.8, 0.72, Math.pow(t, 0.85));
    const ghatBump = Math.exp(-Math.pow((x + 2) / 11, 2)) * 1.45;
    return base + ghatBump;
  };

  const isArid = originCode === "INMUN";
  const terrainYAt = (x, z) => {
    if (x > 26.5) return -Math.min(4.2, (x - 26.5) * 0.45);
    const rz = roadZAtX(x);
    const ry = roadYAtX(x);
    const distRoad = Math.abs(z - rz);
    const roadBlend = THREE.MathUtils.smoothstep(distRoad, 3.8, 12.2);
    const hillAmp = isArid ? 2.6 : 6.0;
    const n1 = Math.sin(x * 0.085 + 0.6) * Math.cos(z * 0.092 - 0.4) * hillAmp;
    const n2 = (fbm2(x * 0.075 + 4.1, z * 0.075 - 2.3, 3) - 0.5) * (hillAmp * 1.35);
    const backRange = Math.max(0, -z - 12) * (isArid ? 0.18 : 0.36);
    const coastFade = THREE.MathUtils.smoothstep(26.5 - x, 0, 14);
    const gorge = Math.exp(-Math.pow((x + 6) / 6.5, 2)) * 2.8;
    const naturalY = Math.max(0.4, (ry + n1 + n2 + backRange - gorge) * coastFade);
    const padInfluence =
      Math.exp(-Math.pow((x + 30) / 7.5, 2)) * Math.exp(-Math.pow((z - roadZAtX(-30)) / 9, 2)) +
      Math.exp(-Math.pow((x - 14.5) / 6.8, 2)) * Math.exp(-Math.pow((z - roadZAtX(14.5)) / 9, 2));
    const padBlend = THREE.MathUtils.clamp(padInfluence, 0, 1);
    let y = THREE.MathUtils.lerp(ry - 0.28, naturalY, roadBlend * (1 - padBlend * 0.92));
    if (x > -11 && x < 2 && distRoad < 4.8) {
      y = Math.min(y, ry - 2.35 * Math.exp(-Math.pow((x + 4.5) / 4.2, 2)));
    }
    return y;
  };

  // Authentic Deccan Basalt, Laterite Coastal Earth, Dry Savanna Grass & Subtropical Canopy Colors
  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const cCoastSand = new THREE.Color(0x9b8e78);
  const cLaterite = new THREE.Color(0x7c634c);
  const cValleyGrass = new THREE.Color(0x52623c);
  const cForestSlope = new THREE.Color(0x3f4e32);
  const cBasaltRidge = new THREE.Color(0x6e6961);
  const cKutchEarth = new THREE.Color(0x9e8868);
  const cMix = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = terrainYAt(x, z);
    posAttr.setY(i, y);

    const rz = roadZAtX(x);
    const nearRoad = 1 - THREE.MathUtils.smoothstep(Math.abs(z - rz), 2.5, 6.2);
    if (y < 0.55) {
      cMix.copy(cCoastSand);
    } else if (isArid) {
      cMix.copy(cKutchEarth).lerp(cBasaltRidge, Math.min(1, y / 9));
    } else if (y < 4.2) {
      cMix.copy(cValleyGrass).lerp(cForestSlope, y / 4.2);
    } else {
      cMix.copy(cForestSlope).lerp(cBasaltRidge, Math.min(1, (y - 4.2) / 5.5));
    }
    // Dusty red-brown laterite highway embankments right next to asphalt
    cMix.lerp(cLaterite, nearRoad * 0.52);
    colors[i * 3] = cMix.r;
    colors[i * 3 + 1] = cMix.g;
    colors[i * 3 + 2] = cMix.b;
  }
  terrainGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(
    terrainGeo,
    new THREE.MeshStandardMaterial({
      map: textures.terrainDetailTex,
      bumpMap: textures.terrainDetailTex,
      bumpScale: 0.22,
      vertexColors: true,
      roughness: 0.92,
      metalness: 0.03,
    })
  );
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  // 2. Photorealistic Coastal Arabian Sea / Bay of Bengal
  const ocean = buildPhotorealOcean(200, 210, sunDir, 26.8, "x");
  ocean.mesh.position.set(106, 0.0, 0);
  scene.add(ocean.mesh);

  // 3. Curved 4-Lane Divided Asphalt Expressway + Concrete Jersey Guardrails + Viaduct Piers
  const roadPts = [];
  for (let x = -31; x <= 26.5; x += 2.5) {
    roadPts.push(new THREE.Vector3(x, roadYAtX(x), roadZAtX(x)));
  }
  const roadCurve = new THREE.CatmullRomCurve3(roadPts, false, "catmullrom", 0.35);
  const { topGeo, curbGeo } = buildHighwayRibbonGeometry(roadCurve, 84, 1.78);
  const roadMesh = new THREE.Mesh(
    topGeo,
    new THREE.MeshStandardMaterial({
      map: textures.asphaltTex,
      bumpMap: textures.asphaltBump,
      bumpScale: 0.05,
      roughness: 0.74,
      metalness: 0.12,
    })
  );
  roadMesh.receiveShadow = true;
  const curbMesh = new THREE.Mesh(
    curbGeo,
    new THREE.MeshStandardMaterial({ color: 0x999891, roughness: 0.85, metalness: 0.08, side: THREE.DoubleSide })
  );
  curbMesh.castShadow = true;
  curbMesh.receiveShadow = true;
  scene.add(roadMesh, curbMesh);

  const concretePierMat = new THREE.MeshStandardMaterial({ color: 0x8e8d86, roughness: 0.86, metalness: 0.06 });
  const pierGeo = new THREE.BoxGeometry(0.7, 3.8, 2.5);
  for (const t of [0.36, 0.41, 0.46, 0.51, 0.56]) {
    const pt = roadCurve.getPointAt(t);
    const pier = new THREE.Mesh(pierGeo, concretePierMat);
    pier.position.set(pt.x, pt.y - 1.9, pt.z);
    pier.castShadow = true;
    pier.receiveShadow = true;
    scene.add(pier);
  }

  // Sleek Galvanized Highway Light Poles (InstancedMesh)
  const lampCount = 20;
  const lampPoleGeo = new THREE.CylinderGeometry(0.038, 0.06, 2.1, 6);
  const lampArmGeo = new THREE.BoxGeometry(0.45, 0.06, 0.08);
  const lampPoles = new THREE.InstancedMesh(lampPoleGeo, new THREE.MeshStandardMaterial({ color: 0x8b929a, metalness: 0.65, roughness: 0.35 }), lampCount);
  const lampHeads = new THREE.InstancedMesh(lampArmGeo, new THREE.MeshStandardMaterial({ color: 0xe6e8e4, emissive: 0xffe4b3, emissiveIntensity: 0.5 }), lampCount);
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3();
  for (let i = 0; i < lampCount; i++) {
    const t = 0.05 + (i / (lampCount - 1)) * 0.89;
    const p = roadCurve.getPointAt(t);
    const tan = roadCurve.getTangentAt(t).normalize();
    side.crossVectors(tan, up).normalize();
    const sgn = i % 2 === 0 ? 1 : -1;
    dummy.position.set(p.x + side.x * sgn * 2.0, p.y + 1.05, p.z + side.z * sgn * 2.0);
    dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lampPoles.setMatrixAt(i, dummy.matrix);
    dummy.position.y = p.y + 2.1;
    dummy.updateMatrix();
    lampHeads.setMatrixAt(i, dummy.matrix);
  }
  lampPoles.instanceMatrix.needsUpdate = true;
  lampHeads.instanceMatrix.needsUpdate = true;
  scene.add(lampPoles, lampHeads);

  // Botanical Crossed-Card Organic Hillside Foliage Trees (Zero Low-Poly Cones!)
  const treePlacements = [];
  let tSeed = 5119;
  const tRand = () => {
    tSeed = (tSeed * 16807) % 2147483647;
    return (tSeed - 1) / 2147483646;
  };
  const targetTrees = isArid ? 40 : 125;
  for (let tries = 0; tries < targetTrees * 5 && treePlacements.length < targetTrees; tries++) {
    const tx = -44 + tRand() * 68;
    const tz = -38 + tRand() * 72;
    const rz = roadZAtX(tx);
    if (Math.abs(tz - rz) < 6.4) continue;
    if (tx < -22 && Math.abs(tz - rz) < 13) continue;
    if (tx > 8 && tx < 22 && Math.abs(tz - rz) < 13) continue;
    const ty = terrainYAt(tx, tz);
    if (ty < 0.75) continue;
    treePlacements.push({ x: tx, y: ty, z: tz, scale: 0.72 + tRand() * 0.85, rot: tRand() * Math.PI });
  }
  addBotanicalTreesInstanced(scene, textures, treePlacements);

  // 4. LANDMARK 1 — Realistic Industrial Manufacturing & Stuffing Plant (X = -30)
  const pFac = roadCurve.getPointAt(0.02);
  const facGroup = new THREE.Group();
  facGroup.position.set(pFac.x, pFac.y, pFac.z);
  const apronMat = new THREE.MeshStandardMaterial({ map: textures.concreteTex, roughness: 0.84, metalness: 0.06 });
  const facApron = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.28, 11.8), apronMat);
  facApron.position.set(-1.5, -0.02, -2.6);
  facApron.receiveShadow = true;
  const hallMat = new THREE.MeshStandardMaterial({ map: textures.buildingTex, roughness: 0.48, metalness: 0.3 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x4b5c6e, roughness: 0.44, metalness: 0.55 });
  const hvacMat = new THREE.MeshStandardMaterial({ color: 0xaeb5bc, roughness: 0.5, metalness: 0.5 });

  const hall1 = new THREE.Mesh(new THREE.BoxGeometry(6.0, 2.5, 3.8), hallMat); hall1.position.set(-2.4, 1.38, -4.8); hall1.castShadow = true; hall1.receiveShadow = true;
  const roof1 = new THREE.Mesh(new THREE.BoxGeometry(6.3, 0.22, 4.1), roofMat); roof1.position.set(-2.4, 2.7, -4.8); roof1.castShadow = true;
  const hvac1 = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.45, 0.9), hvacMat); hvac1.position.set(-3.4, 3.0, -4.8);
  const hvac2 = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.38, 0.8), hvacMat); hvac2.position.set(-1.2, 2.95, -4.5);

  const hall2 = new THREE.Mesh(new THREE.BoxGeometry(4.6, 2.1, 3.4), hallMat); hall2.position.set(3.0, 1.18, -5.0); hall2.castShadow = true; hall2.receiveShadow = true;
  const roof2 = new THREE.Mesh(new THREE.BoxGeometry(4.9, 0.2, 3.7), roofMat); roof2.position.set(3.0, 2.3, -5.0); roof2.castShadow = true;

  const office = new THREE.Mesh(new THREE.BoxGeometry(3.4, 3.1, 2.4), hallMat); office.position.set(-4.4, 1.68, -0.4); office.castShadow = true; office.receiveShadow = true;
  const officeRoof = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.18, 2.6), roofMat); officeRoof.position.set(-4.4, 3.3, -0.4);

  const dockedTruck = buildPhotorealSemiTruck(textures, { containerColor: 0x2e5b52, cabColor: 0xdcdcd6 });
  dockedTruck.position.set(0.6, 0.12, -2.4);
  dockedTruck.rotation.y = Math.PI * 0.5;
  facGroup.add(facApron, hall1, roof1, hvac1, hvac2, hall2, roof2, office, officeRoof, dockedTruck);
  scene.add(facGroup);

  // 5. LANDMARK 2 — Steel Expressway Overhead Gantry Sign (t = 0.26)
  const pHwy = roadCurve.getPointAt(0.26);
  const tanHwy = roadCurve.getTangentAt(0.26);
  const gantryGroup = new THREE.Group();
  gantryGroup.position.copy(pHwy);
  gantryGroup.rotation.y = Math.atan2(tanHwy.x, tanHwy.z);
  const gSteel = new THREE.MeshStandardMaterial({ color: 0x9aa2aa, roughness: 0.38, metalness: 0.72 });
  const gp1 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.4, 0.24), gSteel); gp1.position.set(-2.35, 1.7, 0); gp1.castShadow = true;
  const gp2 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.4, 0.24), gSteel); gp2.position.set(2.35, 1.7, 0); gp2.castShadow = true;
  const gBeam = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.3, 0.32), gSteel); gBeam.position.set(0, 3.25, 0); gBeam.castShadow = true;
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.9, 0.12), new THREE.MeshStandardMaterial({ color: 0x1e5c45, roughness: 0.45, metalness: 0.15 }));
  signBoard.position.set(0, 3.35, 0.15);
  gantryGroup.add(gp1, gp2, gBeam, signBoard);
  scene.add(gantryGroup);

  // 6. LANDMARK 3 — Concrete Ghat Toll Plaza & Viaduct Canopy (t = 0.50)
  const pToll = roadCurve.getPointAt(0.5);
  const tanToll = roadCurve.getTangentAt(0.5);
  const tollGroup = new THREE.Group();
  tollGroup.position.copy(pToll);
  tollGroup.rotation.y = Math.atan2(tanToll.x, tanToll.z);
  const tollCanopy = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.46, 2.5), new THREE.MeshStandardMaterial({ color: 0xdad9d3, roughness: 0.46, metalness: 0.22 }));
  tollCanopy.position.set(0, 2.85, 0);
  tollCanopy.castShadow = true;
  const tollTrim = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.16, 2.56), new THREE.MeshStandardMaterial({ color: 0x26547c, roughness: 0.4, metalness: 0.35 }));
  tollTrim.position.set(0, 2.66, 0);
  for (const bx of [-2.35, 0, 2.35]) {
    const booth = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.65, 1.35), concretePierMat);
    booth.position.set(bx, 1.48, 0);
    booth.castShadow = true;
    tollGroup.add(booth);
  }
  for (const lx of [-1.18, 1.18]) {
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.08), new THREE.MeshBasicMaterial({ color: lx > 0 ? 0x22c55e : 0xeab308 }));
    led.position.set(lx, 2.56, 1.28);
    tollGroup.add(led);
  }
  tollGroup.add(tollCanopy, tollTrim);
  scene.add(tollGroup);

  // 7. LANDMARK 4 — Bonded CFS Yard & ICEGATE Customs Examination Portal (t = 0.78)
  const pCfs = roadCurve.getPointAt(0.78);
  const tanCfs = roadCurve.getTangentAt(0.78);
  const cfsApron = new THREE.Mesh(new THREE.BoxGeometry(11.0, 0.26, 12.0), apronMat);
  cfsApron.position.set(pCfs.x, pCfs.y - 0.04, pCfs.z + 3.2);
  cfsApron.receiveShadow = true;
  const cfsShed = new THREE.Mesh(new THREE.BoxGeometry(5.8, 2.25, 3.2), hallMat);
  cfsShed.position.set(pCfs.x - 1.4, pCfs.y + 1.18, pCfs.z + 6.6);
  cfsShed.castShadow = true;
  cfsShed.receiveShadow = true;
  const cfsRoof = new THREE.Mesh(new THREE.BoxGeometry(6.1, 0.2, 3.5), roofMat);
  cfsRoof.position.set(pCfs.x - 1.4, pCfs.y + 2.38, pCfs.z + 6.6);
  const xray = buildCustomsXrayArch();
  xray.group.position.set(pCfs.x, pCfs.y + 0.12, pCfs.z);
  xray.group.rotation.y = Math.atan2(tanCfs.x, tanCfs.z);
  scene.add(cfsApron, cfsShed, cfsRoof, xray.group);

  addContainerStacksInstanced(scene, textures, [
    { x: pCfs.x + 1.3, y: pCfs.y + 0.09, z: pCfs.z + 3.6, rows: 3, cols: 2, maxTiers: 3 },
    { x: pFac.x + 1.8, y: pFac.y + 0.12, z: pFac.z + 1.6, rows: 2, cols: 2, maxTiers: 2 },
  ]);

  // 8. LANDMARK 5 — Deep-Water Port Berth, STS Cranes & Moored 400m Vessel
  const pPort = roadCurve.getPointAt(0.99);
  const quayDeck = new THREE.Mesh(new THREE.BoxGeometry(10.0, 1.45, 34.0), apronMat);
  quayDeck.position.set(27.0, 0.05, pPort.z);
  quayDeck.receiveShadow = true;
  scene.add(quayDeck);
  addContainerStacksInstanced(scene, textures, [
    { x: 23.0, y: 0.78, z: pPort.z - 12.8, rows: 5, cols: 2, maxTiers: 3 },
    { x: 23.0, y: 0.78, z: pPort.z + 5.6, rows: 5, cols: 2, maxTiers: 3 },
  ]);

  const cranes = [];
  for (let i = 0; i < 3; i++) {
    const cr = buildStsGantryCrane(textures, {
      paintColor: originCode === "INMUN" ? 0x9e3b2e : 0x2f638d,
      boomDir: 1,
      animated: i === 1,
    });
    cr.group.position.set(29.8, 0.78, pPort.z - 8.5 + i * 8.2);
    cr.group.rotation.y = Math.PI * 0.5;
    scene.add(cr.group);
    cranes.push(cr);
  }

  const mooredShip = buildDetailedContainerShip(textures, { length: 25, width: 4.3, hullColor: 0x1b2b3b });
  mooredShip.position.set(34.8, 0.0, pPort.z - 0.5);
  scene.add(mooredShip);

  scene.add(buildFloodlightMasts([
    [pFac.x - 4.8, pFac.y, pFac.z + 1.8],
    [pCfs.x + 3.8, pCfs.y, pCfs.z + 7.2],
    [25.0, 0.78, pPort.z - 13.5],
    [25.0, 0.78, pPort.z + 13.5],
  ], textures));

  // 9. Living Highway Freight Convoy (Realistic Heavy-Truck Speed — Calm & Majestic!)
  const heroTruck = buildPhotorealSemiTruck(textures, { containerColor: 0x38668f, cabColor: 0xecece6, isHero: true });
  scene.add(heroTruck);

  const ambientTrucks = [
    { mesh: buildPhotorealSemiTruck(textures, { containerColor: 0xb5682b, cabColor: 0xdadbd6 }), t: 0.34, speed: 0.015, laneOffset: 0.76, dir: 1 },
    { mesh: buildPhotorealSemiTruck(textures, { containerColor: 0x2e5b52, cabColor: 0xc9cdd1 }), t: 0.72, speed: 0.013, laneOffset: 0.76, dir: 1 },
    { mesh: buildPhotorealSemiTruck(textures, { containerColor: 0x8b3a2e, cabColor: 0xe6e6e0 }), t: 0.85, speed: -0.016, laneOffset: -0.76, dir: -1 },
    { mesh: buildPhotorealSemiTruck(textures, { containerColor: 0x3d4854, cabColor: 0xd8dad6 }), t: 0.48, speed: -0.014, laneOffset: -0.76, dir: -1 },
  ];
  ambientTrucks.forEach((tr) => scene.add(tr.mesh));

  // 10. Map Waypoint IDs -> 3D Landmarks & Tailored Architectural Drone Shots
  const stopTMap = waypoints.length === 4 ? [0.03, 0.30, 0.76, 0.99] : [0.03, 0.26, 0.50, 0.78, 0.99];
  const landmarks = waypoints.map((wp, idx) => {
    const t = stopTMap[idx] ?? (idx / Math.max(1, waypoints.length - 1));
    const p = roadCurve.getPointAt(t);
    const isPortStop = idx === waypoints.length - 1;
    const focusTarget = isPortStop ? new THREE.Vector3(31.0, 2.6, pPort.z) : new THREE.Vector3(p.x, p.y + 1.35, p.z);
    const pinPos = isPortStop ? new THREE.Vector3(31.0, 9.8, pPort.z) : new THREE.Vector3(p.x, p.y + 4.4, p.z);
    const camOffset = isPortStop
      ? { yaw: 0.68, pitch: 0.38, dist: 21.5 }
      : idx === 0
      ? { yaw: -0.56, pitch: 0.38, dist: 16.5 }
      : { yaw: 0.36, pitch: 0.38, dist: 15.5 };
    return {
      id: wp.id,
      label: `${idx + 1}. ${wp.name.replace(/\s*[-/].*$/, "").split(" ").slice(0, 2).join(" ")}`,
      sub: `${wp.km} km`,
      kind: wp.kind,
      t,
      focusTarget,
      pinPos,
      camOffset,
    };
  });

  let heroT = 0.08;
  const heroPos = new THREE.Vector3();
  const heroLook = new THREE.Vector3();
  const tmpSide = new THREE.Vector3();

  function placeTruckOnRoad(mesh, tVal, laneOff, dir) {
    const tClamped = ((tVal % 1) + 1) % 1;
    const p = roadCurve.getPointAt(tClamped);
    const tan = roadCurve.getTangentAt(tClamped).normalize();
    tmpSide.crossVectors(tan, up).normalize();
    mesh.position.set(p.x + tmpSide.x * laneOff, p.y + 0.19, p.z + tmpSide.z * laneOff);
    heroLook.copy(mesh.position).addScaledVector(tan, dir * 2.0);
    mesh.lookAt(heroLook);
  }

  placeTruckOnRoad(heroTruck, heroT, 0.76, 1);
  heroPos.copy(heroTruck.position);

  return {
    worldType: "factory",
    title: `${port.factoryShort || "Factory"} -> ${port.code}`,
    landmarks,
    aerialCamera: {
      target: new THREE.Vector3(2.0, 2.2, 0.5),
      yaw: 0.24,
      pitch: 0.52,
      dist: 52,
    },
    defaultPov: "cinematic",
    update(animMs, dt, paused) {
      ocean.material.uniforms.uTime.value = animMs * 0.001;
      if (!paused) {
        heroT = (heroT + dt * 0.017) % 0.96;
        if (heroT < 0.03) heroT = 0.03;
      }
      placeTruckOnRoad(heroTruck, heroT, 0.76, 1);
      heroPos.copy(heroTruck.position);

      for (const tr of ambientTrucks) {
        if (!paused) tr.t = (tr.t + dt * tr.speed + 1) % 1;
        placeTruckOnRoad(tr.mesh, tr.t, tr.laneOffset, tr.dir);
      }

      // Weighted realistic industrial STS crane hoist cycle
      for (const cr of cranes) {
        if (!cr.trolleyGroup || !cr.hoistGroup) continue;
        const phase = Math.sin(animMs * 0.00055) * 0.5 + 0.5;
        cr.trolleyGroup.position.z = cr.boomDir * THREE.MathUtils.lerp(-0.4, 5.2, phase);
        const dip = Math.sin(phase * Math.PI);
        cr.hoistGroup.position.y = -0.35 + dip * 0.95;
      }

      xray.curtain.material.opacity = 0.11 + Math.sin(animMs * 0.0024) * 0.05;
    },
    getCinematicPose(animMs) {
      // Sweeping low-oblique helicopter cinema chase framing Hero Semi-Truck + coastal sky & clouds
      const tan = roadCurve.getTangentAt(heroT).normalize();
      const target = heroPos.clone().add(new THREE.Vector3(tan.x * 4.4, 2.05, tan.z * 4.4));
      const sway = Math.sin(animMs * 0.00018) * 0.15;
      return {
        target,
        yaw: -0.5 + sway,
        pitch: 0.22,
        dist: 17.5,
      };
    },
    jumpHeroToStop(stopId) {
      const lm = landmarks.find((l) => l.id === stopId);
      if (lm) heroT = Math.min(0.93, Math.max(0.03, lm.t));
    },
  };
}

// ---------------------------------------------------------------------------
// WORLD 2: Photorealistic Deep-Water Port Terminal (`INNSA`, `NLRTM`, etc.)
// ---------------------------------------------------------------------------

function buildPortTerminalWorld(scene, textures, sunDir, portCode) {
  const intel = PORT_LOCAL_INTEL[portCode] || PORT_LOCAL_INTEL.INNSA;
  const zones = intel.zones || [];

  const ocean = buildPhotorealOcean(220, 200, sunDir, 0.2, "z");
  ocean.mesh.position.set(0, 0.0, -54);
  scene.add(ocean.mesh);

  const apronMat = new THREE.MeshStandardMaterial({ map: textures.concreteTex, roughness: 0.84, metalness: 0.06 });
  const quayDeck = new THREE.Mesh(new THREE.BoxGeometry(92, 1.55, 44), apronMat);
  quayDeck.position.set(0, 0.1, 22);
  quayDeck.receiveShadow = true;
  const quayEdge = new THREE.Mesh(
    new THREE.BoxGeometry(92, 0.22, 0.65),
    new THREE.MeshStandardMaterial({ color: 0xd1a444, roughness: 0.65 })
  );
  quayEdge.position.set(0, 0.9, 0.32);

  // Breakwater stone arm + harbor lighthouse
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x7b7a74, roughness: 0.88, metalness: 0.08 });
  const breakwater = new THREE.Mesh(new THREE.BoxGeometry(26, 1.45, 3.4), pierMat);
  breakwater.position.set(-28, 0.1, -18.5);
  breakwater.rotation.y = 0.26;
  breakwater.receiveShadow = true;
  const lhTower = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.58, 4.8, 10), new THREE.MeshStandardMaterial({ color: 0xeaeae4, roughness: 0.48 }));
  lhTower.position.set(-17, 2.55, -15.4);
  lhTower.castShadow = true;
  const lhBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), new THREE.MeshBasicMaterial({ color: 0x34d399 }));
  lhBeacon.position.set(-17, 5.15, -15.4);
  scene.add(quayDeck, quayEdge, breakwater, lhTower, lhBeacon);

  // Moored 400m Container Vessel + 4 Articulated STS Cranes + Approaching Feeder Ship
  const mooredShip = buildDetailedContainerShip(textures, { length: 30, width: 4.6, hullColor: 0x1b2b3b });
  mooredShip.position.set(-2, 0.0, -3.5);
  mooredShip.rotation.y = Math.PI * 0.5;
  scene.add(mooredShip);

  const craneColor = ["NLRTM", "DEHAM"].includes(portCode) ? 0x2f638d : ["INMUN", "USNYC"].includes(portCode) ? 0x9e3b2e : 0x2e6a8c;
  const cranes = [];
  for (let i = 0; i < 4; i++) {
    const cr = buildStsGantryCrane(textures, {
      paintColor: craneColor,
      boomDir: -1,
      animated: i === 1 || i === 2,
    });
    cr.group.position.set(-12 + i * 7.2, 0.88, 2.3);
    scene.add(cr.group);
    cranes.push({ ...cr, phaseShift: i * 1.4 });
  }

  const approachShip = buildDetailedContainerShip(textures, { length: 18, width: 3.1, hullColor: 0x24384d, withWake: true });
  approachShip.position.set(-34, 0.0, -14.5);
  approachShip.rotation.y = Math.PI * 0.5;
  scene.add(approachShip);

  // Pilot Tugboat
  const tug = new THREE.Group();
  const tugHull = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 2.4), new THREE.MeshStandardMaterial({ color: 0x8f2d24, roughness: 0.56 }));
  tugHull.position.y = 0.25;
  tugHull.castShadow = true;
  const tugCab = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.75, 0.9), new THREE.MeshStandardMaterial({ color: 0xeaeae4, roughness: 0.42 }));
  tugCab.position.set(0, 0.8, 0.15);
  tugCab.castShadow = true;
  tug.add(tugHull, tugCab);
  tug.position.set(16.5, 0.0, -6.5);
  tug.rotation.y = -0.8;
  scene.add(tug);

  // Dense Weathered Container Yard (160+ containers in 1 draw call!) + 3 RTG Yard Cranes
  addContainerStacksInstanced(scene, textures, [
    { x: -18, y: 0.88, z: 9.0, rows: 5, cols: 5, maxTiers: 4 },
    { x: -4, y: 0.88, z: 9.0, rows: 5, cols: 5, maxTiers: 4 },
    { x: -18, y: 0.88, z: 18.0, rows: 4, cols: 5, maxTiers: 3 },
    { x: -4, y: 0.88, z: 18.0, rows: 4, cols: 5, maxTiers: 3 },
  ]);

  const rtgMat = new THREE.MeshStandardMaterial({ color: 0xc98a2c, roughness: 0.44, metalness: 0.45 });
  for (const [rx, rz] of [[-14, 11.4], [0, 11.4], [-10, 19.6]]) {
    const rtg = new THREE.Group();
    const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.6, 0.25), rtgMat); p1.position.set(0, 1.8, -2.5); p1.castShadow = true;
    const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.6, 0.25), rtgMat); p2.position.set(0, 1.8, 2.5); p2.castShadow = true;
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.35, 5.4), rtgMat); top.position.set(0, 3.6, 0); top.castShadow = true;
    rtg.add(p1, p2, top);
    rtg.position.set(rx, 0.88, rz);
    scene.add(rtg);
  }

  // Customs Inspection Shed + Cyan X-Ray Portal
  const bldgMat = new THREE.MeshStandardMaterial({ map: textures.buildingTex, roughness: 0.48, metalness: 0.28 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x4b5c6e, roughness: 0.44, metalness: 0.52 });
  const custBldg = new THREE.Mesh(new THREE.BoxGeometry(7.8, 2.9, 4.6), bldgMat);
  custBldg.position.set(16, 2.33, 13.5);
  custBldg.castShadow = true;
  custBldg.receiveShadow = true;
  const custRoof = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.22, 5.0), roofMat);
  custRoof.position.set(16, 3.84, 13.5);
  const xray = buildCustomsXrayArch();
  xray.group.position.set(16, 0.88, 21.5);
  xray.group.rotation.y = Math.PI * 0.5;
  scene.add(custBldg, custRoof, xray.group);

  // Intermodal Rail Spur & 4-Lane Port Highway
  const hwyGeo = new THREE.PlaneGeometry(4.6, 92);
  const hwyUv = hwyGeo.attributes.uv;
  for (let i = 0; i < hwyUv.count; i++) hwyUv.setY(i, hwyUv.getY(i) * 14);
  const hwyMesh = new THREE.Mesh(
    hwyGeo,
    new THREE.MeshStandardMaterial({ map: textures.asphaltTex, bumpMap: textures.asphaltBump, bumpScale: 0.04, roughness: 0.76, metalness: 0.1 })
  );
  hwyMesh.rotation.order = "YXZ";
  hwyMesh.rotation.x = -Math.PI / 2;
  hwyMesh.rotation.y = Math.PI / 2;
  hwyMesh.position.set(0, 0.91, 28.5);
  hwyMesh.receiveShadow = true;
  scene.add(hwyMesh);

  const railBar = new THREE.Mesh(new THREE.BoxGeometry(46, 0.1, 1.4), pierMat);
  railBar.position.set(12, 0.92, 34.4);
  scene.add(railBar);
  const loco = new THREE.Mesh(new THREE.BoxGeometry(3.3, 1.38, 1.18), new THREE.MeshStandardMaterial({ color: 0x2e5b52, roughness: 0.44, metalness: 0.42 }));
  loco.position.set(29, 1.62, 34.4);
  loco.castShadow = true;
  scene.add(loco);
  for (let c = 0; c < 6; c++) {
    const car = new THREE.Mesh(
      new THREE.BoxGeometry(3.1, 0.92, 1.05),
      new THREE.MeshStandardMaterial({ map: textures.corrugatedTex, color: REAL_CONTAINER_PALETTE[c % REAL_CONTAINER_PALETTE.length], roughness: 0.54, metalness: 0.25 })
    );
    car.position.set(24.5 - c * 3.55, 1.52, 34.4);
    car.castShadow = true;
    scene.add(car);
  }

  scene.add(buildFloodlightMasts([
    [-22, 0.88, 6.2],
    [12, 0.88, 6.2],
    [-22, 0.88, 24.5],
    [22, 0.88, 24.5],
  ], textures));

  const drayLoop = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(-24, 0.92, 6.0),
      new THREE.Vector3(14, 0.92, 6.0),
      new THREE.Vector3(24, 0.92, 14.0),
      new THREE.Vector3(24, 0.92, 28.5),
      new THREE.Vector3(-24, 0.92, 28.5),
      new THREE.Vector3(-24, 0.92, 16.0),
    ],
    true
  );
  const drayTrucks = [
    { mesh: buildPhotorealSemiTruck(textures, { containerColor: 0x38668f, cabColor: 0xecece6, isHero: true }), t: 0.05, speed: 0.022 },
    { mesh: buildPhotorealSemiTruck(textures, { containerColor: 0xb5682b, cabColor: 0xdadbd6 }), t: 0.36, speed: 0.019 },
    { mesh: buildPhotorealSemiTruck(textures, { containerColor: 0x2e5b52, cabColor: 0xd8dad6 }), t: 0.68, speed: 0.021 },
  ];
  drayTrucks.forEach((tr) => scene.add(tr.mesh));
  const drayLook = new THREE.Vector3();

  const zoneSpecs = {
    berth: { target: new THREE.Vector3(-2, 3.2, -1.5), pin: new THREE.Vector3(-2, 10.6, 1.5), cam: { yaw: -0.62, pitch: 0.34, dist: 24 } },
    yard: { target: new THREE.Vector3(-9, 2.2, 13.5), pin: new THREE.Vector3(-9, 6.2, 13.5), cam: { yaw: 0.45, pitch: 0.46, dist: 23 } },
    customs: { target: new THREE.Vector3(16, 2.4, 17.5), pin: new THREE.Vector3(16, 6.0, 17.5), cam: { yaw: -0.52, pitch: 0.4, dist: 19 } },
    road: { target: new THREE.Vector3(12, 1.8, 30.5), pin: new THREE.Vector3(12, 5.2, 30.5), cam: { yaw: 0.38, pitch: 0.36, dist: 22 } },
  };
  const landmarks = zones.map((z) => {
    const spec = zoneSpecs[z.id] || zoneSpecs.berth;
    return {
      id: z.id,
      label: z.name.split(" (")[0],
      sub: z.metric.split("·")[0].trim(),
      kind: z.id,
      focusTarget: spec.target,
      pinPos: spec.pin,
      camOffset: spec.cam,
    };
  });

  let approachX = -34;

  return {
    worldType: "port",
    title: `${portCode} Terminal Twin`,
    landmarks,
    aerialCamera: {
      target: new THREE.Vector3(0, 2.0, 10.5),
      yaw: -0.46,
      pitch: 0.54,
      dist: 48,
    },
    defaultPov: "cinematic",
    update(animMs, dt, paused) {
      ocean.material.uniforms.uTime.value = animMs * 0.001;
      if (!paused) {
        approachX += dt * 1.1;
        if (approachX > 42) approachX = -46;
      }
      approachShip.position.x = approachX;
      approachShip.position.y = Math.sin(animMs * 0.0013) * 0.05;
      mooredShip.position.y = Math.sin(animMs * 0.001 + 0.8) * 0.035;
      tug.position.y = Math.sin(animMs * 0.0019) * 0.045;

      const pulse = 0.72 + 0.28 * Math.sin(animMs * 0.0032);
      lhBeacon.scale.setScalar(pulse);

      for (const cr of cranes) {
        if (!cr.trolleyGroup || !cr.hoistGroup) continue;
        const phase = Math.sin(animMs * 0.00055 + cr.phaseShift) * 0.5 + 0.5;
        cr.trolleyGroup.position.z = cr.boomDir * THREE.MathUtils.lerp(-0.3, 5.1, phase);
        const lift = Math.sin(phase * Math.PI);
        cr.hoistGroup.position.y = -0.35 + lift * 0.92;
      }

      for (const tr of drayTrucks) {
        if (!paused) tr.t = (tr.t + dt * tr.speed) % 1;
        const p = drayLoop.getPointAt(tr.t);
        const tan = drayLoop.getTangentAt(tr.t).normalize();
        tr.mesh.position.copy(p);
        drayLook.copy(p).addScaledVector(tan, 2.0);
        tr.mesh.lookAt(drayLook);
      }

      xray.curtain.material.opacity = 0.11 + Math.sin(animMs * 0.0024) * 0.05;
    },
    getCinematicPose(animMs) {
      const angle = -0.78 + Math.sin(animMs * 0.00014) * 0.48;
      return {
        target: new THREE.Vector3(0, 2.6, 5.5),
        yaw: angle,
        pitch: 0.34,
        dist: 31,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// WORLD 3: Photorealistic Maritime Strait & Chokepoint Flyover (`SUEZ` & `CAPE`)
// ---------------------------------------------------------------------------

function buildChokepointWorld(scene, textures, sunDir, placeCode) {
  const isSuez = placeCode === "SUEZ";
  const intel = PORT_LOCAL_INTEL[placeCode] || PORT_LOCAL_INTEL.SUEZ;
  const zones = intel.zones || [];

  const ocean = buildPhotorealOcean(240, 240, sunDir, isSuez ? 11.5 : -12.0, "x");
  ocean.mesh.position.set(0, 0.0, 0);
  scene.add(ocean.mesh);

  const convoyShips = [];
  let lighthouseBeam = null;
  let advisoryRing = null;

  if (isSuez) {
    const buildBank = (sideSign) => {
      const bankGeo = new THREE.PlaneGeometry(58, 176, 32, 48);
      bankGeo.rotateX(-Math.PI / 2);
      const pos = bankGeo.attributes.position;
      const cols = new Float32Array(pos.count * 3);
      const cShore = new THREE.Color(0xc2ac8c);
      const cDune = new THREE.Color(0xb1926c);
      const cEscarp = new THREE.Color(0x886c51);
      const cm = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const lz = pos.getZ(i);
        const distFromWater = sideSign > 0 ? lx + 29 : 29 - lx;
        let y = -1.2;
        if (distFromWater > 2.0) {
          const rise = Math.min(9.0, (distFromWater - 2.0) * 0.25);
          const dunes = (fbm2(lx * 0.08 + 2.5, lz * 0.08, 3) - 0.4) * 3.2;
          y = 0.55 + rise + dunes * Math.min(1, distFromWater / 14);
        }
        pos.setY(i, y);
        cm.copy(y < 1.8 ? cShore : y < 5.5 ? cDune : cEscarp);
        cols[i * 3] = cm.r; cols[i * 3 + 1] = cm.g; cols[i * 3 + 2] = cm.b;
      }
      bankGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
      bankGeo.computeVertexNormals();
      const mesh = new THREE.Mesh(
        bankGeo,
        new THREE.MeshStandardMaterial({
          map: textures.terrainDetailTex,
          bumpMap: textures.terrainDetailTex,
          bumpScale: 0.2,
          vertexColors: true,
          roughness: 0.94,
          metalness: 0.02,
        })
      );
      mesh.position.set(sideSign * 40.5, 0, 0);
      mesh.receiveShadow = true;
      scene.add(mesh);
    };
    buildBank(-1);
    buildBank(1);

    // Iconic High-Span Suez Canal Cable-Stayed Suspension Bridge
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0xe2e0da, roughness: 0.48, metalness: 0.16 });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x525860, roughness: 0.72, metalness: 0.28 });
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(38, 0.58, 2.3), deckMat);
    bridgeDeck.position.set(0, 9.4, -18);
    bridgeDeck.castShadow = true;
    const py1 = new THREE.Mesh(new THREE.BoxGeometry(1.0, 19.0, 1.25), pylonMat); py1.position.set(-14.8, 9.5, -18); py1.castShadow = true;
    const py2 = new THREE.Mesh(new THREE.BoxGeometry(1.0, 19.0, 1.25), pylonMat); py2.position.set(14.8, 9.5, -18); py2.castShadow = true;
    const cablePts = [];
    for (const px of [-14.8, 14.8]) {
      for (const tx of [-10, -6, -2, 2, 6, 10]) {
        if (Math.sign(tx) !== Math.sign(px) && Math.abs(tx) > 5) continue;
        cablePts.push(new THREE.Vector3(px, 18.2, -18), new THREE.Vector3(tx, 9.7, -18));
      }
    }
    const cables = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(cablePts),
      new THREE.LineBasicMaterial({ color: 0xd8dce0, transparent: true, opacity: 0.78 })
    );
    scene.add(bridgeDeck, py1, py2, cables);

    for (let bz = -40; bz <= 40; bz += 16) {
      const bPort = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.7, 6), new THREE.MeshStandardMaterial({ color: 0xb9342c, roughness: 0.5 }));
      bPort.position.set(-8.6, 0.25, bz);
      const bStbd = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.7, 6), new THREE.MeshStandardMaterial({ color: 0x267a52, roughness: 0.5 }));
      bStbd.position.set(8.6, 0.25, bz);
      scene.add(bPort, bStbd);
    }

    advisoryRing = new THREE.Mesh(
      new THREE.RingGeometry(6.8, 7.25, 48),
      new THREE.MeshBasicMaterial({ color: 0xd97706, transparent: true, opacity: 0.36, side: THREE.DoubleSide, depthWrite: false })
    );
    advisoryRing.rotation.x = -Math.PI / 2;
    advisoryRing.position.set(0, 0.22, 10);
    scene.add(advisoryRing);

    const configs = [
      { x: -3.6, z: 26, speed: -1.65, len: 18, dir: Math.PI },
      { x: -3.6, z: -2, speed: -1.65, len: 16, dir: Math.PI },
      { x: 3.8, z: -28, speed: 1.5, len: 19, dir: 0 },
      { x: 3.8, z: 4, speed: 1.5, len: 15, dir: 0 },
    ];
    for (const cf of configs) {
      const s = buildDetailedContainerShip(textures, { length: cf.len, width: 3.0, withWake: true });
      s.position.set(cf.x, 0, cf.z);
      s.rotation.y = cf.dir;
      scene.add(s);
      convoyShips.push({ mesh: s, speed: cf.speed });
    }
  } else {
    // CAPE OF GOOD HOPE — Sunlit Basalt Headland Peninsula & Sweeping Cliffside Lighthouse
    const cliffGeo = new THREE.PlaneGeometry(72, 102, 42, 42);
    cliffGeo.rotateX(-Math.PI / 2);
    const pos = cliffGeo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const cRock = new THREE.Color(0x5a5b58);
    const cMoss = new THREE.Color(0x47573c);
    const cPeak = new THREE.Color(0x78746c);
    const cm = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const radial = Math.hypot(lx * 0.88, lz * 0.7);
      let y = -2.2;
      if (radial < 30) {
        const dome = Math.pow(Math.max(0, 1 - radial / 30), 0.75) * 17.0;
        const tableFlat = Math.min(13.8, dome);
        const crags = (fbm2(lx * 0.14 + 3.2, lz * 0.14, 3) - 0.5) * 3.4;
        y = tableFlat + crags;
      }
      pos.setY(i, y);
      cm.copy(y > 10 ? cPeak : y > 4 ? cMoss : cRock);
      cols[i * 3] = cm.r; cols[i * 3 + 1] = cm.g; cols[i * 3 + 2] = cm.b;
    }
    cliffGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    cliffGeo.computeVertexNormals();
    const capeHeadland = new THREE.Mesh(
      cliffGeo,
      new THREE.MeshStandardMaterial({
        map: textures.terrainDetailTex,
        bumpMap: textures.terrainDetailTex,
        bumpScale: 0.25,
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.04,
      })
    );
    capeHeadland.position.set(-28, 0, -4);
    capeHeadland.receiveShadow = true;
    scene.add(capeHeadland);

    const lhBase = new THREE.Group();
    lhBase.position.set(-10.5, 9.8, 3.5);
    const lhCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 3.8, 12), new THREE.MeshStandardMaterial({ color: 0xecece6, roughness: 0.45 }));
    lhCyl.position.y = 1.9;
    lhCyl.castShadow = true;
    const lhTop = new THREE.Mesh(new THREE.SphereGeometry(0.48, 10, 10), new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));
    lhTop.position.y = 4.0;
    const beamGeo = new THREE.ConeGeometry(4.2, 26, 16, 1, true);
    beamGeo.rotateX(-Math.PI / 2);
    beamGeo.translate(0, 0, 13);
    lighthouseBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: 0xffe4b3,
        transparent: true,
        opacity: 0.09,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    lighthouseBeam.position.y = 4.0;
    lhBase.add(lhCyl, lhTop, lighthouseBeam);
    scene.add(lhBase);

    const capeShips = [
      { x: 10, z: 24, speed: -1.75, len: 21, dir: Math.PI + 0.12 },
      { x: 18, z: -12, speed: -1.55, len: 18, dir: Math.PI + 0.08 },
      { x: 26, z: -32, speed: 1.65, len: 17, dir: 0.1 },
    ];
    for (const cf of capeShips) {
      const s = buildDetailedContainerShip(textures, { length: cf.len, width: 3.3, hullColor: 0x1d3045, withWake: true });
      s.position.set(cf.x, 0, cf.z);
      s.rotation.y = cf.dir;
      scene.add(s);
      convoyShips.push({ mesh: s, speed: cf.speed });
    }
  }

  const landmarks = zones.map((z, idx) => {
    const zPos = isSuez ? [18, 6, -18, -32][idx] ?? 0 : [14, -4, -18, 22][idx] ?? 0;
    const xPos = isSuez ? [-3, 0, 0, 4][idx] ?? 0 : [10, -10, 18, 12][idx] ?? 0;
    return {
      id: z.id,
      label: z.name.split(" (")[0],
      sub: z.metric.split("·")[0].trim(),
      kind: "chokepoint",
      focusTarget: new THREE.Vector3(xPos, isSuez ? 2.5 : 4.0, zPos),
      pinPos: new THREE.Vector3(xPos, isSuez ? 7.8 : 11.0, zPos),
      camOffset: { yaw: idx % 2 === 0 ? 0.58 : -0.58, pitch: 0.36, dist: 27 },
    };
  });

  return {
    worldType: "chokepoint",
    title: isSuez ? "Suez Canal & Red Sea Strait" : "Cape of Good Hope Reroute",
    landmarks,
    aerialCamera: {
      target: new THREE.Vector3(isSuez ? 0 : 2, 3.0, 0),
      yaw: isSuez ? 0.48 : 0.62,
      pitch: 0.42,
      dist: 48,
    },
    defaultPov: "cinematic",
    update(animMs, dt, paused) {
      ocean.material.uniforms.uTime.value = animMs * 0.001;
      for (const s of convoyShips) {
        if (!paused) {
          s.mesh.position.z += dt * s.speed;
          if (s.mesh.position.z < -58) s.mesh.position.z = 56;
          if (s.mesh.position.z > 58) s.mesh.position.z = -56;
        }
        s.mesh.position.y = Math.sin(animMs * 0.0014 + s.mesh.position.x) * 0.06;
      }
      if (lighthouseBeam && !paused) lighthouseBeam.rotation.y += dt * 0.42;
      if (advisoryRing) {
        const w = 1 + Math.sin(animMs * 0.0018) * 0.05;
        advisoryRing.scale.set(w, w, 1);
      }
    },
    getCinematicPose(animMs) {
      const sweep = (isSuez ? 0.52 : 0.72) + Math.sin(animMs * 0.00014) * 0.34;
      return {
        target: new THREE.Vector3(isSuez ? 0 : 4, 2.8, isSuez ? -2 : 4),
        yaw: sweep,
        pitch: 0.32,
        dist: 30,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Critically-Damped Smooth Cinema Camera Helper (Zero Jerky Snaps!)
// ---------------------------------------------------------------------------

function smoothDampScalar(current, target, velRef, smoothTime, dt) {
  const st = Math.max(0.05, smoothTime);
  const omega = 2 / st;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velRef.v + omega * change) * dt;
  velRef.v = (velRef.v - omega * temp) * exp;
  return target + (change + temp) * exp;
}

function shortestAngleDelta(fromRad, toRad) {
  return ((((toRad - fromRad) % (Math.PI * 2)) + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
}

// ---------------------------------------------------------------------------
// Unified Photorealistic Local 3D Digital Twin Controller
// ---------------------------------------------------------------------------

export function createLocalDioramaController({
  placeCode,
  renderer = null,
  labelLayer,
  reducedMotion = false,
  onSelectLandmark = null,
  onRequestExitToEarth = null,
}) {
  const textures = getCachedPbrTextures();
  const scene = new THREE.Scene();
  // Realistic coastal late-afternoon atmospheric haze (soft silver-blue warmth — never murky black!)
  scene.fog = new THREE.FogExp2(0xc5ced6, 0.0052);

  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.3, 360);

  // Late-afternoon golden sun at 18° elevation casting long crisp architectural raking shadows!
  const sunDir = new THREE.Vector3(0.78, 0.31, -0.54).normalize();
  const skyDome = buildPhotorealSkyDome(sunDir);
  scene.add(skyDome.mesh);

  // Physically-based sky & sun environment map reflections on steel, glass, trucks & cranes!
  const envMap = getOrBuildPmremEnvMap(renderer, sunDir);
  if (envMap) {
    scene.environment = envMap;
  }

  // Balanced outdoor coastal golden-hour three-point daylight rig
  scene.add(new THREE.HemisphereLight(0xb8d8f5, 0x6b6355, 0.95));

  const sunLight = new THREE.DirectionalLight(0xffe1b5, 2.55);
  sunLight.position.copy(sunDir).multiplyScalar(78);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.width = 1024;
  sunLight.shadow.mapSize.height = 1024;
  sunLight.shadow.camera.near = 18;
  sunLight.shadow.camera.far = 160;
  sunLight.shadow.camera.left = -46;
  sunLight.shadow.camera.right = 46;
  sunLight.shadow.camera.top = 42;
  sunLight.shadow.camera.bottom = -42;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.04;
  scene.add(sunLight);

  const skyFill = new THREE.DirectionalLight(0x7fb4e6, 0.55);
  skyFill.position.set(-55, 26, 48);
  scene.add(skyFill);

  const isFactory = String(placeCode || "").startsWith("FACTORY:");
  const baseCode = isFactory ? String(placeCode).split(":")[1] || "INNSA" : String(placeCode || "INNSA");
  const isChokepoint = !isFactory && (baseCode === "SUEZ" || baseCode === "CAPE");

  const world = isFactory
    ? buildFactoryCorridorWorld(scene, textures, sunDir, baseCode)
    : isChokepoint
    ? buildChokepointWorld(scene, textures, sunDir, baseCode)
    : buildPortTerminalWorld(scene, textures, sunDir, baseCode);

  const localLabelWrap = document.createElement("div");
  localLabelWrap.className = "three-label-layer local-pin-layer";
  labelLayer.appendChild(localLabelWrap);

  const landmarkPins = world.landmarks.map((lm) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `three-local-pin ${lm.kind === "port" || lm.kind === "berth" ? "is-port" : lm.kind === "customs" ? "is-warn" : ""}`;
    btn.textContent = lm.label;
    btn.title = `${lm.label} (${lm.sub}) — Click to glide drone camera`;
    btn.setAttribute("aria-label", `Focus 3D camera on ${lm.label}`);
    btn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      focusLandmark(lm.id);
      if (onSelectLandmark) onSelectLandmark(lm.id);
    });
    localLabelWrap.appendChild(btn);
    return { lm, btn };
  });

  let povMode = world.defaultPov || "cinematic";
  let activeLandmarkId = world.landmarks[0]?.id || null;
  let userDragged = false;
  let disposed = false;
  let animTimeMs = 0;

  // Weighted Hollywood Gimbal Camera State (starts slightly higher & settles smoothly on dive-in!)
  const initPose = world.getCinematicPose(0);
  const cam = {
    yaw: initPose.yaw - 0.14,
    pitch: Math.min(0.68, initPose.pitch + 0.16),
    dist: initPose.dist + 10.5,
    targetYaw: initPose.yaw,
    targetPitch: initPose.pitch,
    targetDist: initPose.dist,
    look: initPose.target.clone(),
    targetLook: initPose.target.clone(),
    velYaw: { v: 0 },
    velPitch: { v: 0 },
    velDist: { v: 0 },
    velLookX: { v: 0 },
    velLookY: { v: 0 },
    velLookZ: { v: 0 },
    smoothTime: 0.72,
    flightArcT: 1,
    flightArcLift: 0,
  };

  function syncActivePinClasses() {
    for (const { lm, btn } of landmarkPins) {
      btn.classList.toggle("is-active", lm.id === activeLandmarkId);
    }
  }
  syncActivePinClasses();

  function triggerSmoothFlight(nextSmoothTime = 0.78, arcLift = 3.6) {
    cam.smoothTime = nextSmoothTime;
    cam.flightArcT = 0;
    cam.flightArcLift = reducedMotion ? 0 : arcLift;
  }

  function focusLandmark(landmarkId) {
    const lm = world.landmarks.find((l) => l.id === landmarkId) || world.landmarks[0];
    if (!lm) return;
    activeLandmarkId = lm.id;
    povMode = "landmark";
    userDragged = false;
    cam.targetLook.copy(lm.focusTarget);
    cam.targetYaw = lm.camOffset.yaw;
    cam.targetPitch = lm.camOffset.pitch;
    cam.targetDist = lm.camOffset.dist;
    if (typeof world.jumpHeroToStop === "function") world.jumpHeroToStop(lm.id);
    triggerSmoothFlight(0.82, 4.0);
    syncActivePinClasses();
  }

  function setPovMode(mode) {
    if (mode === "aerial") {
      povMode = "aerial";
      userDragged = false;
      cam.targetLook.copy(world.aerialCamera.target);
      cam.targetYaw = world.aerialCamera.yaw;
      cam.targetPitch = world.aerialCamera.pitch;
      cam.targetDist = world.aerialCamera.dist;
      triggerSmoothFlight(0.88, 3.0);
    } else if (mode === "landmark") {
      focusLandmark(activeLandmarkId || world.landmarks[0]?.id);
    } else {
      povMode = "cinematic";
      userDragged = false;
      triggerSmoothFlight(0.76, 2.2);
    }
  }

  function orbitBy(dx, dy) {
    userDragged = true;
    if (povMode === "cinematic") povMode = "landmark";
    cam.smoothTime = 0.22;
    cam.flightArcT = 1;
    cam.targetYaw -= dx * 0.0058;
    cam.targetPitch = THREE.MathUtils.clamp(cam.targetPitch + dy * 0.0048, 0.14, 1.2);
  }

  function zoomBy(deltaDist) {
    const maxDist = 66;
    const next = cam.targetDist + deltaDist;
    if (deltaDist > 0 && next > maxDist && onRequestExitToEarth) {
      onRequestExitToEarth();
      return;
    }
    userDragged = true;
    if (povMode === "cinematic") povMode = "landmark";
    cam.smoothTime = 0.28;
    cam.targetDist = THREE.MathUtils.clamp(next, 9.5, maxDist + 2);
  }

  function startPullOutAscent() {
    userDragged = true;
    povMode = "aerial";
    cam.smoothTime = 0.58;
    cam.targetPitch = Math.min(1.18, cam.pitch + 0.34);
    cam.targetDist = Math.min(78, cam.dist + 22);
  }

  const projVec = new THREE.Vector3();

  function render(activeRenderer, _now, dt, viewW, viewH, paused) {
    if (disposed) return;
    if (!paused) animTimeMs += dt * 1000;
    skyDome.material.uniforms.uTime.value = animTimeMs * 0.001;
    world.update(animTimeMs, dt, paused);

    if (povMode === "cinematic" && !userDragged) {
      const pose = world.getCinematicPose(animTimeMs);
      cam.targetLook.copy(pose.target);
      cam.targetYaw = pose.yaw;
      cam.targetPitch = pose.pitch;
      cam.targetDist = pose.dist;
    }

    if (reducedMotion) {
      cam.yaw = cam.targetYaw;
      cam.pitch = cam.targetPitch;
      cam.dist = cam.targetDist;
      cam.look.copy(cam.targetLook);
      cam.flightArcT = 1;
    } else {
      const st = cam.smoothTime;
      const targetYawUnwrapped = cam.yaw + shortestAngleDelta(cam.yaw, cam.targetYaw);
      cam.yaw = smoothDampScalar(cam.yaw, targetYawUnwrapped, cam.velYaw, st, dt);
      cam.pitch = smoothDampScalar(cam.pitch, cam.targetPitch, cam.velPitch, st, dt);
      cam.dist = smoothDampScalar(cam.dist, cam.targetDist, cam.velDist, st, dt);
      cam.look.x = smoothDampScalar(cam.look.x, cam.targetLook.x, cam.velLookX, st, dt);
      cam.look.y = smoothDampScalar(cam.look.y, cam.targetLook.y, cam.velLookY, st, dt);
      cam.look.z = smoothDampScalar(cam.look.z, cam.targetLook.z, cam.velLookZ, st, dt);
      if (cam.flightArcT < 1) {
        cam.flightArcT = Math.min(1, cam.flightArcT + dt * 0.85);
      }
    }

    const arcBonusY = Math.sin(cam.flightArcT * Math.PI) * cam.flightArcLift;
    const cosP = Math.cos(cam.pitch);
    const camX = cam.look.x + Math.sin(cam.yaw) * cosP * cam.dist;
    const camY = Math.max(2.0, cam.look.y + Math.sin(cam.pitch) * cam.dist + arcBonusY);
    const camZ = cam.look.z + Math.cos(cam.yaw) * cosP * cam.dist;

    camera.aspect = Math.max(0.4, viewW / Math.max(1, viewH));
    camera.updateProjectionMatrix();
    camera.position.set(camX, camY, camZ);
    camera.lookAt(cam.look);

    activeRenderer.render(scene, camera);

    const padX = viewW < 440 ? 92 : 84;
    const padTop = viewW < 640 ? 116 : 96;
    const padBottom = viewW < 640 ? 108 : 88;
    const placed = [];

    for (const { lm, btn } of landmarkPins) {
      projVec.copy(lm.pinPos).project(camera);
      const inFront = projVec.z >= -1 && projVec.z <= 1;
      const x = (projVec.x * 0.5 + 0.5) * viewW;
      const y = (-projVec.y * 0.5 + 0.5) * viewH;
      const inside = inFront && x >= padX && x <= viewW - padX && y >= padTop && y <= viewH - padBottom;
      const hitsBottomLeftCard = viewW >= 640 && x < 370 && y > viewH - 235;
      const collides = placed.some((b) => Math.abs(x - b.x) < 126 && Math.abs(y - b.y) < 38);
      const show = inside && !hitsBottomLeftCard && !collides;
      if (show) {
        placed.push({ x, y });
        btn.style.transform = `translate(-50%, -100%) translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      }
      btn.classList.toggle("is-hidden", !show);
      btn.setAttribute("aria-hidden", String(!show));
      btn.tabIndex = show ? 0 : -1;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.environment = null;
    const seenGeos = new Set();
    const seenMats = new Set();
    scene.traverse((child) => {
      if (child.isInstancedMesh && typeof child.dispose === "function") {
        child.dispose();
      }
      if (child.geometry && !seenGeos.has(child.geometry)) {
        seenGeos.add(child.geometry);
        child.geometry.dispose();
      }
      if (child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const mat of mats) {
          if (!mat || seenMats.has(mat)) continue;
          seenMats.add(mat);
          for (const val of Object.values(mat)) {
            if (val && typeof val === "object" && val.isTexture && !textures.textureSet.has(val) && typeof val.dispose === "function") {
              val.dispose();
            }
          }
          if (typeof mat.dispose === "function") mat.dispose();
        }
      }
    });
    if (localLabelWrap.parentNode) localLabelWrap.parentNode.removeChild(localLabelWrap);
  }

  return {
    placeCode,
    worldType: world.worldType,
    getPovMode: () => povMode,
    focusLandmark,
    setPovMode,
    orbitBy,
    zoomBy,
    startPullOutAscent,
    render,
    dispose,
  };
}
