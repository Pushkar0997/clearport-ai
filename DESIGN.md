# ClearPort — Enterprise Visual & Product Design Direction (`DESIGN.md`)

- **Surface:** `product app` + executive landing entry (End-to-End Global Maritime Fleet Management, Interactive 3D Command Telemetry, Letter of Credit & Customs Compliance Platform)
- **Grounded In:** Google Stitch Design System (`ClearPort`, project `10947297870613684866`, asset `6af249c7732f46fa856878c1cbb81305`) + Flexport / Linear / Stripe / Palantir Foundry master–detail decluttering + Modern Web Guidance (`navbar`, `tabs`, `dialog`, `natural-interactions`).
- **Audience (5 Trade ICPs):** **Exporters (Sellers managing 1 to 20+ monthly outbound shipments)**, **Importers (Buyers tracking multi-supplier inbound purchase orders)**, **Customs Brokers (CHAs)**, **Freight Forwarders**, and **Trade Finance / Bank Examiners** — plus a discreet **Developers** hub.

---

## 1. Visual Identity & Color Tokens (Enterprise Maritime + Obsidian Telemetry Stage)

**Strict Guardrails (Zero AI-Slop / Zero Toy UI / Zero Text Clutter):**
- Light analytical workspace (`#FFFFFF` surfaces on `#F6F9FC` cool maritime mist) paired with a single dark **Obsidian Telemetry Stage** (`#020B18` → `#061529`) reserved strictly for the full-width 3D Command Theater and blue-hour port photography.
- **No** tiny cramped 2D toy corridor widgets, **no** stacked walls of 7 expanded prose accordions, **no** purple/indigo/violet gradients, **no** glow-orb gimmicks, **no** numbered `01 · 02 · 03` card chrome, **no** raw developer jargon on customer screens.
- **Declutter Rule (Master–Detail + Tabbed Progressive Disclosure):** Never show more than 1–2 scannable lines per summary item. All deep operational checklists, upcoming risk diagnostics, itemized cost savings, and statutory citations live inside a focused **4-Tab Leg Inspector** synced to the user's clicked stage.

| Token | Hex | Role |
|---|---|---|
| `--telemetry-void` | `#020B18` | Full-width 3D Sci-Fi Command Theater obsidian backdrop |
| `--ocean-deep` | `#061529` | Hero backdrop scrim, dark enterprise chrome & footer |
| `--ocean-navy` | `#0A2540` | Primary headings, high-trust enterprise dark controls |
| `--brand-blue` | `#0066E5` | Primary action buttons, active nav/tab indicators, active transit stage |
| `--radar-cyan` | `#38BDF8` | 3D Fresnel atmospheric horizon, active orbital corridor beams, CAD wireframes |
| `--canvas` | `#F6F9FC` | Cool maritime mist page background |
| `--surface` | `#FFFFFF` | Pure white elevated cards, top nav bar, clean master–detail panels |
| `--border` | `#E2E8F0` | Crisp `1px` structural hairlines |
| `--ink` | `#0F172A` | Primary body ink (`>= 14:1` on white) |
| `--ink-muted` | `#475569` | Secondary descriptions (`>= 7:1` on white) |
| `--ok` | `#047857` | Cleared documents, verified VGM & completed milestones |
| `--warn` | `#B45309` | Port congestion alerts, Cape reroutes, pending seals |
| `--danger` | `#B91C1C` | Compliance holds, VGM variance alerts, critical LC blockers |

### Default Test (Domain Specificity Check)
- *Would this exact plan fit a generic SaaS app?* **No.** Replaced generic dashboard cards with (1) an orbital maritime trade globe rendering real port UN/LOCODEs (`INNSA`, `INMUN`, `INMAA`, `NLRTM`, `DEHAM`, `USNYC`, `AEDXB`, `SGSIN`), Suez vs. Cape sea-lane geometry, and multi-shipment fleet arcs; (2) a 40' High-Cube ISO 45G1 container CAD twin with laser SOLAS VGM scanning and RFID bottle-seal telemetry; and (3) a Factory-to-Bank statutory lifecycle rail mapped directly to ICC UCP 600, ISBP 821, IMO SOLAS, CBIC ICEGATE, DGFT RoDTEP/SCOMET, and RBI EDPMS.

### Typography
- **Display & Headings:** `Plus Jakarta Sans` (`600` / `700` / `800`, `-0.03em` optical tracking on `>= 36px` headlines)
- **Body & UI Controls:** `IBM Plex Sans` (`400` / `500` / `600`, `14–16px`, `1.5` line-height, `<= 65ch` prose measure)
- **Tabular Data & Telemetry Only:** `JetBrains Mono` (`font-variant-numeric: tabular-nums`) reserved strictly for container/LC numbers, currency amounts, weights, nautical distances, HS codes, and JSON payloads.

---

## 2. Information Architecture (Master–Detail Fleet OS & Unified 3D Command Theater)

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [Anchor] ClearPort   Overview · Fleet & Track · Document Audit · Ports ·     │
│                      Cost Savings                 [Role Select] [Account]    │
├──────────────────────────────────────────────────────────────────────────────┤
│ /tracker — MULTI-SHIPMENT FLEET COMMAND + CINEMATIC 3D THEATER               │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ Outbound Export Fleet / Inbound Orders   [4 Crisp KPI Metrics] [+ Add]   │ │
│ │ Filter: All · Action Needed · Factory · At Sea · Cleared  [Fleet Rows]   │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│ ┌──────────────────────────────────────────────────────────────────────────┐ │
│ │ FULL-WIDTH SCI-FI 3D COMMAND THEATER (500px / Fullscreen Expandable)     │ │
│ │ [3D Global Fleet & Corridor] [3D Container CAD Twin]        [Fullscreen] │ │
│ │   • Custom GLSL Fresnel Atmosphere + Night-Light Port Clusters + Pulses  │ │
│ │   • Multi-Vessel Fleet Overlay + Volumetric Laser VGM Container Scanner  │ │
│ │ ── Clickable 7-Stage Rail: [1.LC] [2.Factory→Port] [3.Customs] ... [7]── │ │
│ └──────────────────────────────────────────────────────────────────────────┘ │
│ ┌───────────────────────────────────────┬──────────────────────────────────┐ │
│ │ FOCUSED LEG INSPECTOR (Clicked Stage) │ ACTIVE SHIPMENT SUMMARY CARD     │ │
│ │ Readiness 68% · Savings $1,425        │ • 18/22 Deterministic Rules      │ │
│ │ [Steps] [Risks] [Savings] [Rules]     │ • 1-Click Fix / PDF / Ask AI     │ │
│ └───────────────────────────────────────┴──────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Customer Views
1. **`/` (`Overview`):** Full-bleed blue-hour terminal hero (`port-terminal.jpg`) with floating white **Live Fleet & Active Shipment Card**, concise **5-ICP Stakeholder Switcher**, crisp 3-step workflow, and aerial vessel live savings strip.
2. **`/tracker` (`Fleet & Track`):**
   - **Multi-Shipment Fleet OS (`/api/fleet/shipments`):** Role-aware fleet command bar (`Outbound Export Fleet` for Sellers / `Inbound Supplier Orders` for Buyers) managing multiple concurrent monthly cargoes with real-time KPIs, status filters, search, and a native **`+ Add Shipment`** modal. Clicking any shipment immediately switches the 3D Globe, 3D Container CAD Twin, Journey Stepper, and Deep-Dive Inspector.
   - **Full-Width Cinema-Grade 3D Command Theater (`frontend/three-scenes.js`, offline vendored `three@0.160.0`):** Unified widescreen stage (`Fullscreen` expandable) toggling cleanly between:
     - **3D Orbital Fleet & Sea Corridor Globe + Seamless Zoom-In 3D Local Digital Twin (`frontend/local-diorama.js`):** Single unified WebGL context (`canvas count === 1`) smoothly diving from the orbital night-telemetry Earth globe into **3 realistic golden-hour animated 3D aerial worlds** (zero flat 2D schematic SVGs):
       1. **Factory → Port Inland Expressway Digital Twin (`FACTORY:*`):** Sculpted Western Ghats / Kutch / Oragadam 3D relief terrain, multi-lane curved asphalt expressway with viaduct bridge & lighting, steel industrial factory loading bays, FASTag toll plaza, Panvel/Gandhidham/Manali CFS customs yard with X-ray portal, deep-water port STS gantry cranes & moored vessel on GLSL animated waves, and an animated 40ft container semi-truck with selectable `Chase POV` / `Landmark` / `Aerial` drone cameras.
       2. **Deep-Water Port Terminal Digital Twin (`INNSA`, `INMUN`, `INMAA`, `NLRTM`, `DEHAM`, `AEDXB`, `USNYC`, `SGSIN`):** GLSL animated harbor basin, 400m moored & approaching container vessels, 4 animated Ship-to-Shore gantry cranes hoisting containers, instanced multi-tier container yard + RTG cranes, SOLAS VGM weighbridge, customs inspection gate, and intermodal rail/highway links.
       3. **Maritime Strait & Chokepoint Flyover (`SUEZ`, `CAPE`):** Terraced desert cliffs / Cape Peninsula headland rising out of animated GLSL waters, suspension canal bridge / sweeping cliffside lighthouse, and live container ship convoys with wakes.
     - **3D Holographic CAD Container Twin:** Obsidian radial telemetry floor deck, corrugated metallic ISO 45G1 steel container with live container ID stencil & cyan CAD edge wireframes, animated volumetric laser VGM scan plane, ISPM-15 cargo crates with thermal alert cages, RFID bottle-seal beacon, and projected 3D CAD dimension/weight callouts.
   - **Focused 4-Tab Leg Deep-Dive Inspector:** Replaces stacked text walls with progressive disclosure for the selected leg: `Steps & Readiness`, `Problems Ahead`, `Where to Save Cost`, and `Regulations & Role`.
3. **`/workbench` (`Document Audit`):** Multi-PDF upload (`1–6 PDFs`, HTTP `422` non-trade guard), live `gemini-4-neon` extraction, discrepancy cards with inline **Fix & Re-Verify** (`POST /api/reaudit`), PDF viewer, Bank-Ready PDF Report download (`POST /api/audit/report-pdf`), and Amendment Email export.
4. **`/ports` (alias `/trade-intel` — `Ports & Routes`):** Upgraded **Sci-Fi Orbital Maritime Command Globe** with **All Fleet Vessels Overlay**, Suez vs. Cape reroute simulator, Fullscreen view, live Google Search port & canal bulletins (`POST /api/trade-intel/route`), real-time Demurrage Calculator, and Delay Notice Email.
5. **`/savings` (`Cost Savings & Insurance`):** Filterable Cost-Saving Playbooks, interactive **Incoterms 2020 7-Stage Visual Bar**, UCP 600 Art. 28 **110% Marine Insurance Advisor**, and live Google Search **8-Digit HS Market & RoDTEP Check** (`POST /api/trade-intel/advisory`).
6. **`/workspace` (`My Workspace`):** Zero-cost SQLite auth (`scrypt` + SHA-256 `HttpOnly` cookies), 1-click Demo Sign In, saved shipment audits, personal fleet persistence, 5-ICP preferences, and DPDP Act 2023 / GDPR data export & right to erasure.
7. **`ClearPort AI Trade Copilot` (`POST /api/copilot/chat` & `POST /api/copilot/chat-upload`):** Multimodal Gemini 4 assistant supporting PDF/image upload (`store=False`), browser Voice Talk/TTS, live web search, and active fleet + shipment awareness.
8. **`/developers` (`/rules`, `/documents`, `/api-console`):** 22-Rule Deterministic Boundary Sandbox, Document Vault, Live REST API Console, and OpenAPI Swagger.

---

## 3. Motion, Performance & Accessibility
- Lazy-loaded WebGL (`0 KB` Three.js downloaded on non-3D routes), `GZipMiddleware`, strict `forceContextLoss()` + `dispose()` + `webglcontextlost` fallback, coalesced rAF `ResizeObserver`, `prefers-reduced-motion` on-demand rendering, `touch-action: pan-y` on coarse pointers, keyboard arrow orbit, Pause/Play toggle, Fullscreen support, `>= 44px` mobile touch targets, and `0` horizontal overflow at `1440x900` and `390x844`.
