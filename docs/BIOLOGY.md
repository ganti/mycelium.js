# Mycelium biology and physics: what we are visualising

Research notes (2026-12-12). They back the realism decisions in the growth and transport model. `docs/SPEC.md` holds what we measured in the reference videos. This file holds what the literature says about why it looks that way.

The reference videos (red walls, green or cyan nuclei) look like confocal imaging of *Neurospora crassa* with fluorescently tagged nuclei (histone H1-GFP). That is the standard model organism for nuclear flow in fungi.

## 1. Growth happens only at the tips
- A hypha extends only at its apex. The growth centre at the tip is the Spitzenkörper, a cluster of vesicles that carries the wall material. Behind the tip the tube no longer grows. This is why we draw a bright red tip that is free of nuclei, followed by a static tube.
- **Branching** is mostly *lateral* and *subapical*: new branches emerge from the side of the tube some distance behind the tip. True apical branching, where the tip splits in two, is regular but rare.
- **Apical dominance:** apical cells sense and acquire nutrients, and subapical cells produce the new lateral branches. Leading hyphae stay dominant, and side branches stay subordinate.

## 2. Colony organisation: avoid at the edge, fuse in the interior
- **Periphery (negative autotropism):** at the colony margin, where hyphal density is low, leading hyphae grow straight outward and avoid one another. In *N. crassa*, *A. nidulans* and *M. hiemalis*, a hypha veers away once it comes within about **24–30 µm** of another. This is what produces long, near-parallel runners.
- **Interior (positive autotropism and anastomosis):** as the colony matures, avoidance reverses. Young hyphae, typically branches, are drawn toward older ones and fuse with them, which turns the radial runners into an **interconnected network**. Fusion frequency rises from the periphery toward the interior.
- What triggers the switch from avoiding to attracting is not well understood. It may depend on local density.
- Not every contact fuses. Hyphae also cross over one another.

## 3. Septa
- Ascomycete hyphae such as *Neurospora* are divided by **septa**: cross-walls with a central pore. The pores are large enough for cytoplasm and organelles, and sometimes nuclei, to pass between compartments. In *Neurospora*, nuclei stream through them.

## 4. Nuclear flow: traffic, not random walks
From Roper, Simonin et al., *Nuclear dynamics in a fungal chimera* (PNAS 2013), and their fluid-dynamics video abstract:

- **Pressure-driven mass flow.** Cytoplasm and nuclei are pushed from the colony interior toward the growing tips by a gradient in turgor pressure. Each extending tip is fed by a continuous flow of nuclei.
- **Hierarchy sets the speed.** Tip hyphae are branches of *trunk* hyphae, and each trunk supplies many tips. Flow in a tip hypha is about **0.1 µm/s**. In trunk hyphae it can be **30–80× faster**, and in the colony interior it reaches **10–20 µm/s**.
- **Poiseuille profile.** Across one hypha the nuclear speed follows a parabolic profile: fastest in the centre and slower toward the walls. This shows the flow is hydrodynamic.
- **"Like cars in a city."** In the interior, nuclei follow tortuous and even multidirectional paths, "like the headlights of cars navigating a microscopic city". Speeds vary between hyphal "roads": some are gridlocked while others flow fast. Small colonies can form spontaneous **traffic jams**.
- **Reversals** are transient. Applying a counter pressure gradient reverses the flow in each hypha for a while. The network architecture is tuned to create mixing flows from coarse pressure gradients.
- **Fusion builds the mixing network.** Fusion mutants (*so*) cannot interconnect, and their nuclei un-mix.
- Later work (2016 preprint) adds that densely packed nuclei flow faster on hyphal "highways" and self-organise into fast-flowing **solitons**, travelling packets. That is plausibly the "pulses" (bursts) seen in the videos.

## 5. What this means for mycelium.js
| Biology | Implementation (realism v2 unless noted) |
|---|---|
| Tip-only growth, subapical lateral branching | Already in v1. |
| Apical dominance | Branch order: deeper orders bud less (`0.5 ** order`). |
| Leading hyphae avoid each other (negative autotropism) | Order-0 tips steer away from nearby hyphae and never fuse, which gives parallel runners. |
| Branches home toward older hyphae and fuse in the interior (positive autotropism) | Branches of order ≥ 1, once past a minimum length, steer toward a nearby unrelated hypha ahead and fuse on contact (`fusion` probability). |
| Contacts also cross over | Crossings, drawn `glow` or `layered`. |
| Septa with pores, nuclei pass | Septa are not drawn. Nuclei pass freely. |
| Pressure-driven flow toward tips, transient reversals | Per-tube flow direction, outbound-biased, re-rolled every 10–30 s. Nuclei mostly adopt their tube's flow. |
| Trunks fast, tips slow | Nucleus speed scales with tube width (wider = higher in the hierarchy). |
| Roads vary, some gridlocked | A per-tube speed factor, with an occasional stalled tube. |
| Poiseuille profile | Lateral speed factor: nuclei near the wall move slower than nuclei in the centre. |
| Solitons and packets | The current bursts. Rework later, using this as the model. |

## Sources
- Roper M., Simonin A., Hickey P.C., Leeder A., Glass N.L., *Nuclear dynamics in a fungal chimera*, PNAS 2013: https://pmc.ncbi.nlm.nih.gov/articles/PMC3740868 ; video abstract (fluid dynamics, nuclear flow in *N. crassa*): https://arxiv.org/abs/1211.0659
- APS DFD abstracts: *Dynamics of a nuclear invasion* https://meetings-archive.aps.org/dfd/2009/ae/2 , *Myco-fluidics* https://meetings-archive.aps.org/dfd/2012/m17/9/
- Anti-jamming / solitons in nuclear flow (2016 preprint): https://ar5iv.arxiv.org/html/1601.06097
- UCLA press release on nuclear traffic in *N. crassa*: https://newsroom.ucla.edu/releases/this-only-looks-like-the-405-freeway-247406
- Moore, *21st Century Guidebook to Fungi*: autotropic reactions https://davidmoore.org.uk/21st_Century_Guidebook_to_Fungi_PLATINUM/Ch04_10.htm ; hyphal fusions https://davidmoore.org.uk/21st_Century_Guidebook_to_Fungi_PLATINUM/Ch05_17.htm
- Apex–hypha interactions in a complete network (2025 preprint): https://arxiv.org/abs/2507.06280
- Hypha overview (Spitzenkörper, septa, branching): https://en.wikipedia.org/wiki/Hypha ; branching modes table: https://pmc.ncbi.nlm.nih.gov/articles/PMC6613077/table/t01
