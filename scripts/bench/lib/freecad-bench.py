# FreeCAD macro for the benchmark (batch 41 b1): run by the FreeCAD GUI as its start-up macro, never driven by
# keystrokes. BENCH_ARGS names a JSON file: {kind, files, out, quit, edits}. Writes {macroStart, done, measures}
# (epoch seconds) to `out` once the work is drawn, then waits for the `quit` file and exits.
#   kind "start": nothing (start-up only)
#   kind "open":  ImportGui.insert each STEP into a new document, fit the view, redraw; then close it and open it
#                 again in the running FreeCAD (warm)
#   kind "edit":  build the test bracket (PartDesign: plate, boss, hole, fillet the plate's four vertical edges)
#                 and change the fillet radius `edits` times, each recompute + redraw timed
import json
import os
import time

T0 = time.time()
args = json.load(open(os.environ["BENCH_ARGS"]))
res = {"macroStart": T0, "measures": {}}

import FreeCAD as App  # noqa: E402
import FreeCADGui as Gui  # noqa: E402


def drawn():
    Gui.updateGui()
    v = Gui.ActiveDocument and Gui.ActiveDocument.ActiveView
    if v:
        v.fitAll()
    Gui.updateGui()


def ms(t):
    return round((time.perf_counter() - t) * 1000, 1)


def open_files(name):
    import ImportGui

    doc = App.newDocument(name)
    for f in args["files"]:
        ImportGui.insert(f, doc.Name)
    drawn()
    return doc


def bracket():
    import Part

    doc = App.newDocument("bracket")
    body = doc.addObject("PartDesign::Body", "Body")
    plate = doc.addObject("PartDesign::AdditiveBox", "Plate")
    plate.Length, plate.Width, plate.Height = 60, 40, 6
    body.addObject(plate)
    boss = doc.addObject("PartDesign::AdditiveCylinder", "Boss")
    boss.Radius, boss.Height = 8, 16
    boss.Placement = App.Placement(App.Vector(30, 20, 0), App.Rotation())
    body.addObject(boss)
    hole = doc.addObject("PartDesign::SubtractiveCylinder", "Hole")
    hole.Radius, hole.Height = 4, 40
    hole.Placement = App.Placement(App.Vector(30, 20, -10), App.Rotation())
    body.addObject(hole)
    doc.recompute()
    shape = hole.Shape
    # The plate's four vertical corner edges: straight, along Z, 6 long, at the plate's corners.
    names = []
    for i, e in enumerate(shape.Edges):
        if isinstance(e.Curve, Part.Line) and abs(e.Length - 6) < 1e-6:
            d = e.Vertexes[1].Point - e.Vertexes[0].Point
            p = e.Vertexes[0].Point
            if abs(d.x) < 1e-9 and abs(d.y) < 1e-9 and p.x in (0, 60) and p.y in (0, 40):
                names.append("Edge%d" % (i + 1))
    fillet = doc.addObject("PartDesign::Fillet", "Corners")
    fillet.Base = (hole, names)
    fillet.Radius = 3
    body.addObject(fillet)
    doc.recompute()
    drawn()
    return doc, fillet, len(names)


try:
    kind = args["kind"]
    if kind == "open":
        t = time.perf_counter()
        doc = open_files("bench")
        res["measures"]["openMs"] = ms(t)
        res["measures"]["faces"] = sum(len(o.Shape.Faces) for o in doc.Objects if hasattr(o, "Shape"))
        App.closeDocument(doc.Name)
        Gui.updateGui()
        t = time.perf_counter()
        open_files("bench2")
        res["measures"]["warmOpenMs"] = ms(t)
    elif kind == "edit":
        t = time.perf_counter()
        doc, fillet, n = bracket()
        res["measures"]["buildMs"] = ms(t)
        res["measures"]["filletEdges"] = n
        times = []
        for i in range(int(args.get("edits", 5))):
            fillet.Radius = 2.5 if i % 2 == 0 else 3
            t = time.perf_counter()
            doc.recompute()
            Gui.updateGui()
            times.append(ms(t))
        times.sort()
        res["measures"]["editMs"] = times[len(times) // 2]
        res["measures"]["editMinMs"] = times[0]
        res["measures"]["editMaxMs"] = times[-1]
        res["measures"]["volume"] = round(fillet.Shape.Volume, 3)
    res["done"] = time.time()
except Exception as e:  # noqa: BLE001
    import traceback

    res["error"] = "%s\n%s" % (e, traceback.format_exc())
    res["done"] = time.time()

json.dump(res, open(args["out"] + ".tmp", "w"))
os.replace(args["out"] + ".tmp", args["out"])
deadline = time.time() + 120
while not os.path.exists(args["quit"]) and time.time() < deadline:
    time.sleep(0.1)
os._exit(0)
