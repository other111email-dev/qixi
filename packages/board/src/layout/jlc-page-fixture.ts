/**
 * The lines of JLCPCB's capabilities page (jlcpcb.com/capabilities/pcb-capabilities) that the shipped JLC
 * technology files quote (D0410), in the page's order, as read on 2026-12-01 (batch 21 item J): a saved copy of
 * the facts the refresh check (D0412) reads, so its tests run offline. Only the quoted lines and their headings,
 * not the page.
 */
export const JLC_CAPABILITIES_2026_12_01 = `
Min. track width and spacing (1 oz) 0.10 / 0.10 mm (4 / 4 mil)
1- and 2-layer: 0.10 / 0.10 mm (4 / 4 mil)
Multilayer: 0.09 / 0.09 mm (3.5 / 3.5 mil)
Min. track width and spacing (2 oz) 0.16 / 0.16 mm (6.5 / 6.5 mil)
2-layer: 0.16 / 0.16 mm (6.5 / 6.5 mil)
Multilayer: 0.15 / 0.15 mm (6 / 6 mil)
SMD pad to pad clearance (different nets) 0.15mm
Min. Via hole size/diameter 0.15/0.25mm
2-layer: 0.15mm hole size / 0.25mm via diameter
Multilayer: 0.15 mm hole size / 0.25 mm via diameter
① Via diameter should be 0.1mm(0.15mm preferred) larger than Via hole size.
Min. Non-plated holes 0.50mm
PTH annular ring ≧0.20mm
2-layer:
1 oz: Recommended 0.25 mm or above; absolute minimum 0.18 mm
2 oz: 0.254 mm or above
Multilayer:
1 oz: Recommended 0.20 mm or above; absolute minimum 0.15 mm
2 oz: 0.254 mm or above
Via Hole-to-Hole Spacing 0.2mm
Pad Hole-to-Hole Spacing 0.45mm
Same-net track spacing 0.25mm
Inner layer via hole to copper clearance 0.2mm
Inner layer PTH pad hole to copper clearance 0.3mm
Via hole to Track 0.2mm
PTH to Track 0.28mm
NPTH to Track 0.2mm
Min. Plated Slots Width
2-layer: 0.5mm
Multi-layer: 0.35mm
Min. Non-Plated Slots 1.0mm
Min. Castellated Holes 0.5mm
Hole to hole (D): ≥ 0.5 mm
Routed 0.2mm
① Copper clearance from routed board edges: ≧0.2 mm
② Copper clearance from routed slots: ≧0.2 mm
Soldermask bridge 0.10mm
1oz:
Min. pad spacing: 0.10 mm (green, red, yellow, blue, purple)
Min. pad spacing: 0.13 mm (black, white)
2oz:
Min. pad spacing: 0.20 mm (any color)
Legend
Minimum Line Width ≥0.15mm
Minimum text height 40 mil (1.0mm)
Pad To Silkscreen 0.15mm
Minimum SMD pad: 0.25mm × 0.25mm
`;
