# mycelium.js — visual spec

What the library draws and how, matching the code. The look was measured from three fluorescence-microscopy time-lapses of fungal hyphae (the reference videos, kept locally); `docs/BIOLOGY.md` explains from the literature why it looks that way.

Pixel numbers are CSS px at `scale` 1; every length and speed is multiplied by `scale`. **w** means local hypha width. "Keyed" means derived from a hash of a stable id (hypha, nucleus, fusion), so it costs no random draws.

---

## 1. Reference

The videos show red-stained hyphae (wall and cytoplasm) with green or cyan nuclei (the DNA) streaming through them, on pure black.

| Element | Dim (p10) | Typical (p50) | Bright (p90) | Peak |
|---|---|---|---|---|
| Hypha body (red) | `#3f0000` | `#55000a` | `#7d0a20` | `#c31642` |
| Growing tip (red) | — | `#e0103a` | `#ff2a55` | near-saturated |
| Nucleus, green | `#178301` | `#2eaf11` | `#58f52a` | `#65eb23` |
| Nucleus, cyan | `#2e608a` | `#60a5cd` | `#a1f5ff` | `#b7ffff` |

- **Hyphae:** a bright rim with a darker core; widths 4–13 px (median about 6, thick to thin about 3:1); mostly straight with a slow meander and the odd soft kink.
- **Tips:** the brightest red, bullet shaped, nucleus-free; they advance at a steady speed.
- **Branches:** lateral and sub-apical, 30–90° (median about 74°), 0.7–0.9 of the parent's width, roughly regular along the parent, branching again.
- **Junctions:** tips fuse into other hyphae (loops, small triangles) or cross over them.
- **Nuclei:** ellipses about 5.4 × 3.8 px, the long axis along the tube; single file in thin hyphae, two or three abreast in thick ones.
- **Motion** (about 280 nuclei tracked over 5 s): about 47 % parked (< 0.5 px/frame), 30 % drifting (0.5–3), 20 % streaming (3–8), 3 % express (8–20+). Motion is along the tube only, both ways at once, with net flow toward the tips and bright packets (pulses) that pass through junctions.

## 2. Scene and colors

- Background: a list of 1–4 colors. One is a plain background; 2–4 (deepest first) are a ground drawn at about 128 px on its long side and scaled up, redrawn about 15 times a second while it moves (`backgroundMotion` × simulation time), with an overlay grain. `'glow'`: a soft, wide light wandering over a faint mottle; `'lamp'`: a lamp pool over grime; `'trails'`: faint dark ridges of noise, like old root paths, over a soft mottle. Each theme has its own ground (cyan: umber, green: moss). Hyphae are opaque; nuclei, tips and glows add light (`lighter` compositing).
- `cyan` (default) and `green` share the red hyphae; 13 more themes (`ember`, `copper`, `plum`, …) are fixed `colors` over cyan's build, each with its own ground. Nuclei come in 12 keyed variants: a shade along the theme's p10→p50→p90 ramp, a slight tint, alpha 0.8–1. A burst lights nuclei in the peak color.
- Tube shades: wall `#a50f30`, lumen `#3a0610`. Walls come in 8 brightness levels (48–100 % of the wall color over the border color, black by default), lumens in 8 shades (0.75–1.25 of the lumen brightness). The soft wall band is the wall color at 25 % and the halo at 8 %, both mixed into the border color ahead of time, so all tube colors are opaque and overlaps do not band.
- Tips `#ff2a55`. Fusion glows use four reds between `#c31642` and orange or magenta.
- `colors` overrides any of hypha, border, tip, nucleus, join and background; the shades above are derived from the given color. A `['transparent']` background mixes against black.

## 3. Growth

- **Start:** `tips` hyphae (1–16, default 5) leave one start node at `growFrom`, 12 px wide. Headings spread ±`spread`·90° around the direction to `growTo`; at `spread` 1 they go every way (radial) and there is no goal.
- **Goal:** a finish line through `growTo`, normal to from→to. Each tip stops a keyed distance (up to 12 % of |from→to|) before it, so the front ends ragged; a line on a container edge moves off-canvas. A gentle pull (3 % of the angle per segment, × (1 − `spread`)) keeps tips heading for the goal, which drifts ±12° along each hypha over 600 px.
- **Speed:** tips advance linearly at `tipSpeed` (default 30 + 120·`growth` px/s), in 4 px segments.
- **Path:** an AR(1) meander (turn decay 0.95, noise 0.01 rad per segment) and kinks of 8–22° about every 160 px. Tips steer up to 2° per segment away from hyphae within 5 w ahead, and home up to 3° toward a hypha within 6 w in a ±45° cone when they may fuse.
- **Width:** a new hypha ramps from 0.75 to 1 of its width over its first 3 w; width then varies ±15 % along it (keyed, over 80 px). A branch starts at 0.8 of its parent's width, widened to 10.5 px where that stays within 0.9 of the parent, never below 5 px. Side branches thicken with age, up to +30 % over about 20 s, capped at 0.95 of the parent.
- **Branching:** sub-apical buds at `branchSpacing` (default 60·`branching`^−1.47 px, none at `branching` 0), angle `branchAngle` ±15° (default 55 + 25·`branching`, clamped to 30–90°), alternating sides. Connection points on a hypha (buds, fusions) keep a gap of min(6 w, 0.7·`branchSpacing`). At most 150 live tips.
- **Fusion and crossing:** a tip meeting a hypha fuses with probability `joins` (default 0.5) once it is at least 25 w long, at least 25 w from its own bud point, and meets at 30° or more; otherwise it crosses over. A fusion splits the host segment at a new junction and lights a fusion glow there.
- **Budget:** growth stops once the living length reaches 0.0065 px per px² of container area, or every tip has reached the goal. The mycelium then counts as done.
- **Renewal** (`renewal` > 0): side hyphae that stopped growing at least 20 s ago may die, in cohorts of 1–3 leaves every (3–6 s) × 0.5/`renewal`, scaled by container size. A dying hypha fades out over 7 s, the fusions into it with it. Buds then regrow toward a target of (1 − 0.35·`renewal`) of the length at completion, so the network keeps changing at a steady size. The trunk (initial hyphae) never dies.

## 4. Drawing the hyphae

- **Tube:** a mottled opaque lumen (keyed shades along the tube) between two walls 0.8 px thick, of uneven keyed brightness (0.6–1; full for the initial hyphae). Each wall is one round-capped stroke per segment drawn behind the lumens, so any lumen hides any wall and junctions open into one tube with no cross-lines. The drawn width wobbles ±6 % along each tube.
- **Under the tube:** on its own canvas, a soft wall band and a faint halo.
- **Crossings** are bridges: the upper tube's walls are drawn only where they lie over the lower tube's visible band, and its lumen spans the whole bridge. Nuclei of the lower tube are clipped under the upper one.
- **Tips:** a bright dome and a solid apex 1.5 w long, fading back into the tube over 4 w; nucleus-free.
- **Fusion glows:** a soft glow at each junction, full for a keyed 3–30 s, then fading over 1.5–5 s.
- **Death:** a dying cohort moves onto its own canvas, which fades by CSS opacity over 7 s.
- The hypha canvas is drawn incrementally and redrawn in full only on resize, a pixel-ratio change or a palette change.

## 5. Nuclei and transport

- **Count:** `density` × the full count, 0.2 nuclei per px of living hypha (÷ scale) up to 8500, so density still spans its whole range on networks past the cap. Nuclei are kept 5 w away from growing tips.
- **Look:** an ellipse with aspect 3.8 / 5.4 and a soft edge, its short axis at most 0.6 w, the long axis along the tube with ±8° wobble.
- **Beads (77 %):** a conveyor. Each living hypha carries a row of evenly spaced slots (2–3 interleaved lanes in wide tubes) that drifts outward at 11 px/s on the trunk and 8 px/s × a keyed 0.7–1.3 on side hyphae. A bead jitters about its slot (±0.25 slot spacing). Rows refill by division into a free neighbour slot, by entry at the start node and across each bud node; a row's end bead fades out at a dead end or hands over at a fusion. Rows stop dividing at 85 % fill, so tubes almost never run empty.
- **Runners (23 %):** they stream and dart through the tube both ways at up to 480 px/s, squeeze past beads and each other, settle into a free slot when they slow below 30 px/s, and beads leave their slots at random while runners are short. While the network grows, divisions add runners that feed the front.
- **Measured over all nuclei:** 52–57 % parked, 24–30 % drifting, 15–17 % streaming, 1–2 % express (600×400 to 1920×1080).
- **Bursts** (`burst()`, the `burst` gate or `autoBursts`): a pressure wave from the start node. Nuclei near its depth front speed up, head outward, glow and swell (up to +50 % along the tube), and the front carries them at most 1.5 w before they recoil. Transient nuclei entering at the start (and along the first 150 px of trunk) make the packet dense, then fade. Swept nuclei glow on as a wake for about 1.3 s.
- **Dying hyphae** drain their nuclei inbound (at least 150 px/s).

## 6. Modulation

`modulate()` drives five CVs and three gates; `drift` wanders the CVs that are not pinned.

| CV | Effect | Rest | Slew (per s) | Drift (period, depth) |
|---|---|---|---|---|
| `flow` | nucleus speed × 1/3 (0) to × 2 (1) | 0.5 | 0.8 | 50 s, ±0.15 |
| `glow` | nucleus glow, normal to full | 0 | 3 | 20 s, ±0.15 around 0.15 |
| `hue` | nuclei, tips and glows −40° to +40° | 0.5 | 0.5 | none |
| `swell` | nucleus size, up to +50 % | 0 | 2 | 15 s, ±0.15 around 0.15 |
| `cluster` | nuclei evenly spread to bunched | 0.5 | 1 | 40 s, ±0.2 |

- The drifts of flow, glow and swell share one slow energy curve (60 %, 45 s period), so they rise and fall together.
- Each nucleus has a keyed sensitivity: 80 % take glow, swell and pulse at 0.8–1, the rest at 0.4–0.7.
- **burst:** fires a burst at half the gate's strength.
- **pulse:** each hit takes cluster from its CV value up toward 1 (by the hit's strength): it rises in 0.05 s, holds 0.1 s, then falls back with τ drawn per hit from 0.25–0.5 s, bypassing the cluster slew; while it lasts the beads move to their places up to 5× faster.
- **pulseBranch** (the former pulse, not wired in the playground or DAW): each hit lights the nuclei of a random 20–33 % of the living branches (at least one), with pulse glow and 0.25·pulse size, scaled by sensitivity. It rises in 0.03 s, then fades with τ drawn per hit from 0.25–0.5 s; up to 4 hits overlap, and there is no speed push.
- **flash:** each hit lights a random 20–33 % of the living fusions, branch points and crossings (at least one), a fusion's halo up to twice its own glow's size. It holds 0.04 s, then fades with τ drawn per hit from 0.25–0.5 s, at most one every 0.33 s, up to 4 overlapping.
- **autoBursts:** about 0.3 bursts per second at strength 0.5, paused for 10 s after any external burst.
- With drift off, every CV at rest and no gate, the mycelium shows its unmodulated look.

## 7. Time and determinism

- The simulation steps at a fixed 1/60 s; `fps` (10–60, default 30) caps only the drawing.
- One seed reproduces the same mycelium. Growth, transport, ageing and auto bursts each draw from their own seeded stream, so bursts and nuclei never change the grown shape; deaths depend on simulation time only.
- It pauses off screen and stays still with `prefers-reduced-motion`.
