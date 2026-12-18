# KiCad's own fill for comparison (D0286): load a board with KiCad's pcbnew module (a separate program, GPL
# stays outside Zhinü), refill every zone with its ZONE_FILLER, print per zone (uuid) and layer the filled
# area in mm². Usage: python3 kicad-refill.py <board.kicad_pcb>
import json, sys
import pcbnew

board = pcbnew.LoadBoard(sys.argv[1])
zones = [z for z in board.Zones() if not z.GetIsRuleArea()]
filler = pcbnew.ZONE_FILLER(board)
filler.Fill(board.Zones())
def std(layer):
    # The canonical name (F.Cu, In1.Cu, B.Cu), not the board's own (ecc83 calls B.Cu "bottom_cu").
    try:
        return pcbnew.BOARD.GetStandardLayerName(layer)
    except Exception:
        return pcbnew.LayerName(layer)

out = []
for z in zones:
    for layer in z.GetLayerSet().Seq():
        if not pcbnew.IsCopperLayer(layer):
            continue
        polys = z.GetFilledPolysList(layer)
        out.append({"id": z.m_Uuid.AsString(), "net": z.GetNetname(), "layer": std(layer), "area": polys.Area() / 1e12})
print(json.dumps(out))
