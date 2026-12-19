# ClearPort — Enterprise Visual & Product Design Direction (`DESIGN.md`)

- **Surface:** `product app` + executive landing entry (End-to-End Global Maritime Trade, Shipment Tracking & Compliance Platform)
- **Grounded In:** Google Stitch Design System (`ClearPort`, project `10947297870613684866`, asset `6af249c7732f46fa856878c1cbb81305`) + Stripe / Flexport / Maersk / Amazon Global Logistics architectural clarity + Modern Web Guidance (`navbar`, `tabs`, `dialog`).
- **Audience:** Both sides of cross-border ocean trade — **Exporters (Sellers)** preparing clean LC & Indian Customs paperwork and claiming full RoDTEP remission, and **Importers (Buyers)** tracking port-to-port arrival, checking port congestion, avoiding demurrage, and verifying cargo insurance & Incoterms — plus a discreet **Developers** hub for technical evaluators.

---

## 1. Visual Identity & Color Tokens (Stitch-Grounded Enterprise Maritime)

**Strict Guardrails (Zero AI-Slop / Zero College-Project Tells):**
- Pure white (`#FFFFFF`) and cool maritime mist (`#F6F9FC`) canvas paired with deep ocean navy (`#0A2540` / `#061529`) photographic surfaces.
- **No** warm cream/beige paper, **no** italic serif highlight words, **no** terracotta/brown accents, **no** purple/indigo/violet gradients, **no** tracked ALL-CAPS mono eyebrows above headings, **no** numbered `01 · 02 · 03` card chrome, **no** raw developer jargon (`POST /api/...`, `SAMPLE FIXTURE`, model IDs) on customer screens.

| Token | Hex | Role |
|---|---|---|
| `--ocean-deep` | `#061529` | Hero backdrop scrim, dark enterprise footer |
| `--ocean-navy` | `#0A2540` | Primary headings, high-trust enterprise dark panels |
| `--brand-blue` | `#0066E5` | Primary action buttons, active nav/tab indicators, active transit stage |
| `--brand-blue-hover` | `#004FB5` | Hover/active state for primary ocean-blue controls |
| `--brand-blue-soft` | `#EBF3FF` | Subtle active pill & info banner background |
| `--canvas` | `#F6F9FC` | Cool maritime mist page background |
| `--surface` | `#FFFFFF` | Pure white elevated cards, top nav bar, data panels |
| `--border` | `#E2E8F0` | Crisp `1px` structural hairlines |
| `--ink` | `#0F172A` | Primary body ink (`>= 14:1` on white) |
| `--ink-muted` | `#475569` | Secondary descriptions (`>= 7:1` on white) |
| `--ok` | `#047857` | Cleared documents, completed shipment milestones, verified savings |
| `--warn` | `#B45309` | Port congestion warnings, tight presentation deadlines |
| `--danger` | `#B91C1C` | Compliance holds, critical LC discrepancies |

### Typography
- **Display & Headings:** `Plus Jakarta Sans` (`600` / `700` / `800`, `-0.03em` optical tracking on `>= 36px` headlines)
- **Body & UI Controls:** `IBM Plex Sans` (`400` / `500` / `600`, `15–17px`, `1.55` line-height, `<= 65ch` prose measure)
- **Tabular Data Only:** `JetBrains Mono` (`font-variant-numeric: tabular-nums`) reserved strictly for container/LC numbers, currency amounts, weights, HS codes, and JSON payloads.

---

## 2. Information Architecture (Single-Tier 64px Top Navigation)

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ [Anchor] ClearPort   Overview · Track Shipment · Document Audit · Ports &    │
│                      Routes · Cost & Insurance    [Seller|Buyer] [Audit Docs]│
├──────────────────────────────────────────────────────────────────────────────┤
│  Full-Bleed Blue-Hour Port Hero (/)  |  Floating White Live Shipment Card    │
│  • 2-line plain-English value prop   |  • 6-stage Port-to-Port progress bar  │
│  • 2 clean CTAs                      |  • Live Docs status + Route status    │
│                                      |  • Real computed savings callout      │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Customer Views (Plain English, End-to-End Buyer & Seller Value)
1. **`/` (`Overview`):** Full-bleed blue-hour terminal hero (`port-terminal.jpg`) with floating white **Live Shipment Overview** card, **Guest Preview vs. Personalized Workspace** strip, interactive **Seller ↔ Buyer** asymmetric Bento workflows, clickable **3-Step How ClearPort Works**, aerial container ship (`cargo-vessel.jpg`) **Where You Save Money on Every Container** live impact panel (100% real computed figures — zero fake stats), and calm closing CTA.
2. **`/tracker` (`Track Shipment`):** Complete **6-Stage Port-to-Door Shipment Lifecycle** (`1. Contract & LC` → `2. Document Check` → `3. Origin Port` → `4. Ocean Transit` → `5. Destination Port` → `6. Payment & Savings`) with clickable stage inspection, animated maritime route map, dynamic **Seller / Buyer Action Checklist**, and itemized shipment **Cost-Savings Ledger**.
3. **`/workbench` (`Document Audit`):** Clean guided preview for guests + unlocked drag-and-drop PDF upload (`1–6 PDFs`, HTTP `422` non-trade guard, auto-saved to SQLite workspace) when signed in, live `gemini-4-neon` extraction, discrepancy cards with **Ask AI**, **Fix Inline**, & **Preview Fix**, closed-loop **Fix & Re-Verify** (`POST /api/reaudit`), inline **Original PDFs** viewer, **Save to Workspace**, **Download Bank-Ready PDF Report** (`POST /api/audit/report-pdf`), and **Amendment Email** export.
4. **`/ports` (alias `/trade-intel` — `Ports & Routes`):** Live Google Search-grounded port congestion, Red Sea/Suez/Cape routing advisories (`POST /api/trade-intel/route`), real-time **Delay & Demurrage Cost Calculator**, backup port strategy, Delay Notice Email, and verified web citations.
5. **`/savings` (`Cost Savings & Insurance`):** Filterable **Browse Ways to Save Money on Every Shipment** Playbook Explorer (Bank & LC, Customs & RoDTEP, Ports & Freight, Insurance & Terms) with live computed savings and **Ask AI to solve this** triggers, interactive **Incoterms 2020 7-Stage Visual Bar** (`EXW`–`DDP`), UCP 600 Art. 28 **110% Marine Cargo Insurance Advisor**, and live Google Search-grounded **8-Digit HS Destination Markets, Tariffs & RoDTEP Check** (`POST /api/trade-intel/advisory`).
6. **`/workspace` (`My Workspace`):** Zero-cost SQLite personal workspace (`/api/auth/*`, `/api/workspace/audits/*`) with salted `scrypt` password hashing, `HttpOnly`/`SameSite=Lax` sessions, 1-click **Instant Demo Sign In**, saved shipment audit history (open/delete with IDOR ownership guard), and editable Role (`Exporter`, `Importer`, `CHA`, `Freight Forwarder`), Corridor, Currency, and Focus Priorities.
7. **`ClearPort AI Trade Copilot` (`POST /api/copilot/chat`, global slide-over `<dialog>`):** Conversational Gemini 4 assistant aware of the user's active shipment, discrepancies, role, and savings — with browser-native **Voice Talk** (`SpeechRecognition`), optional **Read Aloud** (`speechSynthesis`), optional **Live Web Search**, clickable allowlisted in-app action buttons, and follow-up prompt chips.
8. **`/developers` (preserving `/rules`, `/documents`, `/api-console`):** Discreet enterprise developer hub linked from the footer and `Ctrl+K` Command Palette exposing the 20-Rule Deterministic Boundary Sandbox, Document Vault with SHA-256 checksums, Live REST API Console, and OpenAPI Swagger.

---

## 3. Motion, Details & Accessibility
- Subtle navy-tinted elevation (`0 4px 12px rgba(10, 37, 64, 0.06)`), `1px` crisp borders (`#E2E8F0`), zero heavy drop shadows or glassmorphism.
- Compositor-only `140ms–260ms` `cubic-bezier(0.23, 1, 0.32, 1)` transitions; zero `transition: all`; `scale(0.97)` tactile press; `@media (hover: hover)` hover scoping; full `@media (prefers-reduced-motion: reduce)`.
- Native `<dialog closedby="any">` for Sign In / Create Free Account modal (Modern Web Guidance autofill-compliant `<form>`, `autocomplete`, Show password toggle), slide-over AI Copilot sheet, mobile nav drawer, and `Ctrl+K` Command Palette; safe-area 5-tab **Mobile Bottom Navigation Bar** (`Home`, `Track`, `Audit`, `Savings`, `Ask AI`) with `scroll-padding-bottom`, `>= 44px` touch targets, and `0` horizontal overflow at `1440x900` and `390x844`.
