# ClearPort AI — Visual & Interaction Design Direction (`DESIGN.md`)

- **Surface:** `product app` (Trade-Finance Pre-Audit Workbench)
- **Audience:** Pune SME export documentation managers, Customs House Agents (CHAs), trade finance bankers, and Gemini 4 Sprints Pune technical judges.
- **Primary Job:** Drop 4 export PDFs (or trigger the 1-click Pune sample packet), see Gemini 4 extraction + deterministic UCP 600 verification run transparently, inspect exact cross-document redlines with UCP article citations, simulate fixing each discrepancy, and copy a Bank/CHA amendment email in under 30 seconds.

## Aesthetic Direction: Maritime Trade Desk (Archival Paper + Deep Navy Ink + Signal Amber)
Inspired by Stripe's high-clarity financial documentation and precision maritime bills of lading — crisp archival paper surfaces, razor-sharp 1px hairlines, tabular monospace trade codes, and authoritative navy/amber hierarchy.

### Named Color Tokens (No purple/indigo/violet anywhere)
- `--ground`: `#F6F5F0` (Warm archival customs paper)
- `--surface`: `#FFFFFF` (Crisp document sheet)
- `--surface-subtle`: `#EEF1F5` (Muted navy-tinted ledger surface)
- `--navy`: `#0F294A` (Deep Maritime Navy — brand primary & headers)
- `--navy-hover`: `#193D6B` (Interactive navy press/hover state)
- `--amber`: `#C46D1B` (Warm Signal Amber — secondary accent & action highlight)
- `--ink`: `#111827` (Primary copy — >= 12:1 contrast on white)
- `--ink-muted`: `#4B5563` (Secondary metadata — >= 6:1 contrast on white)
- `--border`: `#D8DFE8` (1px crisp ledger hairline)
- `--danger`: `#B91C1C` / `--danger-bg`: `#FEF2F2` (CRITICAL UCP rejection risk)
- `--warn`: `#B45309` / `--warn-bg`: `#FFFBEB` (HIGH customs/bank discrepancy)
- `--ok`: `#15803D` / `--ok-bg`: `#F0FDF4` (CLEAR bankable status)

### Typography
- **Display / Headings:** `Plus Jakarta Sans` (700/800, tight `-0.025em` tracking)
- **Body / Controls:** `IBM Plex Sans` (400/500/600, `1.55` line-height, `<= 65ch` prose measure)
- **Trade Codes / Dates / Weights / JSON:** `IBM Plex Mono` (`font-variant-numeric: tabular-nums`)

### Layout Concept (Above-the-Fold at 1440x900)
```text
+-----------------------------------------------------------------------------+
| [ClearPort AI]  Export LC & Indian Customs Pre-Audit     [Status] [API Docs]|
+-----------------------------------------------------------------------------+
|  PRE-AUDIT WORKBENCH (Asymmetric 5 / 7 Split)                               |
|  +--------------------------+  +------------------------------------------+ |
|  | DROPZONE & DEMO CONTROLS |  | 3-STAGE PIPELINE TELEMETRY               | |
|  | - Drag/drop 1-6 PDFs     |  | [1. Gemini 4] -> [2. UCP 600] -> [3. Fix]| |
|  | - [Audit Pune Sample (4)]|  +------------------------------------------+ |
|  | - [Compare Clean Packet] |  | EXECUTIVE VERDICT BANNER                 | |
|  | - Selected file chips    |  | REJECT RISK | 4 Issues | Risk 92/100     | |
|  | - Download sample PDFs   |  | Exposure: $150 Bank Fee + $1,425 RoDTEP  | |
|  +--------------------------+  +------------------------------------------+ |
+-----------------------------------------------------------------------------+
|  [Redline Discrepancies (4)]  [Cross-Doc Matrix]  [Amendment Email]  [JSON] |
|  (Interactive What-If Fix Simulator toggles live compliance score & draft)  |
+-----------------------------------------------------------------------------+
```

### The One Signature Moment
**Interactive Redline Fix Simulator + Cross-Document Comparison Matrix:** Instead of static passive error cards, every UCP 600 / ICEGATE redline includes a **"Simulate Fix"** toggle. Flipping fixes smoothly animates the compliance score gauge, updates the executive verdict from `REJECT_RISK` -> `WARNING` -> `CLEAR`, updates the live financial exposure saved, and dynamically rewrites the remaining items in the Bank/CHA Amendment Email draft (clearly tagged `SIMULATION PREVIEW` with a 1-click Reset).

### Motion Personality
- Compositor-only (`transform`, `opacity`) 180ms `cubic-bezier(0.22, 1, 0.36, 1)` transitions.
- Native `document.startViewTransition` (with instant fallback) when switching workbench tabs (`Redlines`, `Cross-Doc Matrix`, `Amendment Draft`, `Extracted JSON`).
- Native `<progress>` element styled with CSS for pipeline stages.
- Strict `@media (prefers-reduced-motion: reduce)` disable rule.

### Refuse List (Explicit Anti-Slop Ban)
- Zero purple/violet/indigo gradients (`#6366f1`, `#8b5cf6`, `#a855f7`).
- Zero `blur-3xl` glow orbs or pulsing neon dots.
- Zero cliché AI hype copy (`Unlock`, `Supercharge`, `Revolutionize`, `Seamless`, `Next-gen AI`, `Elevate`, `Game-changer`).
- Zero fake user counts, testimonials, or unverified metrics.

### Default Test
*"Would I have produced this exact plan for a different product in another domain?"*  
No — the archival paper ledger surface, Deep Navy (`#0F294A`) + Signal Amber (`#C46D1B`) deck palette, 4-document Cross-Document Matrix (LC vs Invoice vs Packing List vs B/L), RoDTEP financial exposure readout, and UCP 600 What-If Fix Simulator are purpose-built for Indian export trade finance.
