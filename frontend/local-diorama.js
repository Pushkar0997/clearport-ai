/**
 * ClearPort — Cinematic Golden-Hour 3D Local Digital Twin Engine
 *
 * Renders realistic, animated, camera-directed 3D aerial scenes inside the unified
 * single-canvas WebGLRenderer (`canvas count === 1`) when the user zooms into a
 * Factory Road Corridor, Deep-Water Port Terminal, or Maritime Chokepoint Strait:
 *
 *   1. `FACTORY:*` — Sculpted relief hills, multi-lane asphalt expressway + viaduct,
 *                    industrial stuffing plant, toll plaza, bonded CFS + X-ray customs,
 *                    deep-water port cranes & moored ship, animated 40ft hero semi-truck.
 *   2. `PORT`      — GLSL animated harbor basin, 400m moored & approaching container ships,
 *                    4 articulated STS gantry cranes hoisting containers, instanced container
 *                    yard + RTG cranes, SOLAS VGM weighbridge, customs portal, rail/road link.
 *   3. `CHOKEPOINT`— Suez terraced desert strait + suspension bridge + vessel convoy, OR
 *                    Cape of Good Hope basalt cliffs + sweeping lighthouse + deep-sea ships.
 *
 * Engineered for 60fps on constrained integrated GPUs via InstancedMesh batching,
 * procedural cached PBR canvas maps, custom GLSL sky/ocean shaders, and strict GPU disposal.
 */

import * as THREE from "/vendor/three.module.min.js";
import { FACTORY_ROAD_ROUTES, MARITIME_PORTS, PORT_LOCAL_INTEL } from "/corridors.js?v=20261220d";

// ---------------------------------------------------------------------------
// Cached Procedural PBR Canvas Textures (Built once, shared across local views)
// ---------------------------------------------------------------------------

let cachedTextures = null;

function getCachedDioramaTextures() {
  if (cachedTextures) return cachedTextures;

  // 1. Weathered 4-lane Divided Asphalt Expressway Texture
  const roadCanvas = document.createElement("canvas");
  roadCanvas.width = 512;
  roadCanvas.height = 512;
  const rctx = roadCanvas.getContext("2d");
  rctx.fillStyle = "#1c2430";
  rctx.fillRect(0, 0, 512, 512);
  let seed = 9187;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 4200; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const lum = 22 + Math.floor(rand() * 24);
    rctx.fillStyle = `rgb(${lum},${lum + 4},${lum + 10})`;
    rctx.fillRect(x, y, 2, 2);
  }
  // Subtle wheel-track wear bands
  rctx.fillStyle = "rgba(10, 14, 22, 0.28)";
  [105, 190, 322, 407].forEach((tx) => rctx.fillRect(tx - 16, 0, 32, 512));
  // Crisp outer shoulder lines
  rctx.fillStyle = "rgba(226, 232, 240, 0.85)";
  rctx.fillRect(28, 0, 6, 512);
  rctx.fillRect(478, 0, 6, 512);
  // Double amber median divider
  rctx.fillStyle = "#eab308";
  rctx.fillRect(248, 0, 5, 512);
  rctx.fillRect(259, 0, 5, 512);
  // Dashed lane markers
  rctx.fillStyle = "rgba(241, 245, 249, 0.78)";
  for (let y = 16; y < 512; y += 64) {
    rctx.fillRect(142, y, 5, 32);
    rctx.fillRect(365, y, 5, 32);
  }
  const asphaltTex = new THREE.CanvasTexture(roadCanvas);
  asphaltTex.wrapS = THREE.RepeatWrapping;
  asphaltTex.wrapT = THREE.RepeatWrapping;
  asphaltTex.colorSpace = THREE.SRGBColorSpace;
  asphaltTex.anisotropy = 4;

  // 2. Industrial Concrete Port Apron & Container Yard Grid Texture
  const concCanvas = document.createElement("canvas");
  concCanvas.width = 512;
  concCanvas.height = 512;
  const cctx = concCanvas.getContext("2d");
  cctx.fillStyle = "#323d4c";
  cctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 3600; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const v = 42 + Math.floor(rand() * 24);
    cctx.fillStyle = `rgb(${v},${v + 7},${v + 16})`;
    cctx.fillRect(x, y, 3, 3);
  }
  cctx.strokeStyle = "rgba(15, 23, 42, 0.35)";
  cctx.lineWidth = 2;
  for (let g = 0; g <= 512; g += 64) {
    cctx.beginPath();
    cctx.moveTo(g, 0);
    cctx.lineTo(g, 512);
    cctx.stroke();
    cctx.beginPath();
    cctx.moveTo(0, g);
    cctx.lineTo(512, g);
    cctx.stroke();
  }
  // Subtle safety bay stripes
  cctx.strokeStyle = "rgba(250, 204, 21, 0.28)";
  cctx.lineWidth = 3;
  cctx.strokeRect(14, 14, 484, 484);
  const concreteTex = new THREE.CanvasTexture(concCanvas);
  concreteTex.wrapS = THREE.RepeatWrapping;
  concreteTex.wrapT = THREE.RepeatWrapping;
  concreteTex.colorSpace = THREE.SRGBColorSpace;
  concreteTex.anisotropy = 4;

  // 3. Corrugated ISO Steel Container Rib Texture (tinted per instance)
  const ribCanvas = document.createElement("canvas");
  ribCanvas.width = 128;
  ribCanvas.height = 64;
  const bctx = ribCanvas.getContext("2d");
  bctx.fillStyle = "#e2e8f0";
  bctx.fillRect(0, 0, 128, 64);
  for (let x = 0; x < 128; x += 8) {
    bctx.fillStyle = "rgba(15, 23, 42, 0.22)";
    bctx.fillRect(x, 4, 3, 56);
    bctx.fillStyle = "rgba(255, 255, 255, 0.18)";
    bctx.fillRect(x + 3, 4, 2, 56);
  }
  bctx.fillStyle = "rgba(15, 23, 42, 0.3)";
  bctx.fillRect(0, 0, 128, 4);
  bctx.fillRect(0, 60, 128, 4);
  const corrugatedTex = new THREE.CanvasTexture(ribCanvas);
  corrugatedTex.colorSpace = THREE.SRGBColorSpace;

  // 4. Industrial Building Facade with Warm Dusk Clerestory Windows
  const facCanvas = document.createElement("canvas");
  facCanvas.width = 256;
  facCanvas.height = 256;
  const fctx = facCanvas.getContext("2d");
  fctx.fillStyle = "#3b4c61";
  fctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 10) {
    fctx.fillStyle = x % 20 === 0 ? "rgba(15, 23, 42, 0.22)" : "rgba(255, 255, 255, 0.06)";
    fctx.fillRect(x, 0, 4, 256);
  }
  // Lit dusk office/factory clerestory window strips
  fctx.fillStyle = "#fde68a";
  for (let row = 42; row < 185; row += 56) {
    for (let col = 16; col < 240; col += 36) {
      fctx.fillStyle = (row + col) % 72 === 0 ? "#fcd34d" : "#7dd3fc";
      fctx.fillRect(col, row, 24, 18);
      fctx.fillStyle = "rgba(15, 23, 42, 0.35)";
      fctx.fillRect(col + 11, row, 2, 18);
    }
  }
  const buildingTex = new THREE.CanvasTexture(facCanvas);
  buildingTex.wrapS = THREE.RepeatWrapping;
  buildingTex.wrapT = THREE.RepeatWrapping;
  buildingTex.colorSpace = THREE.SRGBColorSpace;

  // 5. Soft Radial Volumetric Light-Pool Texture (zero hard triangle cone edges!)
  const glowCanvas = document.createElement("canvas");
  glowCanvas.width = 128;
  glowCanvas.height = 128;
  const gctx = glowCanvas.getContext("2d");
  const grad = gctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, "rgba(255, 244, 214, 0.85)");
  grad.addColorStop(0.32, "rgba(253, 224, 148, 0.36)");
  grad.addColorStop(0.7, "rgba(251, 191, 36, 0.09)");
  grad.addColorStop(1, "rgba(251, 191, 36, 0.0)");
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 128, 128);
  const glowTex = new THREE.CanvasTexture(glowCanvas);
  glowTex.colorSpace = THREE.SRGBColorSpace;

  const textureSet = new Set([asphaltTex, concreteTex, corrugatedTex, buildingTex, glowTex]);
  cachedTextures = { asphaltTex, concreteTex, corrugatedTex, buildingTex, glowTex, textureSet };
  return cachedTextures;
}

const CONTAINER_PALETTE = [
  0x0b6aa8, // Maersk / Maritime Blue
  0xc8432b, // Hamburg-Sud / Oxide Red
  0xd97706, // Hapag-Lloyd Amber Orange
  0x0f766e, // Evergreen / ONE Teal
  0x334155, // Slate Steel
  0x1d4ed8, // CMA CGM Cobalt
  0xe2e8f0, // Reefer White
];

// ---------------------------------------------------------------------------
// Custom GLSL Golden-Hour Sky Dome & Animated Shimmering Ocean Shaders
// ---------------------------------------------------------------------------

function buildGoldenHourSkyDome(sunDir) {
  const geo = new THREE.SphereGeometry(185, 32, 20);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenith: { value: new THREE.Color(0x07172e) },
      uMidSky: { value: new THREE.Color(0x163d69) },
      uHorizon: { value: new THREE.Color(0xd68545) },
      uSunColor: { value: new THREE.Color(0xffe1b0) },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uMidSky;
      uniform vec3 uHorizon;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 sky = mix(uHorizon, uMidSky, smoothstep(0.0, 0.28, h));
        sky = mix(sky, uZenith, smoothstep(0.22, 0.85, h));
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        float halo = pow(sunAmt, 10.0) * 0.45 + pow(sunAmt, 96.0) * 0.95;
        vec3 col = sky + uSunColor * halo * smoothstep(-0.08, 0.14, d.y);
        // Subtle lower ocean-bounce tint below horizon
        if (d.y < 0.0) {
          col = mix(uHorizon * 0.42, vec3(0.025, 0.075, 0.14), smoothstep(0.0, -0.35, d.y));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  return new THREE.Mesh(geo, mat);
}

function buildAnimatedOceanPlane(width, depth, sunDir, foamEdgeCoord = null, foamAxis = "x") {
  const geo = new THREE.PlaneGeometry(width, depth, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uDeepColor: { value: new THREE.Color(0x051c33) },
      uShallowColor: { value: new THREE.Color(0x0e4c70) },
      uSkyTint: { value: new THREE.Color(0x4b89bd) },
      uSunTint: { value: new THREE.Color(0xffd296) },
      uFogColor: { value: new THREE.Color(0x162b46) },
      uFogDensity: { value: 0.0082 },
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
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyTint;
      uniform vec3 uSunTint;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uFoamEdge;
      uniform float uFoamAxis;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz;
        float t = uTime;
        // Multi-directional ocean swell normal perturbation (analytic, zero texture fetch)
        float w1 = sin(p.x * 0.42 + p.y * 0.25 + t * 1.35);
        float w2 = cos(p.x * 0.78 - p.y * 0.62 + t * 1.85);
        float w3 = sin(p.x * 1.55 + p.y * 1.32 - t * 2.25);
        float w4 = cos(p.x * 2.6 - p.y * 2.1 + t * 2.9);

        vec3 n = normalize(vec3(
          (w1 * 0.055 + w2 * 0.04 + w3 * 0.025 + w4 * 0.015),
          1.0,
          (w1 * 0.04 - w2 * 0.05 + w3 * 0.028 - w4 * 0.014)
        ));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 sunDir = normalize(uSunDir);
        float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.4);

        vec3 waterCol = mix(uDeepColor, uShallowColor, clamp(0.32 + w1 * 0.14 + w2 * 0.08, 0.0, 1.0));
        waterCol = mix(waterCol, uSkyTint, clamp(fresnel * 0.58, 0.0, 0.65));

        // Crisp golden sun glitter path across waves
        vec3 halfVec = normalize(sunDir + viewDir);
        float specBroad = pow(max(dot(n, halfVec), 0.0), 42.0) * 0.48;
        float specSharp = pow(max(dot(n, halfVec), 0.0), 220.0) * 1.35;
        waterCol += uSunTint * (specBroad + specSharp);

        // Subtle shoreline / seawall whitewater ripple
        if (uFoamEdge < 5000.0) {
          float coord = mix(vWorldPos.x, vWorldPos.z, uFoamAxis);
          float distToEdge = abs(coord - uFoamEdge);
          float foamBand = smoothstep(2.4, 0.0, distToEdge) * (0.45 + 0.35 * sin(p.y * 1.4 + p.x * 1.4 - t * 2.4));
          waterCol = mix(waterCol, vec3(0.76, 0.89, 0.96), clamp(foamBand * 0.55, 0.0, 0.55));
        }

        // Exponential distance fog matching THREE.FogExp2 (avoid pow(0.0, y))
        float dist = length(cameraPosition - vWorldPos);
        float fd = dist * uFogDensity;
        float fogFactor = 1.0 - exp(-(fd * fd));
        waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 0.92));

        gl_FragColor = vec4(waterCol, 1.0);
      }
    `,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  return { mesh, material: mat };
}

// ---------------------------------------------------------------------------
// Shared Realistic Architectural & Maritime Prop Builders
// ---------------------------------------------------------------------------

function buildDetailedContainerShip(textures, { length = 22, width = 3.8, hullColor = 0x10233a, withWake = false } = {}) {
  const ship = new THREE.Group();
  const hullMat = new THREE.MeshStandardMaterial({ color: hullColor, roughness: 0.58, metalness: 0.35 });
  const redKeelMat = new THREE.MeshStandardMaterial({ color: 0x9e2a22, roughness: 0.65, metalness: 0.2 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x2a3b4e, roughness: 0.72, metalness: 0.18 });
  const bridgeMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.45, metalness: 0.1 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, emissive: 0x0369a1, emissiveIntensity: 0.45, roughness: 0.15, metalness: 0.7 });
  const funnelMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.5, metalness: 0.25 });

  // Lower oxide-red boot-top waterline + dark navy freeboard hull
  const bodyLen = length * 0.78;
  const keel = new THREE.Mesh(new THREE.BoxGeometry(width, 0.52, bodyLen), redKeelMat);
  keel.position.set(0, 0.14, -length * 0.06);
  const hull = new THREE.Mesh(new THREE.BoxGeometry(width, 1.15, bodyLen), hullMat);
  hull.position.set(0, 0.92, -length * 0.06);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(width * 0.96, 0.12, bodyLen * 0.98), deckMat);
  deck.position.set(0, 1.54, -length * 0.06);

  // Raked sculpted maritime bow
  const bowShape = new THREE.Shape();
  bowShape.moveTo(-width * 0.5, 0);
  bowShape.lineTo(width * 0.5, 0);
  bowShape.quadraticCurveTo(width * 0.42, length * 0.16, 0, length * 0.25);
  bowShape.quadraticCurveTo(-width * 0.42, length * 0.16, -width * 0.5, 0);
  const bowGeo = new THREE.ExtrudeGeometry(bowShape, { depth: 1.52, bevelEnabled: false });
  bowGeo.rotateX(Math.PI / 2);
  const bowMesh = new THREE.Mesh(bowGeo, hullMat);
  bowMesh.position.set(0, 1.54, bodyLen * 0.5 - length * 0.06);

  // Bulbous bow tip
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(width * 0.18, 10, 8), redKeelMat);
  bulb.scale.set(0.85, 0.65, 1.9);
  bulb.position.set(0, 0.18, bodyLen * 0.5 + length * 0.18);

  // White multi-tier Navigation Bridge Tower & Wing Walkways
  const bridgeZ = -length * 0.26;
  const towerLower = new THREE.Mesh(new THREE.BoxGeometry(width * 0.86, 2.4, length * 0.11), bridgeMat);
  towerLower.position.set(0, 2.75, bridgeZ);
  const bridgeWings = new THREE.Mesh(new THREE.BoxGeometry(width * 1.18, 0.42, length * 0.05), bridgeMat);
  bridgeWings.position.set(0, 4.05, bridgeZ + 0.15);
  const bridgeGlass = new THREE.Mesh(new THREE.BoxGeometry(width * 1.05, 0.22, length * 0.054), glassMat);
  bridgeGlass.position.set(0, 4.08, bridgeZ + 0.18);
  const funnel = new THREE.Mesh(new THREE.BoxGeometry(width * 0.28, 1.45, length * 0.06), funnelMat);
  funnel.position.set(0, 3.25, bridgeZ - length * 0.09);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.09, 1.65, 6), bridgeMat);
  mast.position.set(0, 5.05, bridgeZ + 0.1);
  const mastBeacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xfef08a })
  );
  mastBeacon.position.set(0, 5.9, bridgeZ + 0.1);

  ship.add(keel, hull, deck, bowMesh, bulb, towerLower, bridgeWings, bridgeGlass, funnel, mast, mastBeacon);

  // Instanced Multi-Tier Container Bays loaded on Deck (1 draw call!)
  const boxGeo = new THREE.BoxGeometry(0.76, 0.44, 1.75);
  const boxMat = new THREE.MeshStandardMaterial({
    map: textures.corrugatedTex,
    roughness: 0.52,
    metalness: 0.28,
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
        dummy.position.set((cx - (cols - 1) * 0.5) * 0.84, 1.82 + t * 0.46, bz);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        matrices.push(dummy.matrix.clone());
        colorObj.setHex(CONTAINER_PALETTE[nextC() % CONTAINER_PALETTE.length]);
        colors.push(colorObj.clone());
      }
    }
  }
  if (matrices.length > 0) {
    const inst = new THREE.InstancedMesh(boxGeo, boxMat, matrices.length);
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

  // Subtle trailing foam wake for underway ships
  if (withWake) {
    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const wakeGeo = new THREE.PlaneGeometry(width * 1.15, length * 0.72);
    wakeGeo.rotateX(-Math.PI / 2);
    const wake = new THREE.Mesh(wakeGeo, wakeMat);
    wake.position.set(0, 0.08, -length * 0.82);
    ship.add(wake);
  }

  return ship;
}

function buildStsGantryCrane(textures, { paintColor = 0x0b63b8, boomDir = -1, animated = false } = {}) {
  const crane = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({ color: paintColor, roughness: 0.42, metalness: 0.48 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.6, metalness: 0.5 });
  const cabMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.2 });

  // 4 portal legs + bogie beams
  const legGeo = new THREE.BoxGeometry(0.28, 6.2, 0.28);
  const legOffsets = [[-1.3, -1.5], [1.3, -1.5], [-1.3, 1.5], [1.3, 1.5]];
  for (const [lx, lz] of legOffsets) {
    const leg = new THREE.Mesh(legGeo, steelMat);
    leg.position.set(lx, 3.1, lz);
    crane.add(leg);
  }
  const bogieL = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.38, 3.6), darkMat);
  bogieL.position.set(-1.3, 0.2, 0);
  const bogieR = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.38, 3.6), darkMat);
  bogieR.position.set(1.3, 0.2, 0);
  crane.add(bogieL, bogieR);

  // Horizontal portal cross-girders + high apex A-frame
  const cross1 = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.36, 3.3), steelMat);
  cross1.position.set(0, 4.4, 0);
  const apexL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.6, 0.24), steelMat);
  apexL.position.set(-1.05, 7.6, 0);
  const apexR = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.6, 0.24), steelMat);
  apexR.position.set(1.05, 7.6, 0);
  const apexTop = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.3, 0.45), steelMat);
  apexTop.position.set(0, 9.3, 0);
  crane.add(cross1, apexL, apexR, apexTop);

  // Cantilevered horizontal outreach boom extending over the vessel (along Z * boomDir)
  const boomLen = 10.6;
  const boom = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.44, boomLen), steelMat);
  boom.position.set(0, 5.75, boomDir * 2.1);
  const machHouse = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.95, 2.2), cabMat);
  machHouse.position.set(0, 6.4, -boomDir * 1.1);

  // Tension stay-cables from apex to outer & inner boom tips
  const stayMat = new THREE.LineBasicMaterial({ color: 0x94a3b8 });
  const stayPts = [
    new THREE.Vector3(-0.9, 9.2, 0), new THREE.Vector3(-0.35, 5.95, boomDir * 6.8),
    new THREE.Vector3(0.9, 9.2, 0), new THREE.Vector3(0.35, 5.95, boomDir * 6.8),
    new THREE.Vector3(-0.9, 9.2, 0), new THREE.Vector3(-0.35, 5.95, -boomDir * 2.8),
    new THREE.Vector3(0.9, 9.2, 0), new THREE.Vector3(0.35, 5.95, -boomDir * 2.8),
  ];
  const stays = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(stayPts), stayMat);
  crane.add(boom, machHouse, stays);

  // Moving Trolley + Hoist Cables + Suspended 40ft Container
  let trolleyGroup = null;
  let hoistGroup = null;
  if (animated) {
    trolleyGroup = new THREE.Group();
    trolleyGroup.position.set(0, 5.42, boomDir * 3.2);
    const trolleyCab = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.34, 0.95), darkMat);
    trolleyGroup.add(trolleyCab);

    hoistGroup = new THREE.Group();
    const wireGeo = new THREE.CylinderGeometry(0.03, 0.03, 2.4, 4);
    const wireMat = new THREE.MeshBasicMaterial({ color: 0xcbd5e1 });
    const w1 = new THREE.Mesh(wireGeo, wireMat); w1.position.set(-0.35, -1.2, 0);
    const w2 = new THREE.Mesh(wireGeo, wireMat); w2.position.set(0.35, -1.2, 0);
    const spreader = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.16, 0.78), new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 }));
    spreader.position.set(0, -2.4, 0);
    const liftedBox = new THREE.Mesh(
      new THREE.BoxGeometry(1.72, 0.62, 0.74),
      new THREE.MeshStandardMaterial({ map: textures.corrugatedTex, color: 0xea580c, roughness: 0.45, metalness: 0.25 })
    );
    liftedBox.position.set(0, -2.8, 0);
    hoistGroup.add(w1, w2, spreader, liftedBox);
    trolleyGroup.add(hoistGroup);
    crane.add(trolleyGroup);
  }

  return { group: crane, trolleyGroup, hoistGroup, boomDir };
}

function buildSemiTruck(textures, { containerColor = 0x0066e5, cabColor = 0xf8fafc, isHero = false } = {}) {
  const truck = new THREE.Group();
  const cabMat = new THREE.MeshStandardMaterial({ color: cabColor, roughness: 0.35, metalness: 0.35 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.85 });
  const chassisMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.4 });
  const boxMat = new THREE.MeshStandardMaterial({
    map: textures.corrugatedTex,
    color: containerColor,
    roughness: 0.42,
    metalness: 0.28,
    emissive: isHero ? containerColor : 0x000000,
    emissiveIntensity: isHero ? 0.18 : 0,
  });

  // Flatbed chassis + 40ft container
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.14, 2.55), chassisMat);
  chassis.position.set(0, 0.24, -0.35);
  const container = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.68, 2.15), boxMat);
  container.position.set(0, 0.66, -0.52);

  // Aerodynamic Tractor Cab (forward is +Z)
  const cab = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.66, 0.66), cabMat);
  cab.position.set(0, 0.62, 0.96);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.38, 0.34), cabMat);
  nose.position.set(0, 0.46, 1.38);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.24, 0.08), glassMat);
  windshield.position.set(0, 0.76, 1.29);

  // Twin Warm Headlights & Tail Lights
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfef9c3 });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  const hl1 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.04), headMat); hl1.position.set(-0.2, 0.38, 1.56);
  const hl2 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.04), headMat); hl2.position.set(0.2, 0.38, 1.56);
  const tl1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.04), tailMat); tl1.position.set(-0.24, 0.26, -1.62);
  const tl2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.04), tailMat); tl2.position.set(0.24, 0.26, -1.62);

  truck.add(chassis, container, cab, nose, windshield, hl1, hl2, tl1, tl2);

  // Hero Truck gets soft radial headlight light-pool on tarmac + emerald GPS roof beacon (zero hard cone edges!)
  if (isHero) {
    const poolGeo = new THREE.PlaneGeometry(1.75, 3.6);
    poolGeo.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(
      poolGeo,
      new THREE.MeshBasicMaterial({
        map: textures.glowTex,
        color: 0xfef3c7,
        transparent: true,
        opacity: 0.58,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    pool.position.set(0, 0.09, 3.15);
    const roofBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x34d399 })
    );
    roofBeacon.position.set(0, 1.06, 0.96);
    truck.add(pool, roofBeacon);
  }
  return truck;
}

function buildCustomsXrayArch() {
  const arch = new THREE.Group();
  const frameMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.4 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 });
  const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.8, 1.4), frameMat); p1.position.set(-1.7, 1.4, 0);
  const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.8, 1.4), frameMat); p2.position.set(1.7, 1.4, 0);
  const top = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.55, 1.5), frameMat); top.position.set(0, 2.95, 0);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(3.96, 0.14, 1.54), accentMat); stripe.position.set(0, 2.75, 0);
  const curtain = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 2.55),
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  curtain.position.set(0, 1.35, 0);
  arch.add(p1, p2, top, stripe, curtain);
  return { group: arch, curtain };
}

function buildFloodlightMasts(positions, textures) {
  const group = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.5, metalness: 0.6 });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  const poolMat = new THREE.MeshBasicMaterial({
    map: textures.glowTex,
    color: 0xfde68a,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const poleGeo = new THREE.CylinderGeometry(0.06, 0.12, 5.8, 6);
  const headGeo = new THREE.BoxGeometry(0.85, 0.22, 0.35);
  const poolGeo = new THREE.PlaneGeometry(8.5, 8.5);
  poolGeo.rotateX(-Math.PI / 2);

  for (const [x, y, z] of positions) {
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(x, y + 2.9, z);
    const head = new THREE.Mesh(headGeo, headMat);
    head.position.set(x, y + 5.85, z);
    const pool = new THREE.Mesh(poolGeo, poolMat);
    pool.position.set(x, y + 0.08, z);
    group.add(pole, head, pool);
  }
  return group;
}

function addContainerStacksInstanced(scene, textures, blocks) {
  const boxGeo = new THREE.BoxGeometry(1.75, 0.66, 0.78);
  const boxMat = new THREE.MeshStandardMaterial({
    map: textures.corrugatedTex,
    roughness: 0.52,
    metalness: 0.24,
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
          dummy.position.set(
            b.x + c * 1.98,
            b.y + 0.34 + t * 0.68,
            b.z + r * 0.96
          );
          dummy.rotation.set(0, b.rotY || 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          matrices.push(dummy.matrix.clone());
          col.setHex(CONTAINER_PALETTE[next() % CONTAINER_PALETTE.length]);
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
// Ribbon Mesh Builder for Realistic Curved 3D Divided Asphalt Expressway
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

    // Top asphalt deck elevated cleanly above graded roadbed
    const lx = p.x - side.x * halfWidth;
    const ly = p.y + 0.18;
    const lz = p.z - side.z * halfWidth;
    const rx = p.x + side.x * halfWidth;
    const ry = p.y + 0.18;
    const rz = p.z + side.z * halfWidth;

    positions.push(lx, ly, lz, rx, ry, rz);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, vCoord, 1, vCoord);

    // Concrete deck side fascia skirts (left & right shoulders)
    curbPos.push(
      lx, ly + 0.14, lz,
      lx, ly - 0.55, lz,
      rx, ry + 0.14, rz,
      rx, ry - 0.55, rz
    );
    curbNorm.push(-side.x, 0, -side.z, -side.x, 0, -side.z, side.x, 0, side.z, side.x, 0, side.z);

    if (i < segments) {
      const base = i * 2;
      // Counter-clockwise winding viewed from +Y so geometric normal is (0, +1, 0)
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
// WORLD 1: Inland Factory -> Port Expressway Digital Twin (`FACTORY:*`)
// ---------------------------------------------------------------------------

function buildFactoryCorridorWorld(scene, textures, sunDir, originCode) {
  const road = FACTORY_ROAD_ROUTES[originCode] || FACTORY_ROAD_ROUTES.INNSA;
  const waypoints = road.waypoints || [];
  const port = MARITIME_PORTS[originCode] || MARITIME_PORTS.INNSA;

  // 1. Sculpted 3D Relief Terrain (Highland Plant -> Mountain Ghat -> Coastal Plain -> Sea)
  const terrainW = 140;
  const terrainD = 110;
  const terrainGeo = new THREE.PlaneGeometry(terrainW, terrainD, 84, 54);
  terrainGeo.rotateX(-Math.PI / 2);

  // Road centerline function in world space (X: -32 -> +27)
  const roadZAtX = (x) => Math.sin((x + 30) * 0.088) * 6.5 - Math.cos((x + 12) * 0.05) * 2.2;
  const roadYAtX = (x) => {
    const t = THREE.MathUtils.clamp((x + 32) / 59, 0, 1);
    const base = THREE.MathUtils.lerp(4.8, 0.72, Math.pow(t, 0.85));
    const ghatBump = Math.exp(-Math.pow((x + 2) / 11, 2)) * 1.45;
    return base + ghatBump;
  };

  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const cSand = new THREE.Color(0x524c42);
  const cPlain = new THREE.Color(0x1f362a);
  const cHill = new THREE.Color(0x284333);
  const cRidge = new THREE.Color(0x474f57);
  const cKutch = new THREE.Color(0x6b5a44);
  const cMix = new THREE.Color();
  const isArid = originCode === "INMUN";

  const terrainYAt = (x, z) => {
    if (x > 26.5) return -Math.min(4.2, (x - 26.5) * 0.45);
    const rz = roadZAtX(x);
    const ry = roadYAtX(x);
    const distRoad = Math.abs(z - rz);
    const roadBlend = THREE.MathUtils.smoothstep(distRoad, 3.6, 12.0);
    const hillAmp = isArid ? 2.4 : 5.4;
    const n1 = Math.sin(x * 0.085 + 0.6) * Math.cos(z * 0.092 - 0.4) * hillAmp;
    const n2 = Math.sin(x * 0.19 - z * 0.15) * (hillAmp * 0.36);
    const backRange = Math.max(0, -z - 12) * (isArid ? 0.16 : 0.34);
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

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const y = terrainYAt(x, z);
    posAttr.setY(i, y);

    if (y < 0.35) cMix.copy(cSand);
    else if (y < 3.6) cMix.copy(isArid ? cKutch : cPlain).lerp(cHill, y / 3.6);
    else cMix.copy(isArid ? cKutch : cHill).lerp(cRidge, Math.min(1, (y - 3.6) / 6.5));
    colors[i * 3] = cMix.r;
    colors[i * 3 + 1] = cMix.g;
    colors[i * 3 + 2] = cMix.b;
  }
  terrainGeo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(
    terrainGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.04 })
  );
  scene.add(terrainMesh);

  // 2. Shimmering Animated Ocean along Coastal Edge (X >= 25.5)
  const ocean = buildAnimatedOceanPlane(160, 170, sunDir, 26.8, "x");
  ocean.mesh.position.set(88, 0.0, 0);
  scene.add(ocean.mesh);

  // 3. Curved 4-Lane Divided Asphalt Expressway + Concrete Guardrail Fascia + Viaduct Piers + Streetlamps
  const roadPts = [];
  for (let x = -31; x <= 26.5; x += 2.5) {
    roadPts.push(new THREE.Vector3(x, roadYAtX(x), roadZAtX(x)));
  }
  const roadCurve = new THREE.CatmullRomCurve3(roadPts, false, "catmullrom", 0.35);
  const { topGeo, curbGeo } = buildHighwayRibbonGeometry(roadCurve, 84, 1.72);
  const roadMat = new THREE.MeshStandardMaterial({
    map: textures.asphaltTex,
    roughness: 0.78,
    metalness: 0.1,
  });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.8, metalness: 0.15, side: THREE.DoubleSide });
  scene.add(new THREE.Mesh(topGeo, roadMat), new THREE.Mesh(curbGeo, curbMat));

  // Concrete roadbed underside & viaduct piers across the Ghat gorge
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.85, metalness: 0.1 });
  const pierGeo = new THREE.BoxGeometry(0.65, 3.6, 2.4);
  for (const t of [0.36, 0.41, 0.46, 0.51, 0.56]) {
    const pt = roadCurve.getPointAt(t);
    const pier = new THREE.Mesh(pierGeo, pierMat);
    pier.position.set(pt.x, pt.y - 1.85, pt.z);
    scene.add(pier);
  }

  // Instanced Warm Amber Highway Streetlamps along the curve (2 draw calls!)
  const lampCount = 22;
  const lampPoleGeo = new THREE.CylinderGeometry(0.04, 0.06, 1.85, 5);
  const lampHeadGeo = new THREE.SphereGeometry(0.11, 6, 6);
  const lampPoles = new THREE.InstancedMesh(lampPoleGeo, new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.6, roughness: 0.4 }), lampCount);
  const lampHeads = new THREE.InstancedMesh(lampHeadGeo, new THREE.MeshBasicMaterial({ color: 0xfde68a }), lampCount);
  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3();
  for (let i = 0; i < lampCount; i++) {
    const t = 0.04 + (i / (lampCount - 1)) * 0.9;
    const p = roadCurve.getPointAt(t);
    const tan = roadCurve.getTangentAt(t).normalize();
    side.crossVectors(tan, up).normalize();
    const sgn = i % 2 === 0 ? 1 : -1;
    dummy.position.set(p.x + side.x * sgn * 1.9, p.y + 0.9, p.z + side.z * sgn * 1.9);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    lampPoles.setMatrixAt(i, dummy.matrix);
    dummy.position.y = p.y + 1.86;
    dummy.updateMatrix();
    lampHeads.setMatrixAt(i, dummy.matrix);
  }
  lampPoles.instanceMatrix.needsUpdate = true;
  lampHeads.instanceMatrix.needsUpdate = true;
  scene.add(lampPoles, lampHeads);

  // Instanced Organic Rounded Hillside Trees seated accurately on terrainYAt(x, z) (2 draw calls!)
  const treeCount = isArid ? 45 : 135;
  const trunkGeo = new THREE.CylinderGeometry(0.08, 0.14, 0.8, 5);
  const crownGeo = new THREE.IcosahedronGeometry(0.76, 1);
  const trunks = new THREE.InstancedMesh(trunkGeo, new THREE.MeshStandardMaterial({ color: 0x452d1e, roughness: 0.95 }), treeCount);
  const crowns = new THREE.InstancedMesh(crownGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, metalness: 0.02 }), treeCount);
  const foliagePalette = isArid ? [0x4c5d37, 0x3b4d2d, 0x5d6741] : [0x1c4532, 0x26543c, 0x2e6142, 0x1a3b2c];
  const treeColor = new THREE.Color();
  let tSeed = 5119;
  const tRand = () => {
    tSeed = (tSeed * 16807) % 2147483647;
    return (tSeed - 1) / 2147483646;
  };
  let placed = 0;
  for (let tries = 0; tries < treeCount * 4 && placed < treeCount; tries++) {
    const tx = -42 + tRand() * 64;
    const tz = -34 + tRand() * 64;
    const rz = roadZAtX(tx);
    if (Math.abs(tz - rz) < 6.2) continue;
    if (tx < -22 && Math.abs(tz - rz) < 12) continue;
    if (tx > 9 && tx < 22 && Math.abs(tz - rz) < 12) continue;
    const ty = terrainYAt(tx, tz);
    if (ty < 0.7) continue;
    const sc = 0.72 + tRand() * 0.75;
    dummy.position.set(tx, ty + 0.32 * sc, tz);
    dummy.rotation.set(0, tRand() * Math.PI * 2, 0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);
    dummy.position.set(tx, ty + 1.05 * sc, tz);
    dummy.scale.set(sc * (0.95 + tRand() * 0.35), sc * (0.72 + tRand() * 0.35), sc * (0.95 + tRand() * 0.35));
    dummy.updateMatrix();
    crowns.setMatrixAt(placed, dummy.matrix);
    treeColor.setHex(foliagePalette[placed % foliagePalette.length]);
    crowns.setColorAt(placed, treeColor);
    placed++;
  }
  trunks.count = placed;
  crowns.count = placed;
  trunks.instanceMatrix.needsUpdate = true;
  crowns.instanceMatrix.needsUpdate = true;
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  scene.add(trunks, crowns);

  // 4. LANDMARK 1 — Industrial Manufacturing & Stuffing Plant (X = -30)
  const pFac = roadCurve.getPointAt(0.02);
  const facGroup = new THREE.Group();
  facGroup.position.set(pFac.x, pFac.y, pFac.z);
  const apronMat = new THREE.MeshStandardMaterial({ map: textures.concreteTex, roughness: 0.85, metalness: 0.08 });
  const facApron = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.25, 11.0), apronMat);
  facApron.position.set(-1.5, -0.05, -2.5);
  const hallMat = new THREE.MeshStandardMaterial({ map: textures.buildingTex, roughness: 0.55, metalness: 0.25 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.5, metalness: 0.45 });
  const hall1 = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.35, 3.6), hallMat); hall1.position.set(-2.5, 1.25, -4.6);
  const roof1 = new THREE.Mesh(new THREE.BoxGeometry(5.9, 0.22, 3.9), roofMat); roof1.position.set(-2.5, 2.52, -4.6);
  const hall2 = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.95, 3.2), hallMat); hall2.position.set(2.8, 1.05, -4.8);
  const roof2 = new THREE.Mesh(new THREE.BoxGeometry(4.7, 0.2, 3.5), roofMat); roof2.position.set(2.8, 2.12, -4.8);
  const office = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.9, 2.2), hallMat); office.position.set(-4.2, 1.5, -0.4);
  const stack1 = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 3.6, 8), pierMat); stack1.position.set(-5.0, 3.2, -5.8);
  const stack2 = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.2, 3.0, 8), pierMat); stack2.position.set(-4.2, 2.9, -5.8);
  const dockedTruck = buildSemiTruck(textures, { containerColor: 0x0f766e, cabColor: 0xe2e8f0 });
  dockedTruck.position.set(0.4, 0.08, -2.3);
  dockedTruck.rotation.y = Math.PI * 0.5;
  facGroup.add(facApron, hall1, roof1, hall2, roof2, office, stack1, stack2, dockedTruck);
  scene.add(facGroup);

  // 5. LANDMARK 2 — Expressway Interchange Overhead Sign Gantry (t ≈ 0.26)
  const pHwy = roadCurve.getPointAt(0.26);
  const tanHwy = roadCurve.getTangentAt(0.26);
  const gantryGroup = new THREE.Group();
  gantryGroup.position.copy(pHwy);
  gantryGroup.rotation.y = Math.atan2(tanHwy.x, tanHwy.z);
  const gSteel = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.45, metalness: 0.6 });
  const gp1 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.2, 0.24), gSteel); gp1.position.set(-2.2, 1.6, 0);
  const gp2 = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.2, 0.24), gSteel); gp2.position.set(2.2, 1.6, 0);
  const gBeam = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.28, 0.3), gSteel); gBeam.position.set(0, 3.05, 0);
  const signBoard = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.85, 0.14), new THREE.MeshStandardMaterial({ color: 0x047857, roughness: 0.5 }));
  signBoard.position.set(0, 3.15, 0.14);
  gantryGroup.add(gp1, gp2, gBeam, signBoard);
  scene.add(gantryGroup);

  // 6. LANDMARK 3 — Ghat Toll Plaza & Viaduct Canopy (t ≈ 0.50)
  const pToll = roadCurve.getPointAt(0.5);
  const tanToll = roadCurve.getTangentAt(0.5);
  const tollGroup = new THREE.Group();
  tollGroup.position.copy(pToll);
  tollGroup.rotation.y = Math.atan2(tanToll.x, tanToll.z);
  const tollCanopy = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.42, 2.4), new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.25 }));
  tollCanopy.position.set(0, 2.65, 0);
  const tollTrim = new THREE.Mesh(new THREE.BoxGeometry(5.7, 0.14, 2.46), new THREE.MeshStandardMaterial({ color: 0x0066e5, emissive: 0x0066e5, emissiveIntensity: 0.35 }));
  tollTrim.position.set(0, 2.48, 0);
  for (const bx of [-2.25, 0, 2.25]) {
    const booth = new THREE.Mesh(new THREE.BoxGeometry(0.42, 2.5, 1.3), pierMat);
    booth.position.set(bx, 1.38, 0);
    tollGroup.add(booth);
  }
  for (const lx of [-1.15, 1.15]) {
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.08), new THREE.MeshBasicMaterial({ color: lx > 0 ? 0x34d399 : 0xf59e0b }));
    led.position.set(lx, 2.48, 1.24);
    tollGroup.add(led);
  }
  tollGroup.add(tollCanopy, tollTrim);
  scene.add(tollGroup);

  // 7. LANDMARK 4 — Bonded CFS Yard & ICEGATE Customs X-Ray Portal (t ≈ 0.78)
  const pCfs = roadCurve.getPointAt(0.78);
  const tanCfs = roadCurve.getTangentAt(0.78);
  const cfsApron = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.24, 11.5), apronMat);
  cfsApron.position.set(pCfs.x, pCfs.y - 0.06, pCfs.z + 3.2);
  const cfsShed = new THREE.Mesh(new THREE.BoxGeometry(5.4, 2.1, 3.0), hallMat);
  cfsShed.position.set(pCfs.x - 1.4, pCfs.y + 1.05, pCfs.z + 6.4);
  const cfsRoof = new THREE.Mesh(new THREE.BoxGeometry(5.7, 0.2, 3.3), roofMat);
  cfsRoof.position.set(pCfs.x - 1.4, pCfs.y + 2.15, pCfs.z + 6.4);
  const xray = buildCustomsXrayArch();
  xray.group.position.set(pCfs.x, pCfs.y, pCfs.z);
  xray.group.rotation.y = Math.atan2(tanCfs.x, tanCfs.z);
  scene.add(cfsApron, cfsShed, cfsRoof, xray.group);

  addContainerStacksInstanced(scene, textures, [
    { x: pCfs.x + 1.2, y: pCfs.y + 0.06, z: pCfs.z + 3.6, rows: 3, cols: 2, maxTiers: 3 },
    { x: pFac.x + 1.6, y: pFac.y + 0.08, z: pFac.z + 1.6, rows: 2, cols: 2, maxTiers: 2 },
  ]);

  // 8. LANDMARK 5 — Deep-Water Port Berth, STS Gantry Cranes & Moored 400m Vessel (X = 27..34)
  const pPort = roadCurve.getPointAt(0.99);
  const quayDeck = new THREE.Mesh(new THREE.BoxGeometry(9.5, 1.35, 32.0), apronMat);
  quayDeck.position.set(27.0, 0.05, pPort.z);
  scene.add(quayDeck);
  addContainerStacksInstanced(scene, textures, [
    { x: 23.2, y: 0.72, z: pPort.z - 12.5, rows: 5, cols: 2, maxTiers: 3 },
    { x: 23.2, y: 0.72, z: pPort.z + 5.5, rows: 5, cols: 2, maxTiers: 3 },
  ]);

  const cranes = [];
  for (let i = 0; i < 3; i++) {
    const cr = buildStsGantryCrane(textures, {
      paintColor: originCode === "INMUN" ? 0xc8432b : 0x0b63b8,
      boomDir: 1,
      animated: i === 1,
    });
    cr.group.position.set(29.8, 0.72, pPort.z - 8.5 + i * 8.2);
    cr.group.rotation.y = Math.PI * 0.5;
    scene.add(cr.group);
    cranes.push(cr);
  }

  const mooredShip = buildDetailedContainerShip(textures, { length: 24, width: 4.1, hullColor: 0x0c2038 });
  mooredShip.position.set(34.6, 0.0, pPort.z - 0.5);
  scene.add(mooredShip);

  // Port & CFS floodlight towers (with soft radial dusk light pools)
  scene.add(buildFloodlightMasts([
    [pFac.x - 4.8, pFac.y, pFac.z + 1.8],
    [pCfs.x + 3.8, pCfs.y, pCfs.z + 7.2],
    [25.2, 0.72, pPort.z - 13.5],
    [25.2, 0.72, pPort.z + 13.5],
  ], textures));

  // 9. Living Animated Highway Fleet (Hero 40ft ClearPort Truck + 4 Ambient Trucks)
  const heroTruck = buildSemiTruck(textures, { containerColor: 0x0066e5, cabColor: 0xf8fafc, isHero: true });
  scene.add(heroTruck);

  const ambientTrucks = [
    { mesh: buildSemiTruck(textures, { containerColor: 0xd97706, cabColor: 0xe2e8f0 }), t: 0.34, speed: 0.022, laneOffset: 0.65, dir: 1 },
    { mesh: buildSemiTruck(textures, { containerColor: 0x0f766e, cabColor: 0xcbd5e1 }), t: 0.72, speed: 0.019, laneOffset: 0.65, dir: 1 },
    { mesh: buildSemiTruck(textures, { containerColor: 0xc8432b, cabColor: 0xf1f5f9 }), t: 0.85, speed: -0.025, laneOffset: -0.65, dir: -1 },
    { mesh: buildSemiTruck(textures, { containerColor: 0x334155, cabColor: 0xe2e8f0 }), t: 0.48, speed: -0.021, laneOffset: -0.65, dir: -1 },
  ];
  ambientTrucks.forEach((tr) => scene.add(tr.mesh));

  // 10. Map Waypoint IDs -> 3D Landmarks & Tailored Cinematic Camera Framings
  const stopTMap = waypoints.length === 4 ? [0.03, 0.30, 0.76, 0.99] : [0.03, 0.26, 0.50, 0.78, 0.99];
  const landmarks = waypoints.map((wp, idx) => {
    const t = stopTMap[idx] ?? (idx / Math.max(1, waypoints.length - 1));
    const p = roadCurve.getPointAt(t);
    const isPortStop = idx === waypoints.length - 1;
    const focusTarget = isPortStop ? new THREE.Vector3(31.0, 2.5, pPort.z) : new THREE.Vector3(p.x, p.y + 1.4, p.z);
    const pinPos = isPortStop ? new THREE.Vector3(31.0, 9.6, pPort.z) : new THREE.Vector3(p.x, p.y + 4.4, p.z);
    const camOffset = isPortStop
      ? { yaw: 0.72, pitch: 0.42, dist: 21 }
      : idx === 0
      ? { yaw: -0.58, pitch: 0.44, dist: 16.5 }
      : { yaw: 0.38, pitch: 0.42, dist: 15.5 };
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
    mesh.position.set(p.x + tmpSide.x * laneOff, p.y + 0.2, p.z + tmpSide.z * laneOff);
    heroLook.copy(mesh.position).addScaledVector(tan, dir * 2.0);
    mesh.lookAt(heroLook);
  }

  placeTruckOnRoad(heroTruck, heroT, 0.72, 1);
  heroPos.copy(heroTruck.position);

  return {
    worldType: "factory",
    title: `${port.factoryShort || "Factory"} -> ${port.code}`,
    landmarks,
    aerialCamera: {
      target: new THREE.Vector3(2.0, 2.2, 0.5),
      yaw: 0.24,
      pitch: 0.54,
      dist: 52,
    },
    defaultPov: "cinematic",
    update(animMs, dt, paused) {
      ocean.material.uniforms.uTime.value = animMs * 0.001;
      if (!paused) {
        heroT = (heroT + dt * 0.026) % 0.96;
        if (heroT < 0.03) heroT = 0.03;
      }
      placeTruckOnRoad(heroTruck, heroT, 0.72, 1);
      heroPos.copy(heroTruck.position);

      for (const tr of ambientTrucks) {
        if (!paused) tr.t = (tr.t + dt * tr.speed + 1) % 1;
        placeTruckOnRoad(tr.mesh, tr.t, tr.laneOffset * 1.1, tr.dir);
      }

      // Subtle STS crane trolley & hoist animation at port (freezes in-place on Pause)
      for (const cr of cranes) {
        if (!cr.trolleyGroup || !cr.hoistGroup) continue;
        const phase = Math.sin(animMs * 0.00085) * 0.5 + 0.5;
        cr.trolleyGroup.position.z = cr.boomDir * THREE.MathUtils.lerp(-0.4, 5.2, phase);
        const dip = Math.sin(phase * Math.PI);
        cr.hoistGroup.position.y = -0.35 + dip * 0.95;
      }

      // Subtle customs X-ray shimmer
      xray.curtain.material.opacity = 0.16 + Math.sin(animMs * 0.0032) * 0.07;
    },
    getCinematicPose(animMs) {
      // Smooth low-oblique helicopter drone chase shot gliding alongside Hero Truck
      const tan = roadCurve.getTangentAt(heroT).normalize();
      const target = heroPos.clone().add(new THREE.Vector3(tan.x * 3.8, 1.35, tan.z * 3.8));
      const sway = Math.sin(animMs * 0.00028) * 0.18;
      return {
        target,
        yaw: -0.52 + sway,
        pitch: 0.36,
        dist: 15.5,
      };
    },
    jumpHeroToStop(stopId) {
      const lm = landmarks.find((l) => l.id === stopId);
      if (lm) heroT = Math.min(0.93, Math.max(0.03, lm.t));
    },
  };
}

// ---------------------------------------------------------------------------
// WORLD 2: Deep-Water Port Terminal Digital Twin (`INNSA`, `NLRTM`, etc.)
// ---------------------------------------------------------------------------

function buildPortTerminalWorld(scene, textures, sunDir, portCode) {
  const intel = PORT_LOCAL_INTEL[portCode] || PORT_LOCAL_INTEL.INNSA;
  const zones = intel.zones || [];

  // 1. Shimmering Animated Harbor Ocean Basin (Z < 0 & open sea)
  const ocean = buildAnimatedOceanPlane(200, 180, sunDir, 0.2, "z");
  ocean.mesh.position.set(0, 0.0, -48);
  scene.add(ocean.mesh);

  // 2. Concrete Seawall Quay Apron + Breakwater Arm with Beacon Lighthouse
  const apronMat = new THREE.MeshStandardMaterial({ map: textures.concreteTex, roughness: 0.84, metalness: 0.08 });
  const quayDeck = new THREE.Mesh(new THREE.BoxGeometry(86, 1.5, 42), apronMat);
  quayDeck.position.set(0, 0.1, 21);
  const quayEdge = new THREE.Mesh(
    new THREE.BoxGeometry(86, 0.22, 0.65),
    new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.6 })
  );
  quayEdge.position.set(0, 0.86, 0.32);

  // Breakwater pier out in the harbor + flashing lighthouse tower
  const pierMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.88, metalness: 0.12 });
  const breakwater = new THREE.Mesh(new THREE.BoxGeometry(24, 1.4, 3.2), pierMat);
  breakwater.position.set(-28, 0.1, -18);
  breakwater.rotation.y = 0.26;
  const lhTower = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.58, 4.6, 8), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45 }));
  lhTower.position.set(-17, 2.5, -15);
  const lhBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 10), new THREE.MeshBasicMaterial({ color: 0x34d399 }));
  lhBeacon.position.set(-17, 5.0, -15);
  scene.add(quayDeck, quayEdge, breakwater, lhTower, lhBeacon);

  // 3. ZONE 1 (berth): Hero Moored 400m Vessel + 4 Articulated STS Gantry Cranes + Incoming Ship
  const mooredShip = buildDetailedContainerShip(textures, { length: 30, width: 4.6, hullColor: 0x0c213a });
  mooredShip.position.set(-2, 0.0, -3.4);
  mooredShip.rotation.y = Math.PI * 0.5;
  scene.add(mooredShip);

  const craneColor = ["NLRTM", "DEHAM"].includes(portCode) ? 0x0b63b8 : ["INMUN", "USNYC"].includes(portCode) ? 0xc8432b : 0x0284c7;
  const cranes = [];
  for (let i = 0; i < 4; i++) {
    const cr = buildStsGantryCrane(textures, {
      paintColor: craneColor,
      boomDir: -1,
      animated: i === 1 || i === 2,
    });
    cr.group.position.set(-12 + i * 7.2, 0.85, 2.3);
    scene.add(cr.group);
    cranes.push({ ...cr, phaseShift: i * 1.4 });
  }

  // Incoming Vessel gliding smoothly in the deep-water approach channel
  const approachShip = buildDetailedContainerShip(textures, { length: 18, width: 3.1, hullColor: 0x16314f, withWake: true });
  approachShip.position.set(-36, 0.0, -14.5);
  approachShip.rotation.y = Math.PI * 0.5;
  scene.add(approachShip);

  // Pilot Tugboat beside moored vessel
  const tug = new THREE.Group();
  const tugHull = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.55, 2.4), new THREE.MeshStandardMaterial({ color: 0xb91c1c, roughness: 0.55 }));
  tugHull.position.y = 0.25;
  const tugCab = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.75, 0.9), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));
  tugCab.position.set(0, 0.8, 0.15);
  tug.add(tugHull, tugCab);
  tug.position.set(16.5, 0.0, -6.5);
  tug.rotation.y = -0.8;
  scene.add(tug);

  // 4. ZONE 2 (yard): Dense Instanced Container Yard (160+ containers!) + 3 RTG Yard Cranes
  addContainerStacksInstanced(scene, textures, [
    { x: -18, y: 0.85, z: 9.0, rows: 5, cols: 5, maxTiers: 4 },
    { x: -4, y: 0.85, z: 9.0, rows: 5, cols: 5, maxTiers: 4 },
    { x: -18, y: 0.85, z: 18.0, rows: 4, cols: 5, maxTiers: 3 },
    { x: -4, y: 0.85, z: 18.0, rows: 4, cols: 5, maxTiers: 3 },
  ]);

  const rtgMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45, metalness: 0.4 });
  for (const [rx, rz] of [[-14, 11.4], [0, 11.4], [-10, 19.6]]) {
    const rtg = new THREE.Group();
    const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.6, 0.25), rtgMat); p1.position.set(0, 1.8, -2.5);
    const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.25, 3.6, 0.25), rtgMat); p2.position.set(0, 1.8, 2.5);
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.35, 5.4), rtgMat); top.position.set(0, 3.6, 0);
    rtg.add(p1, p2, top);
    rtg.position.set(rx, 0.85, rz);
    scene.add(rtg);
  }

  // 5. ZONE 3 (customs): Customs Inspection Shed, Weighbridge & Cyan X-Ray Portal
  const bldgMat = new THREE.MeshStandardMaterial({ map: textures.buildingTex, roughness: 0.55, metalness: 0.22 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.5, metalness: 0.4 });
  const custBldg = new THREE.Mesh(new THREE.BoxGeometry(7.5, 2.8, 4.4), bldgMat);
  custBldg.position.set(16, 2.25, 13.5);
  const custRoof = new THREE.Mesh(new THREE.BoxGeometry(7.9, 0.22, 4.8), roofMat);
  custRoof.position.set(16, 3.72, 13.5);
  const xray = buildCustomsXrayArch();
  xray.group.position.set(16, 0.85, 21.5);
  xray.group.rotation.y = Math.PI * 0.5;
  scene.add(custBldg, custRoof, xray.group);

  // 6. ZONE 4 (road): Intermodal Freight Rail Spur + Flatcar Train + 4-Lane Port Highway
  const hwyGeo = new THREE.PlaneGeometry(4.4, 86);
  const hwyUv = hwyGeo.attributes.uv;
  for (let i = 0; i < hwyUv.count; i++) {
    hwyUv.setY(i, hwyUv.getY(i) * 14);
  }
  const hwyMesh = new THREE.Mesh(
    hwyGeo,
    new THREE.MeshStandardMaterial({ map: textures.asphaltTex, roughness: 0.82 })
  );
  hwyMesh.rotation.order = "YXZ";
  hwyMesh.rotation.x = -Math.PI / 2;
  hwyMesh.rotation.y = Math.PI / 2;
  hwyMesh.position.set(0, 0.88, 28.5);
  scene.add(hwyMesh);

  // Intermodal Rail Flatcars with Containers
  const railBar = new THREE.Mesh(new THREE.BoxGeometry(44, 0.1, 1.4), pierMat);
  railBar.position.set(12, 0.9, 34.2);
  scene.add(railBar);
  const loco = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.35, 1.15), new THREE.MeshStandardMaterial({ color: 0x0f766e, roughness: 0.45, metalness: 0.35 }));
  loco.position.set(29, 1.6, 34.2);
  scene.add(loco);
  for (let c = 0; c < 6; c++) {
    const car = new THREE.Mesh(
      new THREE.BoxGeometry(3.1, 0.9, 1.05),
      new THREE.MeshStandardMaterial({ map: textures.corrugatedTex, color: CONTAINER_PALETTE[c % CONTAINER_PALETTE.length], roughness: 0.5 })
    );
    car.position.set(24.5 - c * 3.55, 1.5, 34.2);
    scene.add(car);
  }

  // Warm Coastal Floodlight Masts across the terminal (soft radial light pools)
  scene.add(buildFloodlightMasts([
    [-22, 0.85, 6.2],
    [12, 0.85, 6.2],
    [-22, 0.85, 24.5],
    [22, 0.85, 24.5],
  ], textures));

  // Animated Terminal Drayage Trucks circulating along Quay Apron & Highway Gate
  const drayLoop = new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(-24, 0.9, 6.0),
      new THREE.Vector3(14, 0.9, 6.0),
      new THREE.Vector3(24, 0.9, 14.0),
      new THREE.Vector3(24, 0.9, 28.5),
      new THREE.Vector3(-24, 0.9, 28.5),
      new THREE.Vector3(-24, 0.9, 16.0),
    ],
    true
  );
  const drayTrucks = [
    { mesh: buildSemiTruck(textures, { containerColor: 0x0066e5, cabColor: 0xf8fafc, isHero: true }), t: 0.05, speed: 0.032 },
    { mesh: buildSemiTruck(textures, { containerColor: 0xd97706, cabColor: 0xe2e8f0 }), t: 0.36, speed: 0.028 },
    { mesh: buildSemiTruck(textures, { containerColor: 0x0f766e, cabColor: 0xe2e8f0 }), t: 0.68, speed: 0.030 },
  ];
  drayTrucks.forEach((tr) => scene.add(tr.mesh));
  const drayLook = new THREE.Vector3();

  // Map 4 Terminal Zones -> Exact 3D Landmarks & Hero Camera Angles
  const zoneSpecs = {
    berth: { target: new THREE.Vector3(-2, 3.2, -1.5), pin: new THREE.Vector3(-2, 10.6, 1.5), cam: { yaw: -0.62, pitch: 0.34, dist: 24 } },
    yard: { target: new THREE.Vector3(-9, 2.2, 13.5), pin: new THREE.Vector3(-9, 6.2, 13.5), cam: { yaw: 0.45, pitch: 0.48, dist: 23 } },
    customs: { target: new THREE.Vector3(16, 2.4, 17.5), pin: new THREE.Vector3(16, 6.0, 17.5), cam: { yaw: -0.52, pitch: 0.42, dist: 19 } },
    road: { target: new THREE.Vector3(12, 1.8, 30.5), pin: new THREE.Vector3(12, 5.2, 30.5), cam: { yaw: 0.38, pitch: 0.38, dist: 22 } },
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
      pitch: 0.56,
      dist: 48,
    },
    defaultPov: "cinematic",
    update(animMs, dt, paused) {
      ocean.material.uniforms.uTime.value = animMs * 0.001;
      if (!paused) {
        approachX += dt * 1.45;
        if (approachX > 42) approachX = -46;
      }
      approachShip.position.x = approachX;
      approachShip.position.y = Math.sin(animMs * 0.0015) * 0.06;
      mooredShip.position.y = Math.sin(animMs * 0.0011 + 0.8) * 0.04;
      tug.position.y = Math.sin(animMs * 0.0022) * 0.05;

      // Lighthouse gentle pulse
      const pulse = 0.65 + 0.35 * Math.sin(animMs * 0.004);
      lhBeacon.scale.setScalar(pulse);

      // Articulated STS Gantry Cranes smoothly hoisting & transferring containers (freezes in-place on Pause)
      for (const cr of cranes) {
        if (!cr.trolleyGroup || !cr.hoistGroup) continue;
        const phase = Math.sin(animMs * 0.00075 + cr.phaseShift) * 0.5 + 0.5;
        cr.trolleyGroup.position.z = cr.boomDir * THREE.MathUtils.lerp(-0.3, 5.1, phase);
        const lift = Math.sin(phase * Math.PI);
        cr.hoistGroup.position.y = -0.35 + lift * 0.92;
      }

      // Terminal Drayage Trucks
      for (const tr of drayTrucks) {
        if (!paused) tr.t = (tr.t + dt * tr.speed) % 1;
        const p = drayLoop.getPointAt(tr.t);
        const tan = drayLoop.getTangentAt(tr.t).normalize();
        tr.mesh.position.copy(p);
        drayLook.copy(p).addScaledVector(tan, 2.0);
        tr.mesh.lookAt(drayLook);
      }

      xray.curtain.material.opacity = 0.16 + Math.sin(animMs * 0.003) * 0.07;
    },
    getCinematicPose(animMs) {
      // Slow sweeping low-angle architectural drone arc across moored vessel & gantry cranes
      const angle = -0.78 + Math.sin(animMs * 0.00018) * 0.52;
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
// WORLD 3: Maritime Chokepoint & Strait Flyover (`SUEZ` & `CAPE`)
// ---------------------------------------------------------------------------

function buildChokepointWorld(scene, textures, sunDir, placeCode) {
  const isSuez = placeCode === "SUEZ";
  const intel = PORT_LOCAL_INTEL[placeCode] || PORT_LOCAL_INTEL.SUEZ;
  const zones = intel.zones || [];

  // 1. Vast Shimmering GLSL Ocean / Canal Waterway
  const ocean = buildAnimatedOceanPlane(220, 220, sunDir, isSuez ? 11.5 : -12.0, "x");
  ocean.mesh.position.set(0, 0.0, 0);
  scene.add(ocean.mesh);

  const convoyShips = [];
  let lighthouseBeam = null;
  let advisoryRing = null;

  if (isSuez) {
    // Terraced Sinai & Egyptian Golden Sandstone Desert Embankments flanking the Canal
    const buildBank = (sideSign) => {
      const bankGeo = new THREE.PlaneGeometry(52, 160, 28, 44);
      bankGeo.rotateX(-Math.PI / 2);
      const pos = bankGeo.attributes.position;
      const cols = new Float32Array(pos.count * 3);
      const cShore = new THREE.Color(0x9a7b56);
      const cDune = new THREE.Color(0x7c5d3f);
      const cEscarp = new THREE.Color(0x5b4431);
      const cm = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const lx = pos.getX(i);
        const lz = pos.getZ(i);
        const distFromWater = sideSign > 0 ? lx + 26 : 26 - lx;
        let y = -1.2;
        if (distFromWater > 2.0) {
          const rise = Math.min(8.5, (distFromWater - 2.0) * 0.24);
          const dunes = Math.sin(lx * 0.14 + lz * 0.08) * 1.4 + Math.cos(lz * 0.12 - lx * 0.09) * 0.9;
          y = 0.55 + rise + dunes * Math.min(1, distFromWater / 14);
        }
        pos.setY(i, y);
        cm.copy(y < 1.8 ? cShore : y < 5.5 ? cDune : cEscarp);
        cols[i * 3] = cm.r; cols[i * 3 + 1] = cm.g; cols[i * 3 + 2] = cm.b;
      }
      bankGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
      bankGeo.computeVertexNormals();
      const mesh = new THREE.Mesh(bankGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.03 }));
      mesh.position.set(sideSign * 37.5, 0, 0);
      scene.add(mesh);
    };
    buildBank(-1);
    buildBank(1);

    // Iconic High-Span Suez Canal Cable-Stayed Suspension Bridge (Z = -18)
    const pylonMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.25 });
    const deckMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7, metalness: 0.3 });
    const bridgeDeck = new THREE.Mesh(new THREE.BoxGeometry(36, 0.55, 2.2), deckMat);
    bridgeDeck.position.set(0, 9.2, -18);
    const py1 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 18.5, 1.2), pylonMat); py1.position.set(-14.5, 9.2, -18);
    const py2 = new THREE.Mesh(new THREE.BoxGeometry(0.95, 18.5, 1.2), pylonMat); py2.position.set(14.5, 9.2, -18);
    const cablePts = [];
    for (const px of [-14.5, 14.5]) {
      for (const tx of [-10, -6, -2, 2, 6, 10]) {
        if (Math.sign(tx) !== Math.sign(px) && Math.abs(tx) > 5) continue;
        cablePts.push(new THREE.Vector3(px, 17.8, -18), new THREE.Vector3(tx, 9.5, -18));
      }
    }
    const cables = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(cablePts),
      new THREE.LineBasicMaterial({ color: 0xcbd5e1, transparent: true, opacity: 0.75 })
    );
    scene.add(bridgeDeck, py1, py2, cables);

    // Red/Green Channel Navigation Buoys
    for (let bz = -40; bz <= 40; bz += 16) {
      const bPort = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.7, 6), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
      bPort.position.set(-8.6, 0.25, bz);
      const bStbd = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 0.7, 6), new THREE.MeshBasicMaterial({ color: 0x10b981 }));
      bStbd.position.set(8.6, 0.25, bz);
      scene.add(bPort, bStbd);
    }

    // Subtle Translucent Amber Advisory Radar Ring in the Transit Channel
    advisoryRing = new THREE.Mesh(
      new THREE.RingGeometry(6.8, 7.35, 48),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false })
    );
    advisoryRing.rotation.x = -Math.PI / 2;
    advisoryRing.position.set(0, 0.22, 10);
    scene.add(advisoryRing);

    // Live 4-Vessel Convoy moving cleanly through the Canal
    const configs = [
      { x: -3.6, z: 26, speed: -2.2, len: 18, dir: Math.PI },
      { x: -3.6, z: -2, speed: -2.2, len: 16, dir: Math.PI },
      { x: 3.8, z: -28, speed: 2.0, len: 19, dir: 0 },
      { x: 3.8, z: 4, speed: 2.0, len: 15, dir: 0 },
    ];
    for (const cf of configs) {
      const s = buildDetailedContainerShip(textures, { length: cf.len, width: 3.0, withWake: true });
      s.position.set(cf.x, 0, cf.z);
      s.rotation.y = cf.dir;
      scene.add(s);
      convoyShips.push({ mesh: s, speed: cf.speed });
    }
  } else {
    // CAPE OF GOOD HOPE — Dramatic Basalt Headland Peninsula & Sweeping Cliffside Lighthouse
    const cliffGeo = new THREE.PlaneGeometry(66, 95, 36, 36);
    cliffGeo.rotateX(-Math.PI / 2);
    const pos = cliffGeo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    const cRock = new THREE.Color(0x363d46);
    const cMoss = new THREE.Color(0x284031);
    const cPeak = new THREE.Color(0x525b66);
    const cm = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i);
      const lz = pos.getZ(i);
      const radial = Math.hypot(lx * 0.9, lz * 0.72);
      let y = -2.2;
      if (radial < 28) {
        const dome = Math.pow(Math.max(0, 1 - radial / 28), 0.75) * 16.5;
        const tableFlat = Math.min(13.5, dome);
        const crags = Math.sin(lx * 0.25) * Math.cos(lz * 0.22) * 1.6;
        y = tableFlat + crags;
      }
      pos.setY(i, y);
      cm.copy(y > 10 ? cPeak : y > 4 ? cMoss : cRock);
      cols[i * 3] = cm.r; cols[i * 3 + 1] = cm.g; cols[i * 3 + 2] = cm.b;
    }
    cliffGeo.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    cliffGeo.computeVertexNormals();
    const capeHeadland = new THREE.Mesh(cliffGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0.05 }));
    capeHeadland.position.set(-28, 0, -4);
    scene.add(capeHeadland);

    // Iconic Cape Point White Lighthouse + Rotating Golden Beam Cone
    const lhBase = new THREE.Group();
    lhBase.position.set(-10.5, 9.8, 3.5);
    const lhCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 3.8, 10), new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }));
    lhCyl.position.y = 1.9;
    const lhTop = new THREE.Mesh(new THREE.SphereGeometry(0.5, 10, 10), new THREE.MeshBasicMaterial({ color: 0xfef08a }));
    lhTop.position.y = 4.0;
    const beamGeo = new THREE.ConeGeometry(4.2, 26, 16, 1, true);
    beamGeo.rotateX(-Math.PI / 2);
    beamGeo.translate(0, 0, 13);
    lighthouseBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfde68a,
        transparent: true,
        opacity: 0.11,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    lighthouseBeam.position.y = 4.0;
    lhBase.add(lhCyl, lhTop, lighthouseBeam);
    scene.add(lhBase);

    // Deep-Sea Container Ships Rounding the Cape on the Reroute Corridor
    const capeShips = [
      { x: 10, z: 24, speed: -2.4, len: 21, dir: Math.PI + 0.12 },
      { x: 18, z: -12, speed: -2.1, len: 18, dir: Math.PI + 0.08 },
      { x: 26, z: -32, speed: 2.2, len: 17, dir: 0.1 },
    ];
    for (const cf of capeShips) {
      const s = buildDetailedContainerShip(textures, { length: cf.len, width: 3.3, hullColor: 0x0f2540, withWake: true });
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
      pitch: 0.44,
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
        s.mesh.position.y = Math.sin(animMs * 0.0016 + s.mesh.position.x) * 0.07;
      }
      if (lighthouseBeam && !paused) {
        lighthouseBeam.rotation.y += dt * 0.55;
      }
      if (advisoryRing) {
        const w = 1 + Math.sin(animMs * 0.0022) * 0.06;
        advisoryRing.scale.set(w, w, 1);
      }
    },
    getCinematicPose(animMs) {
      const sweep = (isSuez ? 0.52 : 0.72) + Math.sin(animMs * 0.0002) * 0.38;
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
// Unified Local 3D Diorama Controller (Renders inside Globe's single WebGLRenderer!)
// ---------------------------------------------------------------------------

export function createLocalDioramaController({
  placeCode,
  labelLayer,
  reducedMotion = false,
  onSelectLandmark = null,
  onRequestExitToEarth = null,
}) {
  const textures = getCachedDioramaTextures();
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x162b46, 0.0082);

  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.3, 320);

  // Golden-Hour Maritime Lighting Rig
  const sunDir = new THREE.Vector3(0.76, 0.24, -0.60).normalize();
  scene.add(buildGoldenHourSkyDome(sunDir));
  scene.add(new THREE.HemisphereLight(0x98d0ff, 0x263244, 0.92));

  const sunLight = new THREE.DirectionalLight(0xffddb3, 2.3);
  sunLight.position.copy(sunDir).multiplyScalar(85);
  scene.add(sunLight);

  const rimLight = new THREE.DirectionalLight(0x52a8f7, 0.65);
  rimLight.position.set(-55, 28, 48);
  scene.add(rimLight);

  // Construct World based on Place Code (`FACTORY:*`, `SUEZ`/`CAPE`, or Port Code)
  const isFactory = String(placeCode || "").startsWith("FACTORY:");
  const baseCode = isFactory ? String(placeCode).split(":")[1] || "INNSA" : String(placeCode || "INNSA");
  const isChokepoint = !isFactory && (baseCode === "SUEZ" || baseCode === "CAPE");

  const world = isFactory
    ? buildFactoryCorridorWorld(scene, textures, sunDir, baseCode)
    : isChokepoint
    ? buildChokepointWorld(scene, textures, sunDir, baseCode)
    : buildPortTerminalWorld(scene, textures, sunDir, baseCode);

  // Create sleek 3D-projected floating landmark pills on the shared labelLayer
  const localLabelWrap = document.createElement("div");
  localLabelWrap.className = "three-label-layer local-pin-layer";
  labelLayer.appendChild(localLabelWrap);

  const landmarkPins = world.landmarks.map((lm) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `three-local-pin ${lm.kind === "port" || lm.kind === "berth" ? "is-port" : lm.kind === "customs" ? "is-warn" : ""}`;
    btn.textContent = lm.label;
    btn.title = `${lm.label} (${lm.sub}) — Click to focus drone camera`;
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

  let povMode = world.defaultPov || "cinematic"; // "cinematic" | "landmark" | "aerial"
  let activeLandmarkId = world.landmarks[0]?.id || null;
  let userDragged = false;
  let disposed = false;
  let animTimeMs = 0;

  const initPose = world.getCinematicPose(animTimeMs);
  const cam = {
    yaw: initPose.yaw,
    pitch: initPose.pitch,
    dist: initPose.dist,
    targetYaw: initPose.yaw,
    targetPitch: initPose.pitch,
    targetDist: initPose.dist,
    look: initPose.target.clone(),
    targetLook: initPose.target.clone(),
  };

  function syncActivePinClasses() {
    for (const { lm, btn } of landmarkPins) {
      btn.classList.toggle("is-active", lm.id === activeLandmarkId);
    }
  }
  syncActivePinClasses();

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
    } else if (mode === "landmark") {
      focusLandmark(activeLandmarkId || world.landmarks[0]?.id);
    } else {
      povMode = "cinematic";
      userDragged = false;
    }
  }

  function orbitBy(dx, dy) {
    userDragged = true;
    if (povMode === "cinematic") povMode = "landmark";
    cam.targetYaw -= dx * 0.0068;
    cam.targetPitch = THREE.MathUtils.clamp(cam.targetPitch + dy * 0.0054, 0.14, 1.24);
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
    cam.targetDist = THREE.MathUtils.clamp(next, 9.5, maxDist + 2);
  }

  const projVec = new THREE.Vector3();

  function render(renderer, _now, dt, viewW, viewH, paused) {
    if (disposed) return;
    if (!paused) animTimeMs += dt * 1000;
    world.update(animTimeMs, dt, paused);

    if (povMode === "cinematic" && !userDragged) {
      const pose = world.getCinematicPose(animTimeMs);
      cam.targetLook.copy(pose.target);
      cam.targetYaw = pose.yaw;
      cam.targetPitch = pose.pitch;
      cam.targetDist = pose.dist;
    }

    const ease = reducedMotion ? 1 : Math.min(1, dt * 5.2);
    cam.yaw += (cam.targetYaw - cam.yaw) * ease;
    cam.pitch += (cam.targetPitch - cam.pitch) * ease;
    cam.dist += (cam.targetDist - cam.dist) * ease;
    cam.look.lerp(cam.targetLook, ease);

    const cosP = Math.cos(cam.pitch);
    const camX = cam.look.x + Math.sin(cam.yaw) * cosP * cam.dist;
    const camY = Math.max(1.8, cam.look.y + Math.sin(cam.pitch) * cam.dist);
    const camZ = cam.look.z + Math.cos(cam.yaw) * cosP * cam.dist;

    camera.aspect = Math.max(0.4, viewW / Math.max(1, viewH));
    camera.updateProjectionMatrix();
    camera.position.set(camX, camY, camZ);
    camera.lookAt(cam.look);

    renderer.render(scene, camera);

    // Project 3D Floating Landmark Pills cleanly inside HUD-free safe cinema zone (zero edge or card clipping!)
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
    render,
    dispose,
  };
}
