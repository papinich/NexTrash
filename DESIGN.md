# DESIGN.md - NEXTRASH (Spatial Map-First Redesign)

## Design Read
Reading this as: Full-bleed spatial waste-monitoring map application for Summarecon Gading Serpong residents and estate operators (Kelompok 10, Universitas Pradita), combining edge-to-edge map HUD controls (inspired by Zoom Earth and Electricity Maps) with a split-card authentication view and highlighted service zone (inspired by Braga Clean), dial ENERGY 2 / RHYTHM 2 / MOTION 1.

## Core Architectural Principles
1. **Full-Bleed Map Canvas (100% Viewport)**: The map of Summarecon Gading Serpong is the primary canvas. No opaque admin topbars, no heavy left sidebars cutting the viewport, and no template 4-column KPI rows.
2. **Summarecon Gading Serpong Zone Focus**: An inverted mask gently dims everything outside the Summarecon Gading Serpong polygon, while a crisp dashed brand outline highlights the active service corridor (Universitas Pradita, Scientia Business Park, Scientia Garden, Cluster Dalton, Cluster Newton, Cluster Darwin, Cluster Alloggio).
3. **Always-Visible 3-Compartment Motif (Organik, Anorganik, B3)**: Never collapse a bin into a single "most full %" value. Every map pin renders 3 vertical compartment bars side-by-side (`O`, `A`, `B3`), and every card, detail drawer, and dispatch item shows all three compartments with their individual percentages and statuses.
4. **Floating HUD & Collapsible Drawer**:
   - Top-left: Compact brand pill (`static/logo.png` + `NEXTRASH`) and floating search/filter bar; below it, a floating rounded drawer that hovers cleanly over the map and collapses completely when the user wants an unobstructed view.
   - Top-right: Compact floating controls for `Desktop | Mobile` preview switcher, `Peta | Satelit` basemap toggle, `Terang | Gelap` theme toggle, and `Masuk` / user role pill.
   - Right edge: Slim vertical capsule for zoom (`+`/`-`), GPS locate, manual point picker, and recenter to Summarecon Gading Serpong.
   - Bottom-right: Compact floating legend for Organik, Anorganik, B3, and Penuh (>=90%) plus live map coordinate readout.
5. **Split-Card Login View (Braga Clean Inspired)**: Two-column modal/screen with a left navy hero panel (NEXTRASH logo, concise headline, and a real KLHK/SIPSN fact card sourced from the Kelompok 10 PPT with a cycle button) and a right authentication panel with role tabs (`Warga` | `Pengelola & Petugas`), email/password form, and labeled demo quick-login buttons.

## Color System (WCAG AA Verified)
### Light Mode (Default - Daylight Map HUD)
- `--surface`: `#FFFFFF` (floating drawer, HUD capsules, login card)
- `--surface-hud`: `rgba(255, 255, 255, 0.94)` (floating map controls)
- `--surface-alt`: `#EEF3F8` (inputs, subtle wells)
- `--border`: `#CBD5E1` (crisp 1px separation)
- `--ink`: `#061B40` (deep navy from logo; 16.96:1 on white)
- `--muted`: `#475569` (7.58:1 on white)
- `--accent`: `#0B57D0` (primary CTA & active route; white text 6.39:1)
- `--organic`: `#0F766E` (5.47:1 on white)
- `--inorganic`: `#1D4ED8` (6.70:1 on white)
- `--b3`: `#B45309` (5.02:1 on white)
- `--danger`: `#B91C1C` (6.47:1 on white)

### Dark Mode (PPT Royal Navy Theme)
- `--bg`: `#071236` (PPT deep royal navy)
- `--surface`: `#0F1F4D` (floating drawer & cards; `#F1F5F9` ink is 14.48:1)
- `--surface-hud`: `rgba(15, 31, 77, 0.92)` (floating HUD capsules)
- `--surface-alt`: `#172B66` (inputs, secondary surfaces)
- `--border`: `#2A428A`
- `--ink`: `#F1F5F9`
- `--muted`: `#B6C6E3` (9.20:1 on `#0F1F4D`)
- `--accent`: `#38BDF8` (`#061B40` button text is 7.91:1)
- `--organic`: `#4ADE80` (9.11:1)
- `--inorganic`: `#38BDF8` (7.41:1)
- `--b3`: `#FBBF24` (9.51:1)
- `--danger`: `#FCA5A5` (8.36:1)

## Typography & Motion
- **UI**: `Plus Jakarta Sans` (400, 500, 600, 700, 800).
- **Telemetry / Coordinates / IDs**: `IBM Plex Mono` (500, 600).
- **Motion (Dial 1)**: 150ms hover/panel transitions only, zero endless pulses or decorative orbits, respecting `prefers-reduced-motion: reduce`.
- **Glassmorphism (R-10)**: Subtle blur limited strictly to the floating HUD capsules and drawer over the map.
