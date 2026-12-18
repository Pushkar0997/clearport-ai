# ClearPort AI — Visual & Interaction Design Direction (`DESIGN.md`)

- **Surface:** `product app` (Maritime Trade-Finance & Customs Pre-Audit Workbench)
- **Audience:** Pune SME export documentation managers, Customs House Agents (CHAs), trade finance bankers, and Gemini 4 Sprints Pune technical judges.
- **Primary Job:** Drop 4 export PDFs (or trigger the 1-click Pune sample packet), see Gemini 4 extraction + deterministic UCP 600 verification run transparently, inspect exact cross-document redlines alongside an interactive maritime shipping-corridor manifest, simulate fixing each discrepancy, and copy a Bank/CHA amendment email in under 30 seconds.

## Aesthetic Direction: Maritime Port Command + Archival Customs Ledger
Grounded in the **Architectural Light Grid + Harbor Night Command Strip** aesthetic:
- **Top Harbor Command Strip (`#071426` -> `#0F294A`):** Deep-water port terminal backdrop (`port-terminal.jpg` with directional dark scrim for >=10:1 headline contrast), nautical coordinate telemetry (`18°56'N 72°56'E INNSA → 51°55'N 4°28'E NLRTM`), and a live **Interactive Sea-Corridor & Container Berth Vector Diagram** that reacts directly to the UCP 600 verdict (`HOLD AT NHAVA SHEVA CUSTOMS GATE` vs `CLEARED FOR VESSEL DEPARTURE`).
- **Workbench Ledger Below (`#F6F4EE`):** Crisp archival paper ground, `1px` nautical blueprint hairlines (`#D5DDE7`), razor-sharp tabular numerals (`JetBrains Mono`), and high-contrast editorial typography (`Fraunces` optical serif accent + `Plus Jakarta Sans` geometric display + `IBM Plex Sans` body).

### Named Color Tokens (Zero purple/indigo/violet anywhere)
- `--harbor`: `#071426` (Deep maritime berth night ground)
- `--navy`: `#0F294A` (Deep Maritime Navy — brand primary)
- `--navy-hover`: `#193D6B` (Interactive navy state)
- `--brass`: `#C46D1B` (Warm Port Signal Amber — decorative borders, accents, dark-surface highlights)
- `--brass-text`: `#9A4D08` (WCAG AA >= 5.8:1 amber for light-surface buttons & text)
- `--ground`: `#F6F4EE` (Warm archival customs paper)
- `--surface`: `#FFFFFF` (Crisp document sheet)
- `--surface-subtle`: `#EDF1F6` (Muted navy-tinted ledger surface)
- `--ink`: `#0F172A` (Primary copy — >= 14:1 contrast on white)
- `--ink-muted`: `#475569` (Secondary metadata — >= 7:1 contrast on white)
- `--border`: `#D5DDE7` (1px crisp ledger hairline)
- `--danger`: `#B91C1C` (CRITICAL UCP rejection risk)
- `--warn`: `#B45309` (HIGH customs/bank discrepancy)
- `--ok`: `#15803D` (CLEAR bankable status)

### Typography
- **Display / Headings:** `Plus Jakarta Sans` (700/800, `-0.03em` tracking) paired with `Fraunces` (600 italic) for editorial maritime emphasis.
- **Body / Controls:** `IBM Plex Sans` (400/500/600, `1.55` line-height, `<= 65ch` prose measure)
- **Port Codes / Dates / Weights / JSON:** `JetBrains Mono` (`font-variant-numeric: tabular-nums`)

### The One Signature Moment
**Live Sea-Corridor Berth Tracker + Interactive Redline Fix Simulator:** Every UCP 600 / ICEGATE redline includes a **"Simulate Fix"** toggle. Flipping fixes smoothly animates the compliance risk arc, shifts the **Chakan MIDC → Nhava Sheva (INNSA) → Rotterdam (NLRTM)** maritime corridor map from *Port Hold* to *Cleared for Sailing*, updates the financial exposure saved, and dynamically rewrites the Bank/CHA Amendment Email draft.

### Motion Personality (Modern Web Guidance)
- Compositor-only (`transform`, `opacity`, `stroke-dashoffset`) `140ms–280ms` `cubic-bezier(0.23, 1, 0.32, 1)` transitions.
- Zero `transition: all`. No weight shift on tab hover.
- Fast `120ms` `document.startViewTransition` for tab switches with instant fallback.
- Native styled `<progress>` element and `@media (prefers-reduced-motion: reduce)` support.
- No continuous looping animations > 5s without pause/stop control (or kept static/event-driven).

### Refuse List (Explicit Anti-Slop Ban)
- Zero purple/violet/indigo gradients (`#6366f1`, `#8b5cf6`, `#a855f7`).
- Zero `blur-3xl` glow orbs or pulsing neon dots.
- Zero cliché AI hype copy (`Unlock`, `Supercharge`, `Revolutionize`, `Seamless`, `Next-gen AI`, `Elevate`, `Game-changer`).
- Zero fake metrics, user counts, or testimonials.
