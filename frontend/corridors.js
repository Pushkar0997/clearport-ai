/**
 * ClearPort — Lightweight Maritime Port & Sea Corridor Registry (Pure JS, Zero WebGL Dependency)
 *
 * Kept separate from `three-scenes.js` so non-3D routes (`/`, `/workbench`, `/savings`,
 * `/workspace`, `/developers`) never download or parse Three.js on initial page load.
 */

export const MARITIME_PORTS = {
  INNSA: { code: "INNSA", name: "Nhava Sheva (JNPT)", city: "Mumbai, India", label: "Nhava Sheva (INNSA), India", lat: 18.95, lon: 72.95, factoryName: "Chakan MIDC, Pune", factoryLat: 18.76, factoryLon: 73.86, role: "origin" },
  INMUN: { code: "INMUN", name: "Mundra Port", city: "Gujarat, India", label: "Mundra (INMUN), India", lat: 22.74, lon: 69.71, factoryName: "Sanand / Rajkot Hub", factoryLat: 22.98, factoryLon: 72.37, role: "origin" },
  INMAA: { code: "INMAA", name: "Chennai Port", city: "Tamil Nadu, India", label: "Chennai (INMAA), India", lat: 13.09, lon: 80.29, factoryName: "Oragadam Auto Corridor", factoryLat: 12.83, factoryLon: 79.96, role: "origin" },
  NLRTM: { code: "NLRTM", name: "Port of Rotterdam", city: "Netherlands", label: "Rotterdam (NLRTM), Netherlands", lat: 51.92, lon: 4.48, role: "dest" },
  DEHAM: { code: "DEHAM", name: "Port of Hamburg", city: "Germany", label: "Hamburg (DEHAM), Germany", lat: 53.55, lon: 9.99, role: "dest" },
  USNYC: { code: "USNYC", name: "Port of NY / NJ", city: "United States", label: "New York (USNYC), USA", lat: 40.67, lon: -74.04, role: "dest" },
  AEDXB: { code: "AEDXB", name: "Jebel Ali Port", city: "Dubai, UAE", label: "Jebel Ali (AEDXB), UAE", lat: 25.01, lon: 55.06, role: "dest" },
  SGSIN: { code: "SGSIN", name: "Port of Singapore", city: "Singapore", label: "Singapore (SGSIN), Singapore", lat: 1.26, lon: 103.82, role: "dest" },
  SUEZ: { code: "SUEZ", name: "Red Sea / Suez Canal", city: "Chokepoint", label: "Suez Canal Chokepoint", lat: 13.8, lon: 42.9, role: "chokepoint" },
  CAPE: { code: "CAPE", name: "Cape of Good Hope", city: "Reroute Waypoint", label: "Cape of Good Hope", lat: -34.8, lon: 18.4, role: "waypoint" },
};

export const TRADE_CORRIDORS = {
  "INNSA-NLRTM": {
    id: "INNSA-NLRTM",
    label: "JNPT Mumbai → Rotterdam",
    origin: "INNSA",
    dest: "NLRTM",
    focusLat: 22,
    focusLon: 38,
    rerouteFocusLat: -4,
    rerouteFocusLon: 22,
    primaryLabel: "Suez / Red Sea Lane",
    primaryDays: 21,
    primaryNm: "6,350 nm",
    rerouteLabel: "Cape of Good Hope",
    rerouteDays: 33,
    rerouteNm: "10,850 nm",
    rerouteDeltaDays: 12,
    primaryWaypoints: [
      [18.95, 72.95], [15.5, 62.0], [12.6, 44.3], [19.8, 39.0],
      [29.9, 32.55], [34.2, 23.0], [36.8, 10.5], [36.0, -5.6],
      [43.2, -9.8], [49.4, -3.5], [51.92, 4.48],
    ],
    rerouteWaypoints: [
      [18.95, 72.95], [7.0, 62.5], [-8.0, 50.0], [-24.5, 38.5],
      [-35.4, 19.2], [-22.0, 7.0], [-2.0, -9.0], [16.0, -18.5],
      [34.5, -11.5], [46.5, -6.8], [51.92, 4.48],
    ],
  },
  "INMUN-DEHAM": {
    id: "INMUN-DEHAM",
    label: "Mundra → Hamburg",
    origin: "INMUN",
    dest: "DEHAM",
    focusLat: 24,
    focusLon: 40,
    rerouteFocusLat: -4,
    rerouteFocusLon: 24,
    primaryLabel: "Suez / North Sea Lane",
    primaryDays: 22,
    primaryNm: "6,620 nm",
    rerouteLabel: "Cape of Good Hope",
    rerouteDays: 34,
    rerouteNm: "11,120 nm",
    rerouteDeltaDays: 12,
    primaryWaypoints: [
      [22.74, 69.71], [19.2, 62.5], [14.5, 53.0], [12.6, 44.3],
      [21.0, 38.5], [29.9, 32.55], [34.5, 22.0], [36.0, -5.6],
      [44.5, -9.5], [51.8, 2.5], [53.55, 9.99],
    ],
    rerouteWaypoints: [
      [22.74, 69.71], [11.0, 62.0], [-8.5, 49.5], [-25.0, 37.5],
      [-35.5, 19.0], [-18.0, 5.0], [4.0, -12.5], [22.0, -18.0],
      [38.0, -11.0], [51.2, 2.0], [53.55, 9.99],
    ],
  },
  "INMAA-DEHAM": {
    id: "INMAA-DEHAM",
    label: "Chennai → Hamburg",
    origin: "INMAA",
    dest: "DEHAM",
    focusLat: 23,
    focusLon: 44,
    rerouteFocusLat: -4,
    rerouteFocusLon: 26,
    primaryLabel: "Suez / North Sea Lane",
    primaryDays: 24,
    primaryNm: "7,280 nm",
    rerouteLabel: "Cape of Good Hope",
    rerouteDays: 36,
    rerouteNm: "11,640 nm",
    rerouteDeltaDays: 12,
    primaryWaypoints: [
      [13.09, 80.29], [5.8, 80.5], [10.0, 65.0], [12.6, 44.3],
      [21.0, 38.5], [29.9, 32.55], [34.5, 22.0], [36.0, -5.6],
      [44.5, -9.5], [51.8, 2.5], [53.55, 9.99],
    ],
    rerouteWaypoints: [
      [13.09, 80.29], [3.5, 76.0], [-14.0, 54.0], [-28.0, 35.0],
      [-35.5, 19.0], [-18.0, 5.0], [4.0, -12.5], [22.0, -18.0],
      [38.0, -11.0], [51.2, 2.0], [53.55, 9.99],
    ],
  },
  "INMUN-USNYC": {
    id: "INMUN-USNYC",
    label: "Mundra → New York",
    origin: "INMUN",
    dest: "USNYC",
    focusLat: 24,
    focusLon: 4,
    rerouteFocusLat: -8,
    rerouteFocusLon: -14,
    primaryLabel: "Suez / Trans-Atlantic",
    primaryDays: 26,
    primaryNm: "8,120 nm",
    rerouteLabel: "Cape / South Atlantic",
    rerouteDays: 37,
    rerouteNm: "11,920 nm",
    rerouteDeltaDays: 11,
    primaryWaypoints: [
      [22.74, 69.71], [16.5, 59.0], [12.6, 44.3], [21.5, 38.2],
      [29.9, 32.55], [35.0, 18.0], [36.0, -5.6], [36.2, -28.0],
      [38.0, -54.0], [40.67, -74.04],
    ],
    rerouteWaypoints: [
      [22.74, 69.71], [8.0, 61.0], [-12.0, 48.0], [-35.5, 19.0],
      [-23.0, -6.0], [-4.0, -28.0], [18.0, -49.0], [33.0, -65.0],
      [40.67, -74.04],
    ],
  },
  "INNSA-AEDXB": {
    id: "INNSA-AEDXB",
    label: "JNPT Mumbai → Jebel Ali",
    origin: "INNSA",
    dest: "AEDXB",
    focusLat: 22,
    focusLon: 64,
    rerouteFocusLat: 22,
    rerouteFocusLon: 64,
    primaryLabel: "Arabian Sea Direct",
    primaryDays: 4,
    primaryNm: "1,060 nm",
    rerouteLabel: "Muscat Feeder Bypass",
    rerouteDays: 7,
    rerouteNm: "1,380 nm",
    rerouteDeltaDays: 3,
    primaryWaypoints: [
      [18.95, 72.95], [21.2, 66.5], [24.2, 59.8], [26.2, 56.4], [25.01, 55.06],
    ],
    rerouteWaypoints: [
      [18.95, 72.95], [19.4, 65.0], [22.8, 59.2], [25.8, 56.6], [25.01, 55.06],
    ],
  },
  "INNSA-SGSIN": {
    id: "INNSA-SGSIN",
    label: "JNPT Mumbai → Singapore",
    origin: "INNSA",
    dest: "SGSIN",
    focusLat: 10,
    focusLon: 88,
    rerouteFocusLat: 4,
    rerouteFocusLon: 92,
    primaryLabel: "Malacca Strait Express",
    primaryDays: 9,
    primaryNm: "2,440 nm",
    rerouteLabel: "Sunda Strait Bypass",
    rerouteDays: 13,
    rerouteNm: "3,120 nm",
    rerouteDeltaDays: 4,
    primaryWaypoints: [
      [18.95, 72.95], [11.5, 74.0], [5.8, 79.8], [5.6, 93.0],
      [3.8, 99.6], [1.26, 103.82],
    ],
    rerouteWaypoints: [
      [18.95, 72.95], [10.0, 73.5], [1.0, 82.0], [-4.5, 97.5],
      [-6.1, 105.6], [-1.5, 105.2], [1.26, 103.82],
    ],
  },
  "INMAA-SGSIN": {
    id: "INMAA-SGSIN",
    label: "Chennai → Singapore",
    origin: "INMAA",
    dest: "SGSIN",
    focusLat: 8,
    focusLon: 92,
    rerouteFocusLat: 2,
    rerouteFocusLon: 96,
    primaryLabel: "Bay of Bengal / Malacca Express",
    primaryDays: 6,
    primaryNm: "1,580 nm",
    rerouteLabel: "Andaman / Sunda Bypass",
    rerouteDays: 10,
    rerouteNm: "2,240 nm",
    rerouteDeltaDays: 4,
    primaryWaypoints: [
      [13.09, 80.29], [10.2, 86.5], [6.4, 94.2], [4.0, 99.5], [1.26, 103.82],
    ],
    rerouteWaypoints: [
      [13.09, 80.29], [7.0, 85.0], [-1.5, 93.5], [-6.1, 105.6], [-1.5, 105.2], [1.26, 103.82],
    ],
  },
};

export function matchPortCode(rawStr, fallbackCode) {
  const s = String(rawStr || "").toUpperCase();
  if (s.includes("INMUN") || s.includes("MUNDRA")) return "INMUN";
  if (s.includes("INMAA") || s.includes("CHENNAI")) return "INMAA";
  if (s.includes("INNSA") || s.includes("NHAVA") || s.includes("JNPT") || s.includes("MUMBAI")) return "INNSA";
  if (s.includes("USNYC") || s.includes("NEW YORK")) return "USNYC";
  if (s.includes("DEHAM") || s.includes("HAMBURG")) return "DEHAM";
  if (s.includes("AEDXB") || s.includes("JEBEL ALI") || s.includes("DUBAI")) return "AEDXB";
  if (s.includes("SGSIN") || s.includes("SINGAPORE")) return "SGSIN";
  if (s.includes("NLRTM") || s.includes("ROTTERDAM")) return "NLRTM";
  return fallbackCode;
}

export function resolveCorridorKey(originStr, destStr) {
  const o = matchPortCode(originStr, "INNSA");
  const d = matchPortCode(destStr, "NLRTM");
  const exact = `${o}-${d}`;
  if (TRADE_CORRIDORS[exact]) return exact;
  if (d === "USNYC") return "INMUN-USNYC";
  if (d === "DEHAM") return o === "INMAA" ? "INMAA-DEHAM" : "INMUN-DEHAM";
  if (d === "AEDXB") return "INNSA-AEDXB";
  if (d === "SGSIN") return o === "INMAA" ? "INMAA-SGSIN" : "INNSA-SGSIN";
  return "INNSA-NLRTM";
}

/**
 * Build a live corridor descriptor honoring any custom origin/destination port selection
 * while rounding Sri Lanka cleanly whenever mixing East-coast (`INMAA`) and West-bound lanes.
 */
export function resolveActiveCorridor(originStr, destStr) {
  const baseKey = resolveCorridorKey(originStr, destStr);
  const base = TRADE_CORRIDORS[baseKey] || TRADE_CORRIDORS["INNSA-NLRTM"];
  const originCode = matchPortCode(originStr, base.origin);
  const destCode = matchPortCode(destStr, base.dest);
  if (originCode === base.origin && destCode === base.dest) return base;

  const oPort = MARITIME_PORTS[originCode] || MARITIME_PORTS[base.origin];
  const dPort = MARITIME_PORTS[destCode] || MARITIME_PORTS[base.dest];
  const primaryWaypoints = base.primaryWaypoints.map((pt) => [...pt]);
  const rerouteWaypoints = base.rerouteWaypoints.map((pt) => [...pt]);

  // Prevent overland crossing when East-coast Chennai routes via a West-coast base corridor
  if (originCode === "INMAA" && base.origin !== "INMAA" && dPort.code !== "SGSIN") {
    primaryWaypoints.splice(0, 1, [oPort.lat, oPort.lon], [5.8, 80.5], [10.0, 68.0]);
    rerouteWaypoints.splice(0, 1, [oPort.lat, oPort.lon], [4.5, 79.5]);
  } else {
    primaryWaypoints[0] = [oPort.lat, oPort.lon];
    rerouteWaypoints[0] = [oPort.lat, oPort.lon];
  }
  primaryWaypoints[primaryWaypoints.length - 1] = [dPort.lat, dPort.lon];
  rerouteWaypoints[rerouteWaypoints.length - 1] = [dPort.lat, dPort.lon];

  return {
    ...base,
    origin: oPort.code,
    dest: dPort.code,
    label: `${oPort.name} → ${dPort.name}`,
    primaryWaypoints,
    rerouteWaypoints,
  };
}
