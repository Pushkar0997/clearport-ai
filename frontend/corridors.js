/**
 * ClearPort — Maritime Port, Factory Road Corridor & Local Tactical Blueprint Registry
 * (Pure JS, Zero WebGL Dependency — keeps non-3D routes 0 KB WebGL).
 */

export const MARITIME_PORTS = {
  INNSA: {
    code: "INNSA",
    name: "Nhava Sheva (JNPT)",
    city: "Mumbai, India",
    label: "Nhava Sheva (INNSA), India",
    lat: 18.95,
    lon: 72.95,
    factoryName: "Chakan MIDC, Pune",
    factoryShort: "Chakan",
    factoryLat: 18.76,
    factoryLon: 73.86,
    role: "origin",
  },
  INMUN: {
    code: "INMUN",
    name: "Mundra Port",
    city: "Gujarat, India",
    label: "Mundra (INMUN), India",
    lat: 22.74,
    lon: 69.71,
    factoryName: "Sanand GIDC, Gujarat",
    factoryShort: "Sanand",
    factoryLat: 22.98,
    factoryLon: 72.37,
    role: "origin",
  },
  INMAA: {
    code: "INMAA",
    name: "Chennai Port",
    city: "Tamil Nadu, India",
    label: "Chennai (INMAA), India",
    lat: 13.09,
    lon: 80.29,
    factoryName: "Oragadam Auto Corridor",
    factoryShort: "Oragadam",
    factoryLat: 12.83,
    factoryLon: 79.96,
    role: "origin",
  },
  NLRTM: { code: "NLRTM", name: "Port of Rotterdam", city: "Netherlands", label: "Rotterdam (NLRTM), Netherlands", lat: 51.92, lon: 4.48, role: "dest" },
  DEHAM: { code: "DEHAM", name: "Port of Hamburg", city: "Germany", label: "Hamburg (DEHAM), Germany", lat: 53.55, lon: 9.99, role: "dest" },
  USNYC: { code: "USNYC", name: "Port of NY / NJ", city: "United States", label: "New York (USNYC), USA", lat: 40.67, lon: -74.04, role: "dest" },
  AEDXB: { code: "AEDXB", name: "Jebel Ali Port", city: "Dubai, UAE", label: "Jebel Ali (AEDXB), UAE", lat: 25.01, lon: 55.06, role: "dest" },
  SGSIN: { code: "SGSIN", name: "Port of Singapore", city: "Singapore", label: "Singapore (SGSIN), Singapore", lat: 1.26, lon: 103.82, role: "dest" },
  SUEZ: { code: "SUEZ", name: "Red Sea / Suez Canal", city: "Chokepoint", label: "Suez Canal Chokepoint", lat: 13.8, lon: 42.9, role: "chokepoint" },
  CAPE: { code: "CAPE", name: "Cape of Good Hope", city: "Reroute Waypoint", label: "Cape of Good Hope", lat: -34.8, lon: 18.4, role: "waypoint" },
};

/**
 * Multi-waypoint inland highway corridors from industrial factory clusters to Indian gateway ports.
 * Drives both the 3D Globe inland road splines and the zoomed-in Local Tactical Road Blueprint.
 */
export const FACTORY_ROAD_ROUTES = {
  INNSA: {
    originCode: "INNSA",
    highwaySummary: "NH-60 -> Mumbai-Pune Expressway -> NH-348",
    totalKm: 138,
    driveHours: "3.5 - 4.5 hrs",
    corridorTitle: "Pune Industrial Belt -> JNPT (Nhava Sheva)",
    waypoints: [
      {
        id: "fac",
        kind: "factory",
        name: "Factory Dispatch Bay",
        subtitle: "Chakan MIDC / Pimpri-Chinchwad",
        lat: 18.76,
        lon: 73.86,
        km: 0,
        eta: "T+0h",
        risk: "Unverified weighbridge or missing RFID bottle seal causes terminal rejection.",
        doc: "Commercial Invoice, Packing List, GST E-Way Bill, Self-Sealing RFID Seal",
        saving: "Factory self-sealing (CBIC circular) saves $180-$260 in CFS destuffing fees.",
      },
      {
        id: "hwy1",
        kind: "highway",
        name: "Talegaon - Dehu Rd Entry",
        subtitle: "NH-60 -> Expressway Connector",
        lat: 18.73,
        lon: 73.68,
        km: 24,
        eta: "T+0.7h",
        risk: "Evening Pune industrial shift peak adds 40-60 min delay.",
        doc: "Active GST E-Way Bill (Part-B vehicle number verified)",
        saving: "Dispatch before 15:00 IST to avoid expressway night heavy-vehicle queue.",
      },
      {
        id: "toll",
        kind: "checkpoint",
        name: "Khalapur Ghat & Toll Plaza",
        subtitle: "Mumbai-Pune Expressway Descent",
        lat: 18.81,
        lon: 73.33,
        km: 76,
        eta: "T+2.0h",
        risk: "Borghat monsoon fog or heavy trailer slowdown can miss port Form 13 cut-off.",
        doc: "FASTag Commercial Clearance + Trailer Axle Load Permit",
        saving: "GPS ETA sharing with CHA avoids last-minute vessel roll-over ($450+ cost).",
      },
      {
        id: "cfs",
        kind: "customs",
        name: "Panvel / Dronagiri CFS & ICEGATE",
        subtitle: "Customs Examination & LEO Clearance",
        lat: 18.99,
        lon: 73.11,
        km: 121,
        eta: "T+3.1h",
        risk: "HS Code mismatch or omitted RODTEP=Y forfeits duty credit permanently post-LEO.",
        doc: "ICEGATE Shipping Bill, e-Sanchit Upload, Let Export Order (LEO)",
        saving: "Direct Port Entry (DPE) bypasses CFS yard rent (~INR 12,000-18,000/container).",
      },
      {
        id: "port",
        kind: "port",
        name: "JNPT Gate-In (Form 13) & Berth",
        subtitle: "BMCT / APM GTI / NSICT Quay",
        lat: 18.95,
        lon: 72.95,
        km: 138,
        eta: "T+3.8h",
        risk: "SOLAS VGM mismatch > 1% vs Packing List freezes container at terminal gate.",
        doc: "Electronic Form 13, Verified SOLAS VGM, Clean On Board Draft B/L",
        saving: "Pre-filing Form 13 + VGM 12h before gate-in eliminates trailer detention.",
      },
    ],
  },
  INMUN: {
    originCode: "INMUN",
    highwaySummary: "NH-947 -> NH-27 -> NH-41 (Kutch Corridor)",
    totalKm: 356,
    driveHours: "6.5 - 8.0 hrs",
    corridorTitle: "Sanand / Ahmedabad Belt -> Mundra Port",
    waypoints: [
      {
        id: "fac",
        kind: "factory",
        name: "Factory Dispatch Bay",
        subtitle: "Sanand GIDC / Rajkot Engineering Hub",
        lat: 22.98,
        lon: 72.37,
        km: 0,
        eta: "T+0h",
        risk: "Crate gross weight variance or wrong container tare causes VGM hold.",
        doc: "Invoice, Packing List, LUT (RFD-11), RFID Bottle E-Seal",
        saving: "Consolidated 40ft HC loading cuts per-unit Gujarat drayage cost by 14%.",
      },
      {
        id: "hwy1",
        kind: "highway",
        name: "Viramgam Logistics Hub",
        subtitle: "NH-947 -> Dedicated Freight Rail Option",
        lat: 23.12,
        lon: 72.05,
        km: 48,
        eta: "T+1.1h",
        risk: "Single-driver highway runs risk overnight rest delay on 350+ km leg.",
        doc: "E-Way Bill + Container Rail/Road Movement Note",
        saving: "ICD Sanand double-stack rail to Mundra trims carbon & saves $110/TEU.",
      },
      {
        id: "toll",
        kind: "checkpoint",
        name: "Samakhiali NH-27 Junction",
        subtitle: "Kutch Gateway Interchange",
        lat: 23.31,
        lon: 70.51,
        km: 245,
        eta: "T+4.8h",
        risk: "High-wind dust advisories or salt-pan highway congestion near Kutch.",
        doc: "Commercial Toll & Carrier GPS Seal Integrity Check",
        saving: "Night departure clears Samakhiali before peak Kandla-Mundra trailer rush.",
      },
      {
        id: "cfs",
        kind: "customs",
        name: "Gandhidham / Mundra SEZ Customs",
        subtitle: "ICEGATE Shipping Bill & RMS",
        lat: 23.07,
        lon: 70.13,
        km: 308,
        eta: "T+6.0h",
        risk: "Unregistered AD Code at INMUN1 blocks Shipping Bill assessment.",
        doc: "Registered INMUN1 AD Code, Shipping Bill, Non-SCOMET Declaration",
        saving: "AEO Tier-1 / Direct Port Entry cuts Mundra customs dwell under 6 hours.",
      },
      {
        id: "port",
        kind: "port",
        name: "Mundra Port Gate-In & CT3/CT4 Berth",
        subtitle: "Adani Mundra Deep-Draft Terminal",
        lat: 22.74,
        lon: 69.71,
        km: 356,
        eta: "T+7.0h",
        risk: "Late gate-in misses weekly Europe/US mother-vessel cut-off.",
        doc: "Electronic Gate Pass, SOLAS VGM, Carrier B/L Instructions",
        saving: "Deep-draft 17m berths avoid feeder transshipment charges ($220+/TEU).",
      },
    ],
  },
  INMAA: {
    originCode: "INMAA",
    highwaySummary: "SH-57 -> NH-48 -> Maduravoyal-Chennai Port Corridor",
    totalKm: 62,
    driveHours: "2.0 - 3.2 hrs",
    corridorTitle: "Oragadam / Sriperumbudur Belt -> Chennai Port",
    waypoints: [
      {
        id: "fac",
        kind: "factory",
        name: "Factory Dispatch Bay",
        subtitle: "Oragadam / Sriperumbudur Auto Cluster",
        lat: 12.83,
        lon: 79.96,
        km: 0,
        eta: "T+0h",
        risk: "Missing pallet fumigation (ISPM-15) triggers destination biosecurity hold.",
        doc: "Invoice, Packing List, ISPM-15 Certificate, RFID E-Seal",
        saving: "Self-sealed factory stuffing avoids Manali CFS re-handling ($160 saved).",
      },
      {
        id: "hwy1",
        kind: "highway",
        name: "Sriperumbudur NH-48 Spine",
        subtitle: "Industrial Export Corridor",
        lat: 12.97,
        lon: 79.94,
        km: 19,
        eta: "T+0.6h",
        risk: "Chennai city daytime heavy-truck entry restrictions (07:00-22:00).",
        doc: "GST E-Way Bill + Night Port Entry Slot Token",
        saving: "Pre-booking Ennore/Chennai night gate slot cuts truck waiting by 3 hours.",
      },
      {
        id: "cfs",
        kind: "customs",
        name: "Manali / Ponneri CFS & ICEGATE",
        subtitle: "INMAA1 Customs Assessment & LEO",
        lat: 13.14,
        lon: 80.26,
        km: 51,
        eta: "T+1.8h",
        risk: "HS Code mismatch across Invoice & Shipping Bill delays ASEAN/EU e-CoO.",
        doc: "ICEGATE Shipping Bill (RODTEP=Y), DGFT e-CoO",
        saving: "Verify ASEAN/FTA Certificate of Origin before LEO to trim buyer duty.",
      },
      {
        id: "port",
        kind: "port",
        name: "Chennai Port Zero-Gate & CITPL Berth",
        subtitle: "PSA Chennai / CCTL Quay",
        lat: 13.09,
        lon: 80.29,
        km: 62,
        eta: "T+2.4h",
        risk: "Zero-Gate congestion during northeast monsoon squalls.",
        doc: "Form 13, SOLAS VGM, Clean On Board Draft B/L",
        saving: "Monitor Kattupalli backup terminal when Chennai berth wait > 36h.",
      },
    ],
  },
};

/**
 * Detailed local terminal, customs, berth, and chokepoint blueprints for all 10 hubs.
 * Powers the Google Maps-style zoomed-in Local Place Detail View on both `/tracker` and `/ports`.
 */
export const PORT_LOCAL_INTEL = {
  INNSA: {
    code: "INNSA",
    type: "port",
    country: "India",
    authority: "CBIC ICEGATE (INNSA1)",
    terminals: ["BMCT (PSA)", "APM GTI", "NSICT (DP World)", "NSIGT"],
    berthWait: "14 - 22 hrs",
    dwellDays: "2.1 days",
    freeDays: "5 days",
    connector: "NH-348 -> Mumbai-Pune Expy + DFC Rail",
    riskLevel: "MODERATE",
    bottleneck: "Gate-In Form 13 queues peak 18:00-23:00 IST ahead of Europe/Red Sea sailings.",
    savingTip: "Use Direct Port Entry (DPE) + factory RFID self-sealing to skip CFS yard storage (~$240 saved).",
    zones: [
      { id: "berth", name: "Deep-Water Quays (BMCT / GTI)", metric: "15.5m draft · 42 STS cranes", detail: "Direct mother-vessel calls to Europe, Middle East & US East Coast; verify vessel cut-off 48h prior." },
      { id: "yard", name: "Container Yard & VGM Weighbridge", metric: "SOLAS VGM +-1% tolerance", detail: "Every export box is cross-checked against Packing List & carrier EGM; 140 kg mismatch triggers instant hold." },
      { id: "customs", name: "ICEGATE Customs & RMS Gate", metric: "INNSA1 · Automated LEO", detail: "Verify 8-digit ITC-HS parity and RODTEP=Y flag before Let Export Order; irreversible after LEO." },
      { id: "road", name: "NH-348 & Pune Expressway Link", metric: "138 km to Chakan MIDC", detail: "Click 'View Factory Road Route' to inspect all 5 highway stops from Chakan MIDC to JNPT Gate-In." },
    ],
  },
  INMUN: {
    code: "INMUN",
    type: "port",
    country: "India",
    authority: "CBIC ICEGATE (INMUN1)",
    terminals: ["Adani CT2", "CT3 (AICTPL)", "CT4 (CMA-Adani)", "MICT"],
    berthWait: "8 - 14 hrs",
    dwellDays: "1.6 days",
    freeDays: "5 days",
    connector: "NH-41 -> NH-27 + Double-Stack DFC Rail",
    riskLevel: "LOW",
    bottleneck: "High summer winds occasionally pause gantry cranes for 2-4 hours.",
    savingTip: "Double-stack container rail from ICD Sanand/Dadri saves $110-$190/TEU vs road haulage.",
    zones: [
      { id: "berth", name: "CT3 / CT4 Deep-Draft Berths", metric: "17.0m draft · Ultra-Large Vessels", detail: "Handles 18,000+ TEU Europe/US mainline vessels without Colombo transshipment." },
      { id: "yard", name: "Automated Stack & Reefer Yard", metric: "Fast 28-min truck turnaround", detail: "Pre-advise container number and verified VGM via Adani Port Portal to avoid gate rework." },
      { id: "customs", name: "Mundra SEZ & ICEGATE Desk", metric: "INMUN1 · Fast-track AEO", detail: "Ensure exporter AD Code is explicitly registered for INMUN1 before first shipment." },
      { id: "road", name: "Kutch NH-41 / Rail Connector", metric: "356 km to Sanand GIDC", detail: "Click 'View Factory Road Route' to inspect all 5 highway stops from Sanand/Rajkot to Mundra." },
    ],
  },
  INMAA: {
    code: "INMAA",
    type: "port",
    country: "India",
    authority: "CBIC ICEGATE (INMAA1)",
    terminals: ["CITPL (PSA)", "CCTL (DP World)"],
    berthWait: "18 - 28 hrs",
    dwellDays: "2.4 days",
    freeDays: "5 days",
    connector: "Maduravoyal Port Corridor -> NH-48",
    riskLevel: "MODERATE",
    bottleneck: "Urban truck entry bans during daytime compress arrivals into night Zero-Gate windows.",
    savingTip: "Use Kattupalli / Ennore backup gate when Chennai Zero-Gate queue exceeds 6 hours.",
    zones: [
      { id: "berth", name: "CITPL / CCTL Container Berths", metric: "14.5m draft · ASEAN & EU Feeders", detail: "Fast 6-day direct sailings to Singapore (SGSIN) and Colombo hub connections." },
      { id: "yard", name: "Zero-Gate Buffer & Stack Yard", metric: "Night slot enforcement", detail: "Book electronic gate token early to avoid trailer idling surcharges outside Royapuram." },
      { id: "customs", name: "Chennai Custom House (INMAA1)", metric: "ICEGATE + DGFT e-CoO", detail: "Verify ASEAN-India FTA Certificate of Origin & RoDTEP claim before LEO." },
      { id: "road", name: "Oragadam / NH-48 Connector", metric: "62 km to Oragadam Auto Hub", detail: "Click 'View Factory Road Route' to inspect all highway stops from Oragadam to Chennai Port." },
    ],
  },
  NLRTM: {
    code: "NLRTM",
    type: "port",
    country: "Netherlands (EU)",
    authority: "Dutch Customs / EU ICS2",
    terminals: ["Maasvlakte II (APM / RWG)", "ECT Delta", "Euromax"],
    berthWait: "10 - 18 hrs",
    dwellDays: "3.2 days",
    freeDays: "5 - 7 days",
    connector: "A15 Motorway + Betuweroute Freight Rail + Rhine Barges",
    riskLevel: "MODERATE",
    bottleneck: "Late Original B/L courier arrival triggers EUR 140-220/day terminal demurrage after free days.",
    savingTip: "Share verified PDF copies with buyer's broker 5 days pre-ETA for EU ICS2 & EORI pre-clearance.",
    zones: [
      { id: "berth", name: "Maasvlakte II Automated Quays", metric: "20.0m draft · Automated AGVs", detail: "Europe's deepest container hub; zero-emission automated quay cranes unload 24/7." },
      { id: "yard", name: "Automated Stack & Demurrage Clock", metric: "Free clock starts at discharge", detail: "5-7 free days standard; unendorsed LC discrepancy holds rapidly burn $1,500+/week." },
      { id: "customs", name: "EU ICS2 & EORI Clearance Desk", metric: "8-digit CN/HS & CBAM check", detail: "Alloy steel components require exact HS parity & supplier emissions data under EU CBAM." },
      { id: "road", name: "A15 Highway & Rhine Barge Link", metric: "Direct Ruhr / Germany rail", detail: "Inland barge transfer to Duisburg cuts final-mile trucking cost by 22% vs road." },
    ],
  },
  DEHAM: {
    code: "DEHAM",
    type: "port",
    country: "Germany (EU)",
    authority: "German Zoll / ATLAS / EU ICS2",
    terminals: ["HHLA CTA Altenwerder", "Burchardkai (CTB)", "Eurogate CTH"],
    berthWait: "12 - 24 hrs",
    dwellDays: "3.0 days",
    freeDays: "5 days",
    connector: "A7 Autobahn + European Freight Rail Hub",
    riskLevel: "MODERATE",
    bottleneck: "Elbe river tidal windows + rail slot congestion during winter storms.",
    savingTip: "Pre-file ATLAS import declaration 72h prior to Elbe pilot boarding to claim green-lane release.",
    zones: [
      { id: "berth", name: "CTA Altenwerder & CTB Berths", metric: "Elbe tidal channel · Automated", detail: "High-precision rail-integrated berths serving German automotive & machinery importers." },
      { id: "yard", name: "Container Yard & Rail Intermodal", metric: "50%+ inland freight moves by rail", detail: "Book intermodal rail pickup slot early; high demurrage fees accrue past Day 5." },
      { id: "customs", name: "German Zoll (ATLAS) Inspection", metric: "Strict CE / Alloy Spec audit", detail: "Industrial drive/gearbox imports require matching Commercial Invoice & Packing List specs." },
      { id: "road", name: "A7 Tunnel & Rail Corridor", metric: "Direct Bavaria / Saxony rail", detail: "Avoid Elbtunnel road congestion via automated port rail shuttles." },
    ],
  },
  AEDXB: {
    code: "AEDXB",
    type: "port",
    country: "UAE",
    authority: "Dubai Customs (Mirsal 2)",
    terminals: ["DP World T1", "T2", "T3 Automated", "T4"],
    berthWait: "4 - 10 hrs",
    dwellDays: "1.4 days",
    freeDays: "10 days (FZ)",
    connector: "Sheikh Zayed Rd (E11) + Etihad Rail",
    riskLevel: "LOW",
    bottleneck: "Strict UAE Chamber / Commercial Invoice attestation required for mainland clearance.",
    savingTip: "4-day direct INNSA->AEDXB transit demands e-BL or telex release to prevent arrival waiting.",
    zones: [
      { id: "berth", name: "T3 Automated Deep-Water Quay", metric: "17.0m draft · Ultra-fast turn", detail: "Rapid 4-day transit from JNPT Mumbai — paper courier B/Ls often arrive AFTER the ship!" },
      { id: "yard", name: "JAFZA Free Zone Container Yard", metric: "10 free days inside Free Zone", detail: "Re-export & GCC distribution enjoys duty suspension inside Jebel Ali Free Zone." },
      { id: "customs", name: "Dubai Trade / Mirsal 2 Gate", metric: "Digital Bill of Entry", detail: "Submit attested Certificate of Origin + exact HS code on Dubai Trade before vessel berthing." },
      { id: "road", name: "E11 & GCC Highway Hub", metric: "Direct Riyadh / Muscat trucking", detail: "Fast GCC land-bridge clearance once Mirsal 2 customs exit pass is issued." },
    ],
  },
  USNYC: {
    code: "USNYC",
    type: "port",
    country: "United States",
    authority: "US CBP (ACE / ISF 10+2)",
    terminals: ["APM Elizabeth", "Maher Terminals", "PNCT", "GCT Bayonne"],
    berthWait: "12 - 20 hrs",
    dwellDays: "3.6 days",
    freeDays: "4 business days",
    connector: "I-95 NJ Turnpike + ExpressRail",
    riskLevel: "MODERATE",
    bottleneck: "Missing ISF (10+2) filing 24h BEFORE Indian loading incurs automatic $5,000 CBP penalty.",
    savingTip: "Send ISF data (HTS, manufacturer MID, container stuffing location) 72h prior to Mundra/JNPT sailing.",
    zones: [
      { id: "berth", name: "Port Newark / Elizabeth Quays", metric: "15.2m draft · Bayonne Bridge cleared", detail: "Primary US East Coast gateway for Indian engineering & automotive exports." },
      { id: "yard", name: "Chassis Pool & Free-Time Clock", metric: "Only 4 free business days", detail: "Strict US demurrage ($250-$400/day after Day 4); secure customs release before discharge." },
      { id: "customs", name: "US CBP ACE & ISF Compliance", metric: "ISF 10+2 mandatory pre-load", detail: "Verify 10-digit US HTS tariff, Country of Origin marking, and non-Section-301 documentation." },
      { id: "road", name: "I-95 & ExpressRail Midwest Link", metric: "Direct Chicago / Ohio rail", detail: "On-dock ExpressRail avoids NJ Turnpike chassis shortages and cuts Midwest drayage cost." },
    ],
  },
  SGSIN: {
    code: "SGSIN",
    type: "port",
    country: "Singapore",
    authority: "Singapore Customs (TradeNet)",
    terminals: ["Tuas Mega Port", "Pasir Panjang", "Brani / Keppel"],
    berthWait: "8 - 18 hrs",
    dwellDays: "1.5 days",
    freeDays: "7 days",
    connector: "AYE / Tuas Link + ASEAN Feeder Network",
    riskLevel: "LOW",
    bottleneck: "Red Sea vessel bunching intermittently spikes transshipment yard utilization.",
    savingTip: "Use ASEAN-India FTA Form AI e-CoO for 0% preferential duty on qualifying precision components.",
    zones: [
      { id: "berth", name: "Tuas & Pasir Panjang Quays", metric: "World's #1 transshipment hub", detail: "6-day express lane from Chennai (INMAA) with automated AGV inter-berth transfers." },
      { id: "yard", name: "Automated Transshipment Stacks", metric: "Digital PSA PORTNET", detail: "High-density yard with real-time vessel connection tracking across APAC." },
      { id: "customs", name: "TradeNet Digital Clearance", metric: "Sub-10 min permit approval", detail: "Verify strategic goods (non-dual-use) status and exact 8-digit HS code." },
      { id: "road", name: "Tuas Causeway & APAC Feeders", metric: "Direct Malaysia / Vietnam feeders", detail: "Seamless onward connection to Jakarta, Ho Chi Minh, and East Asia." },
    ],
  },
  SUEZ: {
    code: "SUEZ",
    type: "chokepoint",
    country: "Egypt / Red Sea Corridor",
    authority: "Suez Canal Authority (SCA) & UKMTO",
    terminals: ["Bab el-Mandeb Approach", "Red Sea Transit", "Great Bitter Lake Convoy", "Port Said North Exit"],
    berthWait: "12 - 36 hrs convoy",
    dwellDays: "+0 to +12d reroute",
    freeDays: "War/SRCC clause",
    connector: "Primary India -> Europe / US East Coast Sea Lane",
    riskLevel: "HIGH",
    bottleneck: "Red Sea maritime security advisories cause major carriers to divert around Cape of Good Hope (+12 days).",
    savingTip: "Confirm carrier routing & War/SRCC insurance endorsement BEFORE B/L issuance to avoid 21-day LC staleness.",
    zones: [
      { id: "bab", name: "Bab el-Mandeb Strait (South Gate)", metric: "29 km narrow chokepoint", detail: "Highest maritime advisory zone; check live carrier diversion notices before vessel cut-off." },
      { id: "redsea", name: "Red Sea Northbound Lane", metric: "1,900 km transit corridor", detail: "Requires active War & SRCC marine cargo extension under CIF/UCP 600 Art. 28." },
      { id: "canal", name: "Suez Canal & Great Bitter Lake", metric: "193 km · 12-16 hr convoy", detail: "Saves 4,500 nautical miles and ~12 sailing days compared to Cape of Good Hope." },
      { id: "reroute", name: "Cape of Good Hope Diversion Option", metric: "+12 days · +4,500 nm", detail: "Click 'Toggle Cape Reroute' to model +12d ETA shift and demurrage/LC presentation impact." },
    ],
  },
  CAPE: {
    code: "CAPE",
    type: "chokepoint",
    country: "South Africa (Southern Ocean)",
    authority: "SAMSA / South Atlantic Routing",
    terminals: ["Mozambique Channel", "Cape Agulhas Rounding", "Cape Town Bunker Zone", "South Atlantic Ascent"],
    berthWait: "Weather swell watch",
    dwellDays: "+11 to +13d vs Suez",
    freeDays: "Extra bunker surcharge",
    connector: "Primary Disruption Bypass for India -> EU / US",
    riskLevel: "MODERATE",
    bottleneck: "Winter Southern Ocean swells (5-8m) & Cape Town bunkering delays add 2-4 days variability.",
    savingTip: "Negotiate extended LC expiry (+15d buffer) upfront when carrier schedules Cape routing.",
    zones: [
      { id: "moz", name: "Mozambique Channel Descent", metric: "Open-water Indian Ocean", detail: "Avoids Bab el-Mandeb security risk entirely while keeping vessel moving smoothly." },
      { id: "agulhas", name: "Cape Agulhas / Good Hope Rounding", metric: "Heavy swell & container lashing zone", detail: "Verify heavy alloy steel crates are blocked, braced, and lashing-certified inside container." },
      { id: "bunker", name: "Cape Town / Walvis Bay Bunker Stop", metric: "Refueling & crew rotation", detail: "Adds 1-2 days during peak reroute traffic; track vessel AIS ETA continuously." },
      { id: "primary", name: "Compare Suez Direct Route", metric: "Saves 12 days & bunker cost", detail: "Click 'Switch to Primary Lane' to compare standard Suez transit vs Cape diversion." },
    ],
  },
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

/**
 * High-precision real GPS coordinates for Factory-to-Port expressway corridors,
 * Port Terminal zones (berths, yards, customs gates, connectors), and Chokepoint lanes.
 * Drives the Real Satellite & Tactical Operations Map (`tactical-map.js`).
 */
export const FACTORY_ROAD_PATHS = {
  INNSA: {
    overview: { lat: 18.88, lon: 73.40, zoom: 10.2 },
    // Chakan MIDC -> Talegaon -> Lonavala/Khalapur Ghat -> Panvel CFS -> JNPT Nhava Sheva
    path: [
      [18.7606, 73.8636], [18.7510, 73.7820], [18.7350, 73.6790],
      [18.7520, 73.5450], [18.7610, 73.4120], [18.8120, 73.3290],
      [18.8980, 73.2180], [18.9894, 73.1175], [18.9690, 73.0320],
      [18.9510, 72.9500],
    ],
  },
  INMUN: {
    overview: { lat: 23.02, lon: 71.05, zoom: 8.2 },
    // Sanand GIDC -> Viramgam -> Halvad -> Samakhiali -> Gandhidham -> Mundra Port
    path: [
      [22.9868, 72.3712], [23.1220, 72.0510], [23.0580, 71.5600],
      [23.0150, 71.1820], [23.3090, 70.5120], [23.1860, 70.2850],
      [23.0750, 70.1337], [22.8680, 69.8850], [22.7420, 69.7110],
    ],
  },
  INMAA: {
    overview: { lat: 12.99, lon: 80.12, zoom: 10.8 },
    // Oragadam -> Sriperumbudur NH-48 -> Poonamallee -> Maduravoyal -> Manali CFS -> Chennai Port
    path: [
      [12.8315, 79.9610], [12.9040, 79.9460], [12.9675, 79.9419],
      [13.0460, 80.0950], [13.0710, 80.1720], [13.1410, 80.2610],
      [13.1150, 80.2880], [13.0920, 80.2950],
    ],
  },
};

export const PORT_LOCAL_GEO = {
  INNSA: {
    center: [18.9510, 72.9520],
    zoom: 13.4,
    zones: {
      berth: [18.9502, 72.9448],
      yard: [18.9478, 72.9532],
      customs: [18.9556, 72.9598],
      road: [18.9618, 72.9765],
    },
    approachLanes: [
      [[18.9080, 72.8980], [18.9260, 72.9190], [18.9440, 72.9360], [18.9502, 72.9438]],
      [[18.9660, 72.9300], [18.9560, 72.9390], [18.9450, 72.9425], [18.9320, 72.9310]],
    ],
  },
  INMUN: {
    center: [22.7420, 69.7080],
    zoom: 13.2,
    zones: {
      berth: [22.7355, 69.7015],
      yard: [22.7438, 69.7082],
      customs: [22.7525, 69.7140],
      road: [22.7680, 69.7240],
    },
    approachLanes: [
      [[22.6950, 69.6750], [22.7160, 69.6890], [22.7340, 69.7005]],
      [[22.7080, 69.7280], [22.7240, 69.7150], [22.7355, 69.7045]],
    ],
  },
  INMAA: {
    center: [13.0950, 80.2960],
    zoom: 13.6,
    zones: {
      berth: [13.0975, 80.3010],
      yard: [13.0935, 80.2950],
      customs: [13.0910, 80.2902],
      road: [13.1060, 80.2915],
    },
    approachLanes: [
      [[13.1120, 80.3380], [13.1040, 80.3180], [13.0982, 80.3025]],
      [[13.0760, 80.3320], [13.0880, 80.3140], [13.0955, 80.3020]],
    ],
  },
  NLRTM: {
    center: [51.9610, 4.0320],
    zoom: 12.6,
    zones: {
      berth: [51.9625, 4.0185],
      yard: [51.9560, 4.0340],
      customs: [51.9490, 4.0580],
      road: [51.9420, 4.0880],
    },
    approachLanes: [
      [[51.9950, 3.9450], [51.9810, 3.9820], [51.9670, 4.0080], [51.9625, 4.0190]],
      [[51.9840, 3.9620], [51.9700, 4.0140], [51.9550, 4.0650]],
    ],
  },
  DEHAM: {
    center: [53.5160, 9.9340],
    zoom: 13.0,
    zones: {
      berth: [53.5105, 9.9355],
      yard: [53.5050, 9.9310],
      customs: [53.5240, 9.9460],
      road: [53.5180, 9.9080],
    },
    approachLanes: [
      [[53.5480, 9.8650], [53.5410, 9.9050], [53.5320, 9.9320], [53.5140, 9.9360]],
      [[53.5350, 9.9580], [53.5330, 9.9340], [53.5430, 9.8920]],
    ],
  },
  AEDXB: {
    center: [25.0080, 55.0580],
    zoom: 13.0,
    zones: {
      berth: [25.0160, 55.0490],
      yard: [25.0080, 55.0600],
      customs: [24.9960, 55.0720],
      road: [24.9850, 55.0890],
    },
    approachLanes: [
      [[25.0580, 55.0120], [25.0380, 55.0300], [25.0185, 55.0475]],
      [[25.0440, 55.0010], [25.0260, 55.0240], [25.0090, 55.0430]],
    ],
  },
  USNYC: {
    center: [40.6840, -74.1450],
    zoom: 13.0,
    zones: {
      berth: [40.6860, -74.1390],
      yard: [40.6800, -74.1490],
      customs: [40.6920, -74.1560],
      road: [40.6860, -74.1720],
    },
    approachLanes: [
      [[40.6540, -74.0880], [40.6660, -74.1180], [40.6790, -74.1340], [40.6860, -74.1390]],
      [[40.6600, -74.1040], [40.6730, -74.1290], [40.6890, -74.1370]],
    ],
  },
  SGSIN: {
    center: [1.2720, 103.7820],
    zoom: 13.0,
    zones: {
      berth: [1.2740, 103.7760],
      yard: [1.2795, 103.7810],
      customs: [1.2840, 103.7890],
      road: [1.2920, 103.7780],
    },
    approachLanes: [
      [[1.2360, 103.7420], [1.2520, 103.7600], [1.2710, 103.7745]],
      [[1.2420, 103.8160], [1.2580, 103.7960], [1.2725, 103.7805]],
    ],
  },
  SUEZ: {
    center: [30.3500, 32.3500],
    zoom: 9.2,
    zones: {
      bab: [29.9300, 32.5650],
      redsea: [30.0800, 32.5480],
      canal: [30.3450, 32.3550],
      reroute: [30.8600, 32.3180],
    },
    approachLanes: [
      [[29.8400, 32.5700], [29.9650, 32.5580], [30.1800, 32.5020], [30.3550, 32.3580], [30.6100, 32.3220], [30.9200, 32.3160]],
      [[30.9200, 32.3380], [30.6100, 32.3450], [30.3350, 32.3820], [30.1750, 32.5250], [29.9650, 32.5760], [29.8400, 32.5880]],
    ],
  },
  CAPE: {
    center: [-34.3200, 18.4800],
    zoom: 9.4,
    zones: {
      moz: [-34.4800, 18.9200],
      agulhas: [-34.4100, 18.4950],
      bunker: [-33.9050, 18.4350],
      primary: [-34.1800, 18.2100],
    },
    approachLanes: [
      [[-34.6200, 19.0500], [-34.5500, 18.6200], [-34.4200, 18.3100], [-34.1400, 18.1800], [-33.8600, 18.2800]],
      [[-33.8900, 18.4200], [-34.0900, 18.2600], [-34.3600, 18.3700], [-34.5000, 18.7400]],
    ],
  },
};
