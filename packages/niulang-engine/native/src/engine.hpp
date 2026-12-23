// The native worker's engine (batch 41 o1 and o2, Niulang 0239): each method a call-for-call port of occt-worker.ts's
// method of the same name (the comments name it), so both workers make the same shapes with the same names.
#pragma once

#include <BRepAdaptor_Curve.hxx>
#include <BRepAdaptor_Curve2d.hxx>
#include <BRepGProp_Face.hxx>
#include <BRepOffsetAPI_MakeOffset.hxx>
#include <BRepOffsetAPI_MakeOffsetShape.hxx>
#include <Geom2d_BSplineCurve.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeFace.hxx>
#include <BRepBuilderAPI_MakeShape.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepFilletAPI_MakeChamfer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepGProp.hxx>
#include <BRepLib_ToolTriangulatedShape.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepOffsetAPI_DraftAngle.hxx>
#include <BRepOffsetAPI_MakeThickSolid.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepPrimAPI_MakeRevol.hxx>
#include <BRepPrimAPI_MakePrism.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepTools.hxx>
#include <Geom_BSplineSurface.hxx>
#include <GeomConvert.hxx>
#include <NCollection_Array2.hxx>
#include <BRepAdaptor_CompCurve.hxx>
#include <BRepBuilderAPI_Sewing.hxx>
#include <BRepOffsetAPI_MakeFilling.hxx>
#include <ShapeFix_Solid.hxx>
#include <TopoDS_Shell.hxx>
#include <BRepAlgoAPI_Splitter.hxx>
#include <BRepOffsetAPI_MakePipe.hxx>
#include <BRepOffsetAPI_MakePipeShell.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <BRepPrimAPI_MakeSphere.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <Geom2d_Line.hxx>
#include <gp_Dir2d.hxx>
#include <BRepLib.hxx>
#include <HLRAlgo_Projector.hxx>
#include <HLRBRep_Algo.hxx>
#include <HLRBRep_HLRToShape.hxx>
#include <BRepBuilderAPI_MakeVertex.hxx>
#include <gp_Pnt2d.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GC_MakeArcOfCircle.hxx>
#include <GProp_GProps.hxx>
#include <Geom_BSplineCurve.hxx>
#include <Geom_TrimmedCurve.hxx>
#include <Message_ProgressRange.hxx>
#include <NCollection_Array1.hxx>
#include <Poly_Triangulation.hxx>
#include <STEPControl_Reader.hxx>
#include <STEPControl_Writer.hxx>
#include <ShapeUpgrade_UnifySameDomain.hxx>
#include <Standard_Failure.hxx>
#include <Standard_Version.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopLoc_Location.hxx>
#include <NCollection_List.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Edge.hxx>
#include <TopoDS_Face.hxx>
#include <TopoDS_Solid.hxx>
#include <TopoDS_Wire.hxx>
#include <gp_Ax1.hxx>
#include <gp_Ax2.hxx>
#include <gp_Ax3.hxx>
#include <gp_Circ.hxx>
#include <gp_Elips.hxx>
#include <gp_Pln.hxx>
#include <gp_Trsf.hxx>

#include <algorithm>
#include <chrono>
#include <functional>
#include <list>
#include <memory>
#include <set>
#include <sstream>

#include "util.hpp"

namespace nw {

// @niulang/core ENGINE_PROTOCOL_VERSION: the engine messages this worker speaks (its methods answer as protocol 13's).
// The engine host's test checks this against the TypeScript constant, so a bump there fails until this is looked at.
constexpr int ENGINE_PROTOCOL = 13;
// Which OCCT it is linked to (batch 41 o5): build.sh's QIXI_OCCT=source passes QIXI_OCCT_SOURCE (OCCT built by
// build-occt.sh without FreeImage, what ships); o1's conda-forge package otherwise.
#ifdef QIXI_OCCT_SOURCE
inline const std::string BUILD = std::string("native, OCCT ") + OCC_VERSION_COMPLETE + " built from source (no FreeImage)";
#else
inline const std::string BUILD = std::string("native, conda-forge occt ") + OCC_VERSION_COMPLETE + " (novtk)";
#endif
/** The messages this worker answers; the host sends it only these (and the shapes it made). */
inline const std::vector<std::string> METHODS = {"info", "load", "tessellate", "props", "mass", "release", "shapes", "forget", "build", "pad", "exportStep", "overlap", "faceOutline", "flatPattern", "hlr", "routeSweep"};
/** The build steps it builds (`build` with any other op goes to the WebAssembly worker). */
inline const std::vector<std::string> BUILD_OPS = {"pad", "pocket", "fillet", "chamfer", "hole", "revolve", "groove", "boolean", "split", "draft", "shell", "pattern", "imported", "thicken", "face-fillet", "sheet", "rib", "sweep", "loft", "surface-extrude", "surface-revolve", "fill", "ruled", "trim", "knit", "direct", "boundary"};

/** A prepared sketch (src/native-prep.ts `NativeSketch`). */
struct PElem {
  std::string id, type;
  V3 from{}, to{}, mid{}, center{}, xd{}, centroid{};
  double radius = 0, major = 0, minor = 0, slack = 0;
  std::optional<double> length;
  bool hasCentroid = false;
  std::vector<V3> ctrl;
  std::vector<double> knots;
  std::vector<int> mults;
  int degree = 3;
};
struct PLoop {
  std::vector<std::pair<int, bool>> steps;
};
struct PRegion {
  PLoop outer;
  std::vector<PLoop> holes;
};
struct PRib {
  bool has = false;
  std::vector<int> els, chain;
  std::string error, chainError, midError;
  std::array<double, 2> start{}, startOut{}, end{}, endOut{}, midAt{}, midTangent{};
};
struct PSketch {
  std::string parseError, profileError, frameError, title, chainsError;
  std::vector<std::vector<int>> chains;
  PRib rib;
  V3 origin{}, x{}, y{}, n{};
  std::vector<PElem> el;
  std::vector<PRegion> regions;
  bool hasRegions = false;
  /** @niulang/core `taperRoom` (worked out by the host): how far the outline can move out and in, and the elements that end it. */
  struct Room { bool has = false; double offset = 0; std::vector<std::string> elements; };
  Room roomOut, roomIn;
  std::vector<std::string> holes; // the elements round a hole in the profile
  std::string roomError;
  /** `parseSketch`: where the WebAssembly worker parses the sketch. */
  void parsed() const {
    if (!parseError.empty()) throw Error(parseError);
  }
  /** `profileOf`. */
  void profiled() const {
    parsed();
    if (!profileError.empty()) throw Error(profileError);
  }
  /** `planeFrame`. */
  void framed() const {
    parsed();
    if (!frameError.empty()) throw Error(frameError);
  }
};

inline PSketch readSketch(const qjson::Value* v) {
  if (!v || v->kind != qjson::Value::Object) throw Error("the native worker needs the sketch prepared by the host");
  PSketch s;
  s.parseError = strOf(*v, "parseError");
  s.profileError = strOf(*v, "profileError");
  s.frameError = strOf(*v, "frameError");
  s.title = strOf(*v, "title", "undefined");
  s.chainsError = strOf(*v, "chainsError");
  s.roomError = strOf(*v, "roomError");
  if (const qjson::Value* rm = v->get("room"); rm && rm->kind == qjson::Value::Object) {
    auto side = [&](const char* k, PSketch::Room& r) {
      const qjson::Value* x = rm->get(k);
      if (!x || x->kind != qjson::Value::Object) return;
      r.has = true;
      r.offset = num(*x, "offset");
      for (const auto& e : x->get("elements")->a) r.elements.push_back(e.s);
    };
    side("out", s.roomOut);
    side("in", s.roomIn);
    if (const qjson::Value* h = rm->get("holes"); h && h->kind == qjson::Value::Array) for (const auto& e : h->a) s.holes.push_back(e.s);
  }
  if (const qjson::Value* cs = v->get("chains"); cs && cs->kind == qjson::Value::Array)
    for (const auto& c : cs->a) {
      std::vector<int> ch;
      for (const auto& x : c.a) ch.push_back(static_cast<int>(x.n));
      s.chains.push_back(ch);
    }
  if (const qjson::Value* r = v->get("rib"); r && r->kind == qjson::Value::Object) {
    auto p2 = [](const qjson::Value* q) { return std::array<double, 2>{q->a.at(0).n, q->a.at(1).n}; };
    s.rib.has = true;
    if (const qjson::Value* e = r->get("els")) for (const auto& x : e->a) s.rib.els.push_back(static_cast<int>(x.n));
    if (const qjson::Value* c = r->get("chain")) for (const auto& x : c->a) s.rib.chain.push_back(static_cast<int>(x.n));
    s.rib.error = strOf(*r, "error");
    s.rib.chainError = strOf(*r, "chainError");
    s.rib.midError = strOf(*r, "midError");
    if (const qjson::Value* e = r->get("ends"); e && e->kind == qjson::Value::Object) {
      s.rib.start = p2(e->get("start")); s.rib.startOut = p2(e->get("startOut")); s.rib.end = p2(e->get("end")); s.rib.endOut = p2(e->get("endOut"));
    }
    if (const qjson::Value* m = r->get("mid"); m && m->kind == qjson::Value::Object) { s.rib.midAt = p2(m->get("at")); s.rib.midTangent = p2(m->get("tangent")); }
  }
  if (const qjson::Value* f = v->get("frame")) {
    s.origin = v3(f->get("origin"));
    s.x = v3(f->get("x"));
    s.y = v3(f->get("y"));
    s.n = v3(f->get("n"));
  }
  if (const qjson::Value* els = v->get("elements"); els && els->kind == qjson::Value::Array) {
    for (const auto& e : els->a) {
      PElem p;
      p.id = strOf(e, "id");
      p.type = strOf(e, "type");
      if (has(e, "from")) p.from = v3(e.get("from"));
      if (has(e, "to")) p.to = v3(e.get("to"));
      if (has(e, "mid")) p.mid = v3(e.get("mid"));
      if (has(e, "center")) p.center = v3(e.get("center"));
      if (has(e, "xd")) p.xd = v3(e.get("xd"));
      if (has(e, "centroid")) { p.centroid = v3(e.get("centroid")); p.hasCentroid = true; }
      p.radius = num(e, "radius", 0);
      p.major = num(e, "major", 0);
      p.minor = num(e, "minor", 0);
      p.slack = num(e, "slack", 0);
      p.length = optNum(e, "length");
      p.degree = static_cast<int>(num(e, "degree", 3));
      if (const qjson::Value* c = e.get("ctrl")) for (const auto& q : c->a) p.ctrl.push_back(v3(&q));
      if (const qjson::Value* k = e.get("knots")) for (const auto& q : k->a) p.knots.push_back(q.n);
      if (const qjson::Value* m = e.get("mults")) for (const auto& q : m->a) p.mults.push_back(static_cast<int>(q.n));
      s.el.push_back(std::move(p));
    }
  }
  if (const qjson::Value* rs = v->get("regions"); rs && rs->kind == qjson::Value::Array) {
    s.hasRegions = true;
    auto loop = [](const qjson::Value& l) {
      PLoop out;
      for (const auto& st : l.a) out.steps.emplace_back(static_cast<int>(st.a.at(0).n), st.a.at(1).kind == qjson::Value::Bool && st.a.at(1).b);
      return out;
    };
    for (const auto& r : rs->a) {
      PRegion reg;
      reg.outer = loop(*r.get("outer"));
      if (const qjson::Value* hs = r.get("holes")) for (const auto& h : hs->a) reg.holes.push_back(loop(h));
      s.regions.push_back(std::move(reg));
    }
  }
  return s;
}

/** A face's fingerprint and the geometry a ref on it stands for (occt-worker.ts `describe`), rounded as there. */
struct Desc {
  std::string surface;  // plane | cylinder | other
  double area = 0;
  V3 centroid{}, normal{}, axis{};
  double radius = 0;
  std::string gtype;  // plane | axis | faces
  V3 gorigin{}, gdir{};
};

inline void writeFingerprint(std::string& o, const Desc& d) {
  o += "{\"surface\":";
  qjson::str(o, d.surface);
  key(o, "area"); qjson::num(o, d.area);
  key(o, "centroid"); vec(o, d.centroid);
  if (d.surface == "plane") { key(o, "normal"); vec(o, d.normal); }
  if (d.surface == "cylinder") { key(o, "axis"); vec(o, d.axis); key(o, "radius"); qjson::num(o, d.radius); }
  o += '}';
}
inline void writeGeometry(std::string& o, const Desc& d) {
  o += "{\"type\":";
  qjson::str(o, d.gtype);
  if (d.gtype == "plane") { key(o, "origin"); vec(o, d.gorigin); key(o, "normal"); vec(o, d.gdir); }
  if (d.gtype == "axis") { key(o, "origin"); vec(o, d.gorigin); key(o, "dir"); vec(o, d.gdir); key(o, "radius"); qjson::num(o, d.radius); }
  o += '}';
}

/** A feature's tool solid, kept for a pattern (occt-worker.ts `tools`). */
struct Tool {
  TopoDS_Shape solid;
  bool cut = false;
  std::vector<std::pair<std::string, Shapes>> named;
};

/** One generated face (role, element, its description), for `pad`'s answer. */
struct Generated {
  std::string role, element;
  Desc d;
};
struct Named {
  std::string role, element;
  Shapes faces;
};

/** The prism of a pad or pocket (occt-worker.ts `prism`). */
struct PrismOut {
  TopoDS_Shape solid, face;
  std::vector<Generated> faces;
  std::vector<Named> named;
  V3 direction{};
  double a = 0, b = 0;
  size_t regions = 0;
};

/** An open surface of a build (Niulang D0179): its shape and the names on its faces. */
struct Sheet {
  TopoDS_Shape shape;
  Names names;
};
/** The open surfaces by the id of the step that made them, in insertion order (a JavaScript Map). */
struct Sheets {
  std::vector<std::pair<std::string, Sheet>> v;
  const Sheet* get(const std::string& k) const {
    for (const auto& [id, x] : v) if (id == k) return &x;
    return nullptr;
  }
  void set(const std::string& k, Sheet x) {
    for (auto& [id, y] : v) if (id == k) { y = std::move(x); return; }
    v.emplace_back(k, std::move(x));
  }
  void erase(const std::string& k) {
    for (auto it = v.begin(); it != v.end(); ++it) if (it->first == k) { v.erase(it); return; }
  }
};

/** The build's state after a step, kept for the next build with the same steps up to it (D0113). */
struct Removed {
  std::string ref, feature, owner;
};
struct Snapshot {
  Sheets sheets;
  std::vector<Removed> removed;
  TopoDS_Shape cur;
  Names names;
  std::vector<std::pair<std::string, std::string>> steps;  // feature, StepResult JSON
  std::optional<std::string> failed;
  std::string failedEdges;  // JSON, or empty
  std::optional<std::string> importedBy;
  std::optional<double> curVolume;
};

/** The request being answered says where it is (the protocol's `progress`); set by main. */
inline std::function<void(const std::string&, double)> progress;

/** A result in several pieces: the loose ones, to draw (occt-worker.ts `LoosePieces`, Niulang 0240). */
struct LoosePieces : Error {
  Shapes pieces;
  LoosePieces(const std::string& m, Shapes p) : Error(m), pieces(std::move(p)) {}
};

/** A number as failure messages write it: 3 decimals at most (occt-worker.ts `r3`). */
inline std::string r3(double n) { const double x = fixed(n, 3); return jsNum(x == 0 ? 0 : x); }
/** A place as failure messages write it (occt-worker.ts `at3`). */
inline std::string at3(const V3& p) {
  std::string o = "(";
  for (int i = 0; i < 3; i++) { const double x = fixed(p[static_cast<size_t>(i)], 2); o += (i ? ", " : "") + jsNum(x == 0 ? 0 : x); }
  return o + ")";
}
/** Two directions square to `n` and each other. */
inline std::pair<V3, V3> squareTo(const V3& n) {
  const V3 a = std::fabs(n[0]) < 0.9 ? V3{1, 0, 0} : V3{0, 1, 0};
  const double d = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
  const V3 u0 = {a[0] - d * n[0], a[1] - d * n[1], a[2] - d * n[2]};
  const double l = jshypot({u0[0], u0[1], u0[2]});
  const V3 u = {u0[0] / l, u0[1] / l, u0[2] / l};
  return {u, {n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]}};
}
/** "a", "a and b", "a, b and 3 more". */
inline std::string these(const std::vector<std::string>& xs) {
  if (xs.empty()) return "";
  if (xs.size() > 3) return xs[0] + ", " + xs[1] + " and " + std::to_string(xs.size() - 2) + " more";
  std::string o = xs[0];
  for (size_t i = 1; i < xs.size(); i++) o += (i + 1 == xs.size() ? " and " : ", ") + xs[i];
  return o;
}
/** What size would do, as tried (occt-worker.ts `fits`). */
template <class F> std::string fitsText(double fits, double fails, F size, size_t on = 1) {
  if (fits == 0) return "Not even " + size(fails) + " works: the size isn't what's wrong.";
  std::string c = size(fits);
  if (!c.empty() && c[0] >= 'a' && c[0] <= 'z') c[0] = static_cast<char>(c[0] - 32);
  return c + " works" + (on > 1 ? " on all " + std::to_string(on) : "") + ", " + size(fails) + " doesn't.";
}
/** What to do about loose pieces, by the kind of step (occt-worker.ts `looseHint`). */
inline std::string looseHint(const std::string& op) {
  if (op == "pocket" || op == "groove" || op == "hole" || op == "split" || op == "cut") return "The cut goes right through and leaves the body in pieces: make it shallower or smaller, or split the body instead.";
  return "What is added must touch or overlap the body.";
}

/** Thrown past a surface step's tail (it doesn't change the solid). */
struct SheetDone {};

class Engine {
 public:
  std::unordered_map<std::string, TopoDS_Shape> shapes;
  int next = 1;

  /** Each request starts with fresh sub-shape indexes (they are worked out again when needed: deterministic). */
  void endRequest() { indexCache.clear(); }

  std::string keep(const TopoDS_Shape& s) {
    std::string id = "n" + std::to_string(next++);
    shapes[id] = s;
    return id;
  }
  const TopoDS_Shape& shape(const std::string& id) {
    auto it = shapes.find(id);
    if (it == shapes.end()) throw Error("unknown shape " + id + " (released, or the engine restarted since it was made)");
    return it->second;
  }

  // ── sub-shape indexes (occt-worker.ts `index`, `unique`) ──
  struct IndexEntry {
    TopoDS_Shape shape;
    int type;
    std::shared_ptr<ShapeSet> set;
  };
  std::unordered_map<const void*, std::vector<IndexEntry>> indexCache;
  /** Each sub-shape of a type once, in TopExp_Explorer order (like TopExp::MapShapes), kept per shape. */
  const ShapeSet& index(const TopoDS_Shape& s, TopAbs_ShapeEnum type) {
    auto& v = indexCache[s.TShape().get()];
    for (const auto& e : v)
      if (e.type == type && e.shape.IsEqual(s)) return *e.set;
    auto set = std::make_shared<ShapeSet>();
    for (TopExp_Explorer ex(s, type, TopAbs_SHAPE); ex.More(); ex.Next()) set->add(ex.Current());
    v.push_back({s, static_cast<int>(type), set});
    return *set;
  }
  Shapes unique(const TopoDS_Shape& s, TopAbs_ShapeEnum type) { return index(s, type).list(); }
  /**
   * The same, never kept: for a shape a builder is still growing in place (BRepBuilderAPI_MakeWire's wire keeps its
   * TShape as edges are added, so a kept index of it would be stale; occt-worker.ts gets a new object per `Wire()`).
   */
  static Shapes uniqueNow(const TopoDS_Shape& s, TopAbs_ShapeEnum type) {
    ShapeSet set;
    for (TopExp_Explorer ex(s, type, TopAbs_SHAPE); ex.More(); ex.Next()) set.add(ex.Current());
    return set.list();
  }
  int count(const TopoDS_Shape& s, TopAbs_ShapeEnum type) { return index(s, type).size(); }

  // ── info ──
  void info(std::string& o) {
    o += "{\"protocol\":";
    qjson::num(o, ENGINE_PROTOCOL);
    o += ",\"engine\":\"occt-native\",\"build\":";
    qjson::str(o, BUILD);
    o += ",\"occt\":";
    qjson::str(o, OCC_VERSION_COMPLETE);
    o += ",\"methods\":[";
    for (size_t i = 0; i < METHODS.size(); i++) { if (i) o += ','; qjson::str(o, METHODS[i]); }
    o += "],\"buildOps\":[";
    for (size_t i = 0; i < BUILD_OPS.size(); i++) { if (i) o += ','; qjson::str(o, BUILD_OPS[i]); }
    o += "]}";
  }

  // ── props (occt-worker.ts `props`, `gprops`) ──
  GProp_GProps gp(const TopoDS_Shape& s, char which) {
    GProp_GProps p;
    if (which == 'v') BRepGProp::VolumeProperties(s, p, false, false, false);
    else if (which == 'a') BRepGProp::SurfaceProperties(s, p, false, false);
    else BRepGProp::LinearProperties(s, p, false, false);
    return p;
  }
  double gprops(const TopoDS_Shape& s, char which) { return gp(s, which).Mass(); }
  double vol(const TopoDS_Shape& s) { return s.IsNull() ? 0 : gprops(s, 'v'); }
  void props(std::string& o, const TopoDS_Shape& s, std::optional<double> volume = std::nullopt) {
    Bnd_Box box;
    BRepBndLib::Add(s, box, false);
    gp_Pnt lo = box.CornerMin(), hi = box.CornerMax();
    o += "{\"volume\":";
    qjson::num(o, r9(volume ? *volume : gprops(s, 'v')));
    key(o, "area"); qjson::num(o, r9(gprops(s, 'a')));
    key(o, "solids"); qjson::num(o, count(s, TopAbs_SOLID));
    key(o, "faces"); qjson::num(o, count(s, TopAbs_FACE));
    key(o, "edges"); qjson::num(o, count(s, TopAbs_EDGE));
    key(o, "vertices"); qjson::num(o, count(s, TopAbs_VERTEX));
    o += ",\"bbox\":[";
    vec(o, rv(xyz(lo)));
    o += ',';
    vec(o, rv(xyz(hi)));
    o += "],\"valid\":";
    o += BRepCheck_Analyzer(s, true, false, false).IsValid() ? "true" : "false";
    o += '}';
  }

  // ── load (occt-worker.ts `load`, `importStep`, `unify`, `oneSolid`) ──
  TopoDS_Shape importStep(const std::string& text) {
    STEPControl_Reader rd;
    std::istringstream in(text);
    if (rd.ReadStream("import.step", in) != IFSelect_RetDone) throw Error("the imported STEP couldn't be read (is it a STEP file?)");
    rd.TransferRoots(Message_ProgressRange());
    TopoDS_Shape all = rd.OneShape();
    auto solids = unique(all, TopAbs_SOLID);
    if (solids.empty())
      throw Error("the imported STEP has no solid (" + std::to_string(count(all, TopAbs_FACE)) + " faces, no closed volume); direct editing needs a solid");
    TopoDS_Shape cur = solids[0];
    for (size_t i = 1; i < solids.size(); i++) {
      BRepAlgoAPI_Fuse f(cur, solids[i], Message_ProgressRange());
      if (!f.IsDone()) throw Error("the imported STEP's solids couldn't be fused into one");
      cur = f.Shape();
    }
    // unify: ShapeUpgrade_UnifySameDomain(s, true, true, false), Build(), Shape() (names are empty on an import).
    ShapeUpgrade_UnifySameDomain u(cur, true, true, false);
    u.Build();
    return oneSolid(u.Shape());
  }
  /** The one solid of a result, checked as FreeCAD checks a feature's result (occt-worker.ts `oneSolid`). */
  TopoDS_Shape oneSolid(const TopoDS_Shape& s, const std::function<Names()>& names = nullptr) {
    auto solids = unique(s, TopAbs_SOLID);
    if (solids.empty()) throw Error("Resulting shape is not a solid");
    if (solids.size() > 1) {
      // Which pieces are loose (Niulang 0240): all but the biggest, by a name on them, their size and place.
      struct Piece { TopoDS_Shape x; double v; V3 c; };
      std::vector<Piece> p;
      for (const auto& x : solids) { const GProp_GProps g = gp(x, 'v'); p.push_back({x, std::fabs(g.Mass()), xyz(g.CentreOfMass())}); }
      size_t big = 0;
      for (size_t i = 1; i < p.size(); i++) if (p[i].v > p[big].v) big = i;
      Shapes loose;
      std::vector<std::string> words;
      const Names nm = names ? names() : Names();
      for (size_t i = 0; i < p.size(); i++) {
        if (i == big) continue;
        loose.push_back(p[i].x);
        if (words.size() == 3) continue;
        const ShapeSet& fs = index(p[i].x, TopAbs_FACE);
        std::string n;
        for (auto it = nm.v.rbegin(); it != nm.v.rend() && n.empty(); ++it) for (const auto& f : it->second.faces) if (fs.has(f)) { n = it->first; break; }
        words.push_back(r3(p[i].v) + " mm³ at " + at3(p[i].c) + (n.empty() ? "" : " (with " + n + ")"));
      }
      std::string list;
      for (size_t i = 0; i < words.size(); i++) list += (i ? "; " : "") + words[i];
      if (loose.size() > 3) list += " and " + std::to_string(loose.size() - 3) + " more";
      throw LoosePieces("Result has multiple solids: " + std::to_string(solids.size()) + " separate pieces, but a body is one solid. Loose: " + list + ".", loose);
    }
    TopoDS_Solid solid = TopoDS::Solid(solids[0]);
    if (!BRepCheck_Analyzer(solid, true, false, false).IsValid()) throw Error("Resulting shape is invalid (BRepCheck): try a smaller size or other edges");
    return solid;
  }
  void load(std::string& o, const std::string& step) {
    TopoDS_Shape s = importStep(step);
    std::string id = keep(s);
    o += "{\"shape\":";
    qjson::str(o, id);
    o += ",\"props\":";
    props(o, s);
    o += '}';
  }

  // ── tessellate (occt-worker.ts `tessellate`, `meshOf`) ──
  void tessellate(std::string& o, const TopoDS_Shape& s, double lin, double ang, bool normals) { meshOf(o, s, lin, ang, normals); }
  void meshOf(std::string& o, const TopoDS_Shape& s, double lin, double ang, bool normals) {
    BRepMesh_IncrementalMesh(s, lin, false, ang, false);
    std::vector<double> position, normal;
    std::vector<int> idx;
    std::vector<std::pair<int, int>> faces;
    for (TopExp_Explorer ex(s, TopAbs_FACE, TopAbs_SHAPE); ex.More(); ex.Next()) {
      const TopoDS_Face& face = TopoDS::Face(ex.Current());
      TopLoc_Location loc;
      const occ::handle<Poly_Triangulation>& tr = BRep_Tool::Triangulation(face, loc);
      if (tr.IsNull()) continue;
      const int base = static_cast<int>(position.size() / 3);
      const gp_Trsf trsf = loc.Transformation();
      for (int i = 1; i <= tr->NbNodes(); i++) {
        gp_Pnt p = tr->Node(i).Transformed(trsf);
        position.push_back(p.X());
        position.push_back(p.Y());
        position.push_back(p.Z());
      }
      const bool rev = face.Orientation() == TopAbs_REVERSED;
      if (normals) {
        // Nodal normals from the face's surface, turned with the face's location and flipped for a reversed face.
        BRepLib_ToolTriangulatedShape::ComputeNormals(face, tr);
        const double k = rev ? -1 : 1;
        for (int i = 1; i <= tr->NbNodes(); i++) {
          gp_Dir n = tr->Normal(i).Transformed(trsf);
          normal.push_back(k * n.X());
          normal.push_back(k * n.Y());
          normal.push_back(k * n.Z());
        }
      }
      const int first = static_cast<int>(idx.size() / 3);
      for (int i = 1; i <= tr->NbTriangles(); i++) {
        const Poly_Triangle& T = tr->Triangle(i);
        int p = T.Value(1) - 1 + base, q = T.Value(2) - 1 + base, r = T.Value(3) - 1 + base;
        idx.push_back(p);
        if (rev) { idx.push_back(r); idx.push_back(q); }
        else { idx.push_back(q); idx.push_back(r); }
      }
      faces.emplace_back(first, static_cast<int>(idx.size() / 3) - 1);
    }
    o.reserve(o.size() + position.size() * 20 + idx.size() * 7 + normal.size() * 20 + faces.size() * 30);
    o += "{\"position\":[";
    for (size_t i = 0; i < position.size(); i++) { if (i) o += ','; qjson::num(o, position[i]); }
    o += "],\"index\":[";
    for (size_t i = 0; i < idx.size(); i++) { if (i) o += ','; qjson::num(o, idx[i]); }
    o += "],\"faces\":[";
    for (size_t i = 0; i < faces.size(); i++) {
      if (i) o += ',';
      o += "{\"first\":";
      qjson::num(o, faces[i].first);
      o += ",\"last\":";
      qjson::num(o, faces[i].second);
      o += '}';
    }
    o += ']';
    if (normals) {
      o += ",\"normal\":[";
      for (size_t i = 0; i < normal.size(); i++) { if (i) o += ','; qjson::num(o, normal[i]); }
      o += ']';
    }
    o += '}';
  }

  // ── mass (occt-worker.ts `mass`: the same moments about the same axes, so the same rounding) ──
  void mass(std::string& o, const TopoDS_Shape& s) {
    GProp_GProps p;
    BRepGProp::VolumeProperties(s, p, false, false, false);
    const gp_Pnt c = p.CentreOfMass();
    auto at = [&](double x, double y, double z) {
      const double l = jshypot({x, y, z});
      return p.MomentOfInertia(gp_Ax1(c, gp_Dir(x / l, y / l, z / l)));
    };
    const double xx = at(1, 0, 0), yy = at(0, 1, 0), zz = at(0, 0, 1);
    const double xy = at(1, 1, 0) - (xx + yy) / 2, xz = at(1, 0, 1) - (xx + zz) / 2, yz = at(0, 1, 1) - (yy + zz) / 2;
    auto r = [&](double x) {  // +x.toPrecision(12)
      char buf[64];
      std::snprintf(buf, sizeof buf, "%.11e", x);
      qjson::num(o, std::strtod(buf, nullptr));
    };
    o += "{\"volume\":"; r(p.Mass());
    o += ",\"area\":"; r(gprops(s, 'a'));
    o += ",\"centre\":["; r(c.X()); o += ','; r(c.Y()); o += ','; r(c.Z());
    o += "],\"inertia\":[["; r(xx); o += ','; r(xy); o += ','; r(xz);
    o += "],["; r(xy); o += ','; r(yy); o += ','; r(yz);
    o += "],["; r(xz); o += ','; r(yz); o += ','; r(zz);
    o += "]]}";
  }

  // ── exportStep, overlap (occt-worker.ts `exportStep`, `placed`, `box`, `overlap`) ──

  /** A held shape where `t` puts it: a new location on the same geometry (BRepBuilderAPI_Transform, theCopyGeom false). */
  TopoDS_Shape placed(const qjson::Value& p) {
    const TopoDS_Shape s = shape(strOf(p, "shape", "undefined"));
    const qjson::Value* t = p.get("transform");
    if (!t || t->kind != qjson::Value::Object) return s;
    const qjson::Value* rot = t->get("rotate");
    const qjson::Value* tr = t->get("translate");
    const double x = rot->a.at(0).n, y = rot->a.at(1).n, z = rot->a.at(2).n, w = rot->a.at(3).n;
    double n = jshypot({x, y, z, w});
    if (n == 0 || std::isnan(n)) n = 1;
    const double qx = x / n, qy = y / n, qz = z / n, qw = w / n;
    const double tx = tr->a.at(0).n, ty = tr->a.at(1).n, tz = tr->a.at(2).n;
    // The quaternion's rotation matrix, then the translation (format.ts: rotate first, then translate).
    gp_Trsf T;
    T.SetValues(1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw), 2 * (qx * qz + qy * qw), tx,
                2 * (qx * qy + qz * qw), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw), ty,
                2 * (qx * qz - qy * qw), 2 * (qy * qz + qx * qw), 1 - 2 * (qx * qx + qy * qy), tz);
    return BRepBuilderAPI_Transform(s, T, false, false).Shape();
  }
  std::pair<V3, V3> box(const TopoDS_Shape& s) {
    Bnd_Box b;
    BRepBndLib::Add(s, b, false);
    return {xyz(b.CornerMin()), xyz(b.CornerMax())};
  }
  void exportStep(std::string& o, const qjson::Value& params) {
    STEPControl_Writer w;
    const IFSelect_ReturnStatus st = w.Transfer(placed(params), STEPControl_AsIs, true, Message_ProgressRange());
    if (st != IFSelect_RetDone) throw Error("STEP export: the shape couldn't be transferred");
    std::ostringstream out;
    if (!w.WriteStream(out)) throw Error("STEP export: the shape couldn't be written");
    o += "{\"step\":";
    qjson::str(o, out.str());
    o += '}';
  }
  void overlap(std::string& o, const qjson::Value& params) {
    using clock = std::chrono::steady_clock;
    const auto t0 = clock::now();
    auto msSince = [](clock::time_point a) { return fixed(std::chrono::duration<double, std::milli>(clock::now() - a).count(), 3); };
    const double nearD = num(params, "near", 1);
    const bool mesh = boolOf(params, "mesh");
    o += "{\"pairs\":[";
    if (const qjson::Value* pairs = params.get("pairs"); pairs && pairs->kind == qjson::Value::Array) {
      for (size_t k = 0; k < pairs->a.size(); k++) {
        const qjson::Value& p = pairs->a[k];
        if (k) o += ',';
        const auto t1 = clock::now();
        const TopoDS_Shape A = placed(*p.get("a")), B = placed(*p.get("b"));
        const auto [a0, a1] = box(A);
        const auto [b0, b1] = box(B);
        double apart = 0;
        for (int i = 0; i < 3; i++) apart = std::max(apart, std::max(b0[i] - a1[i], a0[i] - b1[i]));
        if (apart > nearD) {
          o += "{\"volume\":0,\"area\":0,\"apart\":";
          qjson::num(o, r9(apart));
          o += ",\"ms\":";
          qjson::num(o, msSince(t1));
          o += '}';
          continue;
        }
        BRepAlgoAPI_Common op(A, B, Message_ProgressRange());
        if (!op.IsDone()) throw Error("the overlap couldn't be computed (BRepAlgoAPI_Common failed)");
        const TopoDS_Shape C = op.Shape();
        const double volume = gprops(C, 'v');
        if (volume > 1e-9) {
          const double area = gprops(C, 'a');
          const auto [c0, c1] = box(C);
          o += "{\"volume\":";
          qjson::num(o, r9(volume));
          o += ",\"area\":";
          qjson::num(o, r9(area));
          o += ",\"bbox\":[";
          vec(o, rv(c0));
          o += ',';
          vec(o, rv(c1));
          o += "],\"distance\":0";
          if (mesh) { o += ",\"mesh\":"; meshOf(o, C, 0.05, 0.3, false); }
          o += ",\"ms\":";
          qjson::num(o, msSince(t1));
          o += '}';
          continue;
        }
        BRepExtrema_DistShapeShape d(A, B);
        if (!d.IsDone()) throw Error("the distance couldn't be computed (BRepExtrema_DistShapeShape failed)");
        o += "{\"volume\":0,\"area\":0,\"distance\":";
        qjson::num(o, r9(d.Value()));
        o += ",\"ms\":";
        qjson::num(o, msSince(t1));
        o += '}';
      }
    }
    o += "],\"ms\":";
    qjson::num(o, msSince(t0));
    o += '}';
  }

  // ── release ──
  int release(const qjson::Value* ids) {
    int n = 0;
    if (!ids || ids->kind != qjson::Value::Array) return 0;
    for (const auto& v : ids->a)
      if (v.isString() && shapes.erase(v.s)) n++;
    return n;
  }

  // ── faces and names (occt-worker.ts `describe`, `geometryOfFaces`, `list`, `remap`, `edgesOf`, `polyline`) ──

  /** The face's fingerprint and the geometry a ref on it stands for, exact from its surface. */
  Desc describe(const TopoDS_Shape& face) {
    GProp_GProps p = gp(face, 'a');
    const V3 centroid = xyz(p.CentreOfMass());
    const double area = p.Mass();
    BRepAdaptor_Surface ad(TopoDS::Face(face), true);
    const GeomAbs_SurfaceType t = ad.GetType();
    const bool reversed = face.Orientation() == TopAbs_REVERSED;
    Desc d;
    d.area = r9(area);
    d.centroid = rv(centroid);
    if (t == GeomAbs_Plane) {
      const gp_Ax3 pos = ad.Plane().Position();
      V3 n = xyz(pos.Direction());
      if (reversed == pos.Direct()) n = {-n[0], -n[1], -n[2]};
      d.surface = "plane";
      d.normal = rv(n);
      d.gtype = "plane";
      d.gorigin = rv(centroid);
      d.gdir = rv(n);
      return d;
    }
    if (t == GeomAbs_Cylinder) {
      const gp_Cylinder cyl = ad.Cylinder();
      const V3 axis = xyz(cyl.Axis().Direction());
      const V3 loc = xyz(cyl.Axis().Location());
      const double radius = cyl.Radius();
      // the axis point level with the centroid (so the ref's origin is in the middle of the face)
      const double k = (centroid[0] - loc[0]) * axis[0] + (centroid[1] - loc[1]) * axis[1] + (centroid[2] - loc[2]) * axis[2];
      const V3 origin = {loc[0] + k * axis[0], loc[1] + k * axis[1], loc[2] + k * axis[2]};
      d.surface = "cylinder";
      d.axis = rv(axis);
      d.radius = r9(radius);
      d.gtype = "axis";
      d.gorigin = rv(origin);
      d.gdir = rv(axis);
      return d;
    }
    d.surface = "other";
    d.gtype = "faces";
    return d;
  }

  /** Where several faces of one name stand: one plane or one axis when they agree, else just faces. */
  std::pair<std::vector<Desc>, Desc> geometryOfFaces(const Shapes& fs) {
    std::vector<Desc> d;
    for (const auto& f : fs) d.push_back(describe(f));
    if (d.size() == 1) return {d, d[0]};
    size_t big = 0;
    for (size_t i = 1; i < d.size(); i++) if (d[i].area > d[big].area) big = i;
    const Desc& g = d[big];
    bool same = true;
    for (const auto& x : d) {
      bool ok = x.gtype == g.gtype;
      if (ok && g.gtype == "plane") {
        for (int i = 0; i < 3; i++) if (!(std::fabs(x.gdir[i] - g.gdir[i]) < 1e-6)) ok = false;
        double s = 0;
        for (int i = 0; i < 3; i++) s = s + (x.gorigin[i] - g.gorigin[i]) * g.gdir[i];
        if (!(std::fabs(s) < 1e-6)) ok = false;
      } else if (ok && g.gtype == "axis") ok = std::fabs(x.radius - g.radius) < 1e-6;
      else ok = false;
      if (!ok) { same = false; break; }
    }
    Desc geo = g;
    if (!same) { geo = Desc(); geo.gtype = "faces"; }
    return {d, geo};
  }

  static Shapes list(const NCollection_List<TopoDS_Shape>& l) { return Shapes(l.begin(), l.end()); }

  /** Follow every name through one operation's history (Modified, IsDeleted) onto the faces of `result` (D0032). */
  Names remap(BRepBuilderAPI_MakeShape* h, const Names& names, const TopoDS_Shape& result) {
    const ShapeSet& faces = index(result, TopAbs_FACE);
    Names out;
    ShapeSet seen;
    std::vector<Shapes> answers;
    auto follow = [&](const TopoDS_Shape& f) -> Shapes {
      const int i = seen.indexOf(f);
      if (i >= 0) return answers[static_cast<size_t>(i)];
      Shapes got;
      if (!h || !h->IsDeleted(f)) {
        Shapes mods = h ? list(h->Modified(f)) : Shapes();
        // A draft answers a tilted face in Generated, its neighbours in Modified (occt-worker.ts `drafted`).
        if (mods.empty() && dynamic_cast<BRepOffsetAPI_DraftAngle*>(h)) mods = list(h->Generated(f));
        if (mods.empty()) mods.push_back(f);
        for (const auto& m : mods) if (const TopoDS_Shape* x = faces.get(m)) got.push_back(*x);
      }
      seen.add(f);
      answers.push_back(got);
      return got;
    };
    for (const auto& [n, v] : names.v) {
      ShapeSet nx;
      for (const auto& f : v.faces) for (const auto& x : follow(f)) nx.add(x);
      out.set(n, Name{v.feature, nx.list()});
    }
    return out;
  }

  /** The edges an edge pick stands for on the current solid (D0032). Unknown or faceless refs: FreeCAD's "Invalid edge link". */
  struct Picked {
    Shapes edges;
    std::function<TopoDS_Shape(const TopoDS_Shape&, bool)> faceOf;
  };
  Picked edgesOf(const qjson::Value& pick, const Names& names, const TopoDS_Shape& solid) {
    auto facesOf = [&](const std::string& ref) -> const Shapes& {
      const Name* n = names.get(ref);
      if (!n || n->faces.empty()) throw Error("Invalid edge link: " + ref + " (no face of the body has that name now)");
      return n->faces;
    };
    const Shapes allFaces = unique(solid, TopAbs_FACE);
    auto edgesOfFace = [this](const TopoDS_Shape& f) -> const ShapeSet& { return index(f, TopAbs_EDGE); };
    // Which faces each edge bounds, in the solid's face order (TopExp::MapShapesAndAncestors), built once (D0113).
    auto anc = std::make_shared<std::optional<std::pair<ShapeSet, std::vector<Shapes>>>>();
    auto edgeFaces = [this, anc, allFaces, edgesOfFace](const TopoDS_Shape& e) -> Shapes {
      if (!*anc) {
        std::pair<ShapeSet, std::vector<Shapes>> a;
        for (const auto& f : allFaces) {
          const ShapeSet& es = edgesOfFace(f);
          for (int k = 0; k < es.size(); k++) {
            const TopoDS_Shape& x = es.at(k);
            if (a.first.add(x)) a.second.emplace_back();
            a.second[static_cast<size_t>(a.first.indexOf(x))].push_back(f);
          }
        }
        *anc = std::move(a);
      }
      const int i = (*anc)->first.indexOf(e);
      return i < 0 ? Shapes() : (*anc)->second[static_cast<size_t>(i)];
    };
    Picked out;
    if (const qjson::Value* between = pick.get("between")) {
      const std::string r0 = between->a.at(0).s, r1 = between->a.at(1).s;
      const Shapes A = facesOf(r0), B = facesOf(r1);
      ShapeSet edges;
      for (const auto& fa : A) {
        const ShapeSet& es = edgesOfFace(fa);
        for (int k = 0; k < es.size(); k++) {
          const TopoDS_Shape& e = es.at(k);
          for (const auto& fb : B) if (edgesOfFace(fb).has(e)) { edges.add(e); break; }
        }
      }
      if (!edges.size()) throw Error("no edge between " + r0 + " and " + r1 + ": their faces don't meet");
      out.edges = edges.list();
      out.faceOf = [A, B, edgesOfFace](const TopoDS_Shape& e, bool flip) -> TopoDS_Shape {
        for (const auto& f : flip ? B : A) if (edgesOfFace(f).has(e)) return f;
        return TopoDS_Shape();
      };
      return out;
    }
    const Shapes A = facesOf(strOf(pick, "of"));
    ShapeSet edges;
    // FreeCAD's DressUp::getContinuousEdges keeps edges with exactly two faces (sharp ones); the continuity test isn't matched (D0032).
    for (const auto& fa : A) {
      const ShapeSet& es = edgesOfFace(fa);
      for (int k = 0; k < es.size(); k++) {
        const TopoDS_Shape& e = es.at(k);
        if (!edges.has(e) && edgeFaces(e).size() == 2) edges.add(e);
      }
    }
    out.edges = edges.list();
    out.faceOf = [A, edgesOfFace, edgeFaces](const TopoDS_Shape& e, bool flip) -> TopoDS_Shape {
      TopoDS_Shape own;
      for (const auto& f : A) if (edgesOfFace(f).has(e)) { own = f; break; }
      if (!flip) return own;
      for (const auto& f : edgeFaces(e)) {
        bool inA = false;
        for (const auto& a : A) if (a.IsSame(f)) { inA = true; break; }
        if (!inA) return f;
      }
      return own;
    };
    return out;
  }

  /** An edge as a polyline (for drawing a failed feature's edges). */
  std::vector<V3> polyline(const TopoDS_Shape& e, int n = 16) {
    BRepAdaptor_Curve c(TopoDS::Edge(e));
    const double t0 = c.FirstParameter(), t1 = c.LastParameter();
    std::vector<V3> out;
    for (int i = 0; i <= n; i++) {
      V3 p = xyz(c.Value(t0 + ((t1 - t0) * i) / n));
      out.push_back({fixed(p[0], 4), fixed(p[1], 4), fixed(p[2], 4)});
    }
    return out;
  }
  std::string failedEdgesJson(const std::string& feature, const Shapes& edges) {
    std::string o = "{\"feature\":";
    qjson::str(o, feature);
    o += ",\"lines\":[";
    for (size_t i = 0; i < edges.size(); i++) {
      if (i) o += ',';
      o += '[';
      auto pl = polyline(edges[i]);
      for (size_t k = 0; k < pl.size(); k++) { if (k) o += ','; vec(o, pl[k]); }
      o += ']';
    }
    o += "]}";
    return o;
  }

  // ── sketches (occt-worker.ts `edgeOf`, `elementLen`, `elementCentroid`, `profileFace`) ──
  static V3 at(const PSketch& sk, const V3& base, double shift) {
    return {base[0] + shift * sk.n[0], base[1] + shift * sk.n[1], base[2] + shift * sk.n[2]};
  }
  /** One sketch element as an OCCT edge on the plane shifted `shift` mm along its normal. */
  TopoDS_Edge edgeOf(const PSketch& sk, const PElem& e, double shift) {
    if (e.type == "line") return BRepBuilderAPI_MakeEdge(pnt(at(sk, e.from, shift)), pnt(at(sk, e.to, shift))).Edge();
    if (e.type == "arc") {
      occ::handle<Geom_TrimmedCurve> arc = GC_MakeArcOfCircle(pnt(at(sk, e.from, shift)), pnt(at(sk, e.mid, shift)), pnt(at(sk, e.to, shift))).Value();
      return BRepBuilderAPI_MakeEdge(arc).Edge();
    }
    if (e.type == "spline") {
      // Niulang D0153: the clamped uniform B-spline its control points, knots and multiplicities make (Geom_BSplineCurve).
      NCollection_Array1<gp_Pnt> P(1, static_cast<int>(e.ctrl.size()));
      NCollection_Array1<double> K(1, static_cast<int>(e.knots.size()));
      NCollection_Array1<int> M(1, static_cast<int>(e.mults.size()));
      for (size_t i = 0; i < e.ctrl.size(); i++) P.SetValue(P.Lower() + static_cast<int>(i), pnt(at(sk, e.ctrl[i], shift)));
      for (size_t i = 0; i < e.knots.size(); i++) K.SetValue(K.Lower() + static_cast<int>(i), e.knots[i]);
      for (size_t i = 0; i < e.mults.size(); i++) M.SetValue(M.Lower() + static_cast<int>(i), e.mults[i]);
      occ::handle<Geom_BSplineCurve> c = new Geom_BSplineCurve(P, K, M, e.degree, false);
      return BRepBuilderAPI_MakeEdge(c).Edge();
    }
    if (e.type == "ellipse") {
      gp_Ax2 ax(pnt(at(sk, e.center, shift)), dir(sk.n), dir(e.xd));
      return BRepBuilderAPI_MakeEdge(gp_Elips(ax, e.major, e.minor)).Edge();
    }
    gp_Ax2 ax(pnt(at(sk, e.center, shift)), dir(sk.n), dir(sk.x));
    return BRepBuilderAPI_MakeEdge(gp_Circ(ax, e.radius)).Edge();
  }
  double elementLen(const PSketch& sk, const PElem& e, double shift) {
    return e.type == "ellipse" || e.type == "spline" ? gprops(edgeOf(sk, e, shift), 'l') : e.length.value_or(NAN);
  }
  V3 elementCentroid(const PSketch& sk, const PElem& e, double shift) {
    if (e.type == "ellipse" || e.type == "spline") return xyz(gp(edgeOf(sk, e, shift), 'l').CentreOfMass());
    return at(sk, e.centroid, shift);
  }

  /** The sketch's regions as faces on its plane moved `shift` along its normal (one face per region, holes in them). */
  std::pair<TopoDS_Shape, Shapes> profileFace(const PSketch& sk, double shift) {
    sk.profiled();
    if (sk.regions.empty()) throw Error("Creating a face from sketch failed");
    sk.framed();
    auto wireOf = [&](const PLoop& loop) {
      BRepBuilderAPI_MakeWire mw;
      for (const auto& [i, reversed] : loop.steps) {
        TopoDS_Edge edge = edgeOf(sk, sk.el.at(static_cast<size_t>(i)), shift);
        if (reversed) edge = TopoDS::Edge(edge.Reversed());
        mw.Add(edge);
      }
      if (!mw.IsDone()) {
        std::string ids;
        for (size_t k = 0; k < loop.steps.size(); k++) ids += (k ? ", " : "") + sk.el.at(static_cast<size_t>(loop.steps[k].first)).id;
        throw Error("couldn't join the loop " + ids + " into a wire");
      }
      return mw.Wire();
    };
    const V3 origin = {sk.origin[0] + shift * sk.n[0], sk.origin[1] + shift * sk.n[1], sk.origin[2] + shift * sk.n[2]};
    const gp_Pln pln(gp_Ax3(pnt(origin), dir(sk.n), dir(sk.x)));
    Shapes regionFaces;
    for (const auto& region : sk.regions) {
      BRepBuilderAPI_MakeFace mf(pln, wireOf(region.outer), true);
      for (const auto& h : region.holes) mf.Add(wireOf(h));
      if (!mf.IsDone()) throw Error("Creating a face from sketch failed");
      regionFaces.push_back(mf.Face());
    }
    TopoDS_Shape face = regionFaces[0];
    if (regionFaces.size() > 1) {
      TopoDS_Compound comp;
      BRep_Builder bb;
      bb.MakeCompound(comp);
      for (const auto& rf : regionFaces) bb.Add(comp, rf);
      face = comp;
    }
    return {face, regionFaces};
  }

  /** @niulang/core padExtent. */
  static std::pair<double, double> padExtent(double L, std::optional<double> L2o, const std::string& side) {
    const double L2 = L2o.value_or(0);
    if (!std::isfinite(L) || (side == "two-sides" && !std::isfinite(L2))) throw Error("pad length must be a number");
    double a, b;
    if (side == "symmetric") { a = -L / 2; b = L / 2; }
    else if (side == "two-sides") { a = -L2; b = L; }
    else { a = 0; b = L; }
    if (std::fabs(b - a) < 1e-7) throw Error("Cannot create a pad with a total length of zero.");
    return a <= b ? std::make_pair(a, b) : std::make_pair(b, a);
  }

  /** Which sketch element an edge of a profile face came from (by centroid and length, occt-worker.ts `prism`, `revolve`). */
  struct ElementAt {
    std::string id;
    V3 at;
    double length, slack;
  };
  std::vector<ElementAt> elementsAt(const PSketch& sk, double shift) {
    std::vector<ElementAt> out;
    for (const auto& e : sk.el) out.push_back({e.id, elementCentroid(sk, e, shift), elementLen(sk, e, shift), e.slack});
    return out;
  }
  std::string elementOfEdge(const std::vector<ElementAt>& centroids, const TopoDS_Shape& edge, std::set<std::string>& seen) {
    GProp_GProps g = gp(edge, 'l');
    const V3 c = xyz(g.CentreOfMass());
    const double l = g.Mass();
    int best = -1;
    double bd = 0;
    for (size_t i = 0; i < centroids.size(); i++) {
      const auto& x = centroids[i];
      const double d = std::max(0.0, jshypot({x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.length - l}) - x.slack);
      if (best < 0 || d < bd) { best = static_cast<int>(i); bd = d; }
    }
    if (best < 0 || bd > 1e-4 || seen.count(centroids[static_cast<size_t>(best)].id)) {
      const std::string nearest = best < 0 ? "undefined" : centroids[static_cast<size_t>(best)].id;
      throw Error("couldn't tell which sketch element an edge of the face came from (nearest " + nearest + ", " + (best < 0 ? std::string("undefined") : fixedText(bd, 6)) + " mm)");
    }
    seen.insert(centroids[static_cast<size_t>(best)].id);
    return centroids[static_cast<size_t>(best)].id;
  }

  /**
   * The prism of a pad or a pocket, with its faces named from history (occt-worker.ts `prism`; Niulang D0030, D0093).
   * `sign` +1 pad, −1 pocket; `length` the first length (a pocket through all passes its computed one).
   */
  PrismOut prism(const PSketch& sk, std::optional<double> length2, const std::string& sideType, bool reversedP, int sign, double length,
                 const std::string& zeroWords = "Cannot create a pad with a total length of zero.") {
    sk.profiled();
    if (sk.regions.empty()) throw Error("Creating a face from sketch failed");
    double a, b;
    try {
      std::tie(a, b) = padExtent(length, length2, sideType);
    } catch (const Error& e) {
      std::string m = e.what();
      const std::string z = "Cannot create a pad with a total length of zero.";
      if (auto p = m.find(z); p != std::string::npos) m.replace(p, z.size(), zeroWords);
      throw Error(m);
    }
    sk.framed();
    const int s = sign * (reversedP ? -1 : 1);
    PrismOut out;
    out.direction = {s * sk.n[0], s * sk.n[1], s * sk.n[2]};
    // The profile is built on the plane moved to the first cap: `a` along the feature's direction.
    const double shift = s * a;
    auto [face, regionFaces] = profileFace(sk, shift);
    const double len = b - a;
    gp_Vec v(out.direction[0] * len, out.direction[1] * len, out.direction[2] * len);
    BRepPrimAPI_MakePrism pr(face, v, false, true);
    pr.Build(Message_ProgressRange());
    if (!pr.IsDone()) throw Error("FeatureExtrusion: Length: Could not extrude the sketch!");
    TopoDS_Shape solid = pr.Shape();
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    // Names from history (Niulang D0030): the caps are the prism's first and last shapes; each side is what one edge
    // of the face generated (found by where it is: joining edges into a wire may give new edges).
    const ShapeSet& faces = index(solid, TopAbs_FACE);
    auto cap = [&](const TopoDS_Shape& h, const char* role) {
      Shapes xs;
      for (const auto& f : unique(h, TopAbs_FACE)) if (const TopoDS_Shape* x = faces.get(f)) xs.push_back(*x);
      for (const auto& x : xs) out.faces.push_back({role, "", describe(x)});
      if (!xs.empty()) out.named.push_back({role, "", xs});
    };
    cap(pr.FirstShape(), "start");
    cap(pr.LastShape(), "end");
    // By centroid and length: concentric circles (a washer, a ring with an island) share a centroid.
    const auto centroids = elementsAt(sk, shift);
    std::set<std::string> seen;
    for (const auto& edge : unique(face, TopAbs_EDGE)) {
      const std::string id = elementOfEdge(centroids, edge, seen);
      const NCollection_List<TopoDS_Shape>& gen = pr.Generated(TopoDS::Edge(edge));  // a prism of a face sweeps each edge into one face
      if (gen.Size() < 1) continue;
      if (const TopoDS_Shape* sideFace = faces.get(gen.First())) {
        out.faces.push_back({"side", id, describe(*sideFace)});
        out.named.push_back({"side", id, {*sideFace}});
      }
    }
    out.solid = solid;
    out.face = face;
    out.a = a;
    out.b = b;
    out.regions = regionFaces.size();
    return out;
  }


  /**
   * A revolve or groove (occt-worker.ts `revolve`; Niulang D0143): the sketch's regions turned about the axis, names from
   * history: the start and end faces (none on a full turn), and each sketch element's swept face.
   */
  struct RevolveOut {
    TopoDS_Shape solid;
    std::vector<Named> named;
    size_t regions = 0;
  };
  RevolveOut revolve(const PSketch& sk, const qjson::Value& st) {
    auto [face, regionFaces] = profileFace(sk, 0);
    const double angle = num(st, "angle");
    const std::optional<double> angle2 = optNum(st, "angle2");
    const std::string side = strOf(st, "sideType");
    double total = angle, start = 0;
    if (side == "symmetric") start = -angle / 2;
    else if (side == "two-sides") { total = angle + angle2.value_or(0); start = -angle2.value_or(0); }
    if (!(total > 0)) throw Error("Revolve angle must be greater than zero");
    if (total > 360 + 1e-9) throw Error("Angle of revolution too large");
    const double sg = boolOf(st, "reversed") ? -1 : 1;
    const qjson::Value* axis = st.get("axis");
    if (!axis || axis->kind != qjson::Value::Object) throw Error("Cannot read properties of undefined (reading 'origin')");
    const V3 ad = v3(axis->get("dir"));
    const gp_Ax1 ax(pnt(v3(axis->get("origin"))), dir({sg * ad[0], sg * ad[1], sg * ad[2]}));
    TopoDS_Shape base = face;
    std::optional<BRepBuilderAPI_Transform> moved;
    if (start) {
      gp_Trsf tr;
      tr.SetRotation(ax, (start * M_PI) / 180);
      moved.emplace(face, tr, true, false);
      base = moved->Shape();
    }
    const bool full = std::fabs(total - 360) < 1e-9;
    BRepPrimAPI_MakeRevol mk(base, ax, (std::min(total, 360.0) * M_PI) / 180, true);
    mk.Build(Message_ProgressRange());
    if (!mk.IsDone()) throw Error("Could not revolve the sketch!");
    TopoDS_Shape solid = mk.Shape();
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    const ShapeSet& faces = index(solid, TopAbs_FACE);
    RevolveOut out;
    if (!full) {
      const std::pair<TopoDS_Shape, const char*> caps[] = {{mk.FirstShape(), "start"}, {mk.LastShape(), "end"}};
      for (const auto& [h, role] : caps) {
        Shapes xs;
        for (const auto& f : unique(h, TopAbs_FACE)) if (const TopoDS_Shape* x = faces.get(f)) xs.push_back(*x);
        if (!xs.empty()) out.named.push_back({role, "", xs});
      }
    }
    const auto centroids = elementsAt(sk, 0);
    std::set<std::string> seen;
    for (const auto& edge : unique(face, TopAbs_EDGE)) {
      const std::string id = elementOfEdge(centroids, edge, seen);
      const TopoDS_Shape e2 = moved ? moved->ModifiedShape(edge) : edge;
      Shapes gen;
      for (const auto& g : list(mk.Generated(TopoDS::Edge(e2)))) if (const TopoDS_Shape* x = faces.get(g)) gen.push_back(*x);
      if (!gen.empty()) out.named.push_back({"side", id, gen});  // an edge on the axis sweeps no face
    }
    out.solid = solid;
    out.regions = regionFaces.size();
    return out;
  }

  /** A pattern's places (occt-worker.ts `patternPlaces`; "curve" stays WebAssembly's: native-prep.ts). */
  std::vector<gp_Trsf> patternPlaces(const qjson::Value& st) {
    std::vector<gp_Trsf> out;
    const std::string pattern = strOf(st, "pattern");
    if (pattern == "table") {
      const qjson::Value* pos = st.get("positions");
      if (!pos || pos->kind != qjson::Value::Array || pos->a.empty()) throw Error("A table pattern needs at least one position (an offset from the original)");
      for (const auto& v : pos->a) {
        const V3 p = v3(&v);
        gp_Trsf tr;
        tr.SetTranslation(gp_Vec(p[0], p[1], p[2]));
        out.push_back(tr);
      }
      return out;
    }
    if (pattern == "curve") {
      // Niulang D0171: the moves and turns the host worked out (native-prep.ts, as occt-worker.ts does them).
      if (!has(st, "path")) throw Error("A pattern along a curve needs a path sketch");
      if (has(st, "curveError")) throw Error(strOf(st, "curveError"));
      const qjson::Value* c = st.get("curve");
      const V3 n = v3(c->get("n")), p0 = v3(c->get("p0"));
      for (const auto& m : c->get("moves")->a) {
        const V3 by = v3(m.get("by"));
        gp_Trsf move;
        move.SetTranslation(gp_Vec(by[0], by[1], by[2]));
        if (const qjson::Value* turn = m.get("turn"); turn && turn->isNumber()) {
          gp_Trsf rot;
          rot.SetRotation(gp_Ax1(pnt(p0), dir(n)), turn->n);
          out.push_back(move.Multiplied(rot));  // turned about the start, then moved
        } else out.push_back(move);
      }
      return out;
    }
    if (pattern == "mirror") {
      const qjson::Value* pl = st.get("plane");
      if (!pl || pl->kind != qjson::Value::Object) throw Error("A mirror needs a plane");
      gp_Trsf tr;
      tr.SetMirror(gp_Ax2(pnt(v3(pl->get("origin"))), dir(v3(pl->get("normal")))));
      return {tr};
    }
    const double n = num(st, "occurrences");
    if (n < 2) return out;
    if (pattern == "linear") {
      if (!has(st, "direction")) throw Error("A linear pattern needs a direction");
      const V3 d = v3(st.get("direction"));
      const double l = jshypot({d[0], d[1], d[2]});
      if (!(l > 0)) throw Error("A linear pattern's direction has no length");
      const double step = num(st, "length", 10) / (n - 1);
      for (int k = 1; k < n; k++) {
        gp_Trsf tr;
        tr.SetTranslation(gp_Vec((d[0] / l) * step * k, (d[1] / l) * step * k, (d[2] / l) * step * k));
        out.push_back(tr);
      }
      return out;
    }
    const qjson::Value* axis = st.get("axis");
    if (!axis || axis->kind != qjson::Value::Object) throw Error("A polar pattern needs an axis");
    const double angle = num(st, "angle", 360);
    if (!(angle > 0 && angle <= 360)) throw Error("Angle must be between 0 and 360 degrees");
    const double step = std::fabs(angle - 360) < 1e-9 ? angle / n : angle / (n - 1);
    const gp_Ax1 ax(pnt(v3(axis->get("origin"))), dir(v3(axis->get("dir"))));
    for (int k = 1; k < n; k++) {
      gp_Trsf tr;
      tr.SetRotation(ax, (step * k * M_PI) / 180);
      out.push_back(tr);
    }
    return out;
  }

  /** Faces by ref id, for a draft or a shell (`the face … isn't on the body any more`). */
  Shapes facesOfRefs(const qjson::Value& st, const char* k, const Names& names) {
    Shapes out;
    if (const qjson::Value* fs = st.get(k))
      for (const auto& r : fs->a) {
        const Name* n = names.get(r.s);
        if (!n || n->faces.empty()) throw Error("the face " + r.s + " isn't on the body any more");
        out.insert(out.end(), n->faces.begin(), n->faces.end());
      }
    return out;
  }



  // ── How a pad or pocket ends and leans, picked axes and planes, whole bodies (occt-worker.ts, same names; Niulang 0240) ──

  /** What padSolid and padUpTo give: the solid and its faces' names. */
  struct Made {
    TopoDS_Shape solid;
    std::vector<Named> named;
    size_t regions = 0;
  };
  static std::string sideKey(const Named& n) { return n.role + " " + n.element; }
  /** Names keyed "role element" back to a list, those with no face left out (occt-worker.ts `sideNames`). */
  static std::vector<Named> sideNames(const Names& m) {
    std::vector<Named> out;
    for (const auto& [k, v] : m.v) {
      if (v.faces.empty()) continue;
      const size_t i = k.find(' ');
      out.push_back({k.substr(0, i), k.substr(i + 1), v.faces});
    }
    return out;
  }
  static Names keyed(const std::vector<Named>& named) {
    Names own;
    for (const auto& n : named) own.set(sideKey(n), Name{"", n.faces});
    return own;
  }

  /** A prism with its walls leaned (occt-worker.ts `leaned`). */
  Made leaned(const PSketch& sk, const PrismOut& pr, double len, double taper) {
    if (!sk.roomError.empty()) throw Error(sk.roomError);
    const double far = len * std::tan((taper * M_PI) / 180);
    const PSketch::Room& lim = far > 0 ? sk.roomOut : sk.roomIn;
    if (lim.has && std::fabs(far) > lim.offset - 1e-6)
      throw Error("the sides meet before the end: " + these(lim.elements) + " " + (lim.elements.size() == 1 ? "has" : "have") + " no room left at " + r3(len) + " mm with " + r3(taper) + "°. Less than " +
                  r3(std::fabs((std::atan(lim.offset / len) * 180) / M_PI)) + "° fits this length, or less than " + r3(lim.offset / std::fabs(std::tan((taper * M_PI) / 180))) + " mm this taper.");
    try {
      BRepOffsetAPI_DraftAngle mk(pr.solid);
      const gp_Pln pln(pnt(sk.origin), dir(sk.n));
      for (const auto& n : pr.named) {
        if (n.role != "side") continue;
        const bool hole = std::find(sk.holes.begin(), sk.holes.end(), n.element) != sk.holes.end();
        for (const auto& x : n.faces) {
          mk.Add(TopoDS::Face(x), dir(pr.direction), ((hole ? taper : -taper) * M_PI) / 180, pln, true);
          if (!mk.AddDone()) throw Error("the side of " + n.element + " can't lean");
        }
      }
      mk.Build(Message_ProgressRange());
      if (!mk.IsDone()) throw Error("not done");
      const TopoDS_Shape solid = mk.Shape();
      if (!BRepCheck_Analyzer(solid, true, false, false).IsValid()) throw Error("not valid");
      return {solid, sideNames(remap(&mk, keyed(pr.named), solid)), pr.regions};
    } catch (const std::exception& e) {
      const std::string m = e.what();
      if (m.rfind("the side of", 0) == 0) throw Error(m);
    } catch (...) {
    }
    throw Error("the walls can't lean " + r3(taper) + "° over " + r3(len) + " mm: they run into each other or don't close; try a smaller taper or a shorter length");
  }

  /** A pad's or pocket's solid: the plain prism, or tapered (occt-worker.ts `padSolid`). */
  Made padSolid(const PSketch& sk, const qjson::Value& st, double length, std::optional<double> length2, int sign, const std::string& zeroWords) {
    const std::string side = strOf(st, "sideType", "one-side");
    const bool rev = boolOf(st, "reversed");
    const double t1 = num(st, "taper", 0), t2 = side == "two-sides" ? num(st, "taper2", t1) : t1;
    if (!t1 && !t2) {
      PrismOut p = zeroWords.empty() ? prism(sk, length2, side, rev, sign, length) : prism(sk, length2, side, rev, sign, length, zeroWords);
      return {p.solid, p.named, p.regions};
    }
    for (const double x : {t1, t2}) if (!(std::fabs(x) < 90)) throw Error("the taper must be between -90° and 90° (it's " + jsNum(x) + "°)");
    double a, b;
    try {
      std::tie(a, b) = padExtent(length, length2, side);
    } catch (const Error& e) {
      throw Error(zeroWords.empty() ? std::string(e.what()) : zeroWords);
    }
    if (a > 0 || b < 0) throw Error("a tapered side leans from the sketch: the second length must go the other way (a positive number)");
    for (const auto& e : sk.el)
      if (e.type == "spline" || e.type == "ellipse")
        throw Error("the taper can't lean the side of " + e.id + ": it's " + (e.type == "spline" ? "a spline" : "an ellipse") + ", and only lines, arcs and circles can (draw it with arcs, or loft between two sketches)");
    auto half = [&](double len, bool back, double taper) -> Made {
      PrismOut pr = prism(sk, std::nullopt, "one-side", rev != back, sign, len);
      if (taper) return leaned(sk, pr, len, taper);
      return {pr.solid, pr.named, pr.regions};
    };
    std::vector<Named> out;
    auto role = [&](const std::vector<Named>& named, const char* from, const char* to) { for (const auto& n : named) if (n.role == from) out.push_back({to, n.element, n.faces}); };
    std::optional<Made> fwd, bwd;
    if (b > 0) fwd = half(b, false, t1);
    if (a < 0) bwd = half(-a, true, t2);
    if (!bwd) return *fwd;
    if (!fwd) {
      role(bwd->named, "end", "start");
      role(bwd->named, "start", "end");
      role(bwd->named, "side", "side");
      return {bwd->solid, out, bwd->regions};
    }
    BRepAlgoAPI_Fuse op(fwd->solid, bwd->solid, Message_ProgressRange());
    if (!op.IsDone()) throw Error("the two tapered sides couldn't be joined at the sketch");
    role(bwd->named, "end", "start");
    role(fwd->named, "end", "end");
    role(fwd->named, "side", "side");
    role(bwd->named, "side", "side");
    Names own;
    for (const auto& n : out) {
      Shapes fs;
      if (const Name* had = own.get(sideKey(n))) fs = had->faces;
      fs.insert(fs.end(), n.faces.begin(), n.faces.end());
      own.set(sideKey(n), Name{"", fs});
    }
    const TopoDS_Shape solid = op.Shape();
    return {solid, sideNames(remap(&op, own, solid)), fwd->regions};
  }

  /** A pad or pocket up to a chosen face or the next one (occt-worker.ts `padUpTo`). */
  Made padUpTo(const PSketch& sk, const qjson::Value& st, int sign, const TopoDS_Shape& cur, const Names& names) {
    const std::string word = sign == 1 ? "pad" : "pocket";
    const bool next = strOf(st, "type") == "to-next";
    const std::string to = next ? "to the next face" : "up to a face";
    const std::string upTo = strOf(st, "upTo");
    if (cur.IsNull()) throw Error("a " + word + " " + to + " needs a body to reach: give the first one a length");
    if (const std::string side = strOf(st, "sideType"); !side.empty() && side != "one-side") throw Error("a " + word + " " + to + " goes one way from the sketch: choose One side");
    if (num(st, "taper", 0) || num(st, "taper2", 0)) throw Error("a " + word + " " + to + " can't be tapered yet: give it a length, or draft its sides after");
    if (!next && upTo.empty()) throw Error("a " + word + " up to a face needs the face: pick one");
    const bool rev = boolOf(st, "reversed");
    const PrismOut probe = prism(sk, std::nullopt, "one-side", rev, sign, 1);
    Bnd_Box bx;
    BRepBndLib::Add(cur, bx, false);
    BRepBndLib::Add(probe.face, bx, false);
    bx.SetGap(0);
    const double len = 4 * std::sqrt(bx.SquareExtent());
    const PrismOut pr = prism(sk, std::nullopt, "one-side", rev, sign, len);
    const Names own = keyed(pr.named);
    std::unique_ptr<BRepAlgoAPI_BuilderAlgo> op;
    std::string missed;
    if (next) {
      if (sign == 1) op = std::make_unique<BRepAlgoAPI_Cut>(pr.solid, cur, Message_ProgressRange());
      else op = std::make_unique<BRepAlgoAPI_Common>(pr.solid, cur, Message_ProgressRange());
      missed = sign == 1 ? "part of the profile meets nothing that way: the next face must cover it all (reverse it, make the profile smaller, or give a length)" : "the material goes on past the end";
    } else {
      const Shapes faces = faceLinks({upTo}, names);
      const Desc g = geometryOfFaces(faces).second;
      const V3 d = pr.direction;
      TopoDS_Shape sheet;
      if (g.gtype == "plane") {
        const V3 n = g.gdir;
        if (std::fabs(n[0] * d[0] + n[1] * d[1] + n[2] * d[2]) < 1e-9) throw Error("the " + word + " runs alongside " + upTo + " and never meets it: pick a face across its way");
        const auto [u, v] = squareTo(n);
        const V3 lo = xyz(bx.CornerMin()), hi = xyz(bx.CornerMax());
        const V3 o = {(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2};
        const double off = (o[0] - g.gorigin[0]) * n[0] + (o[1] - g.gorigin[1]) * n[1] + (o[2] - g.gorigin[2]) * n[2];
        auto at = [&, u = u, v = v](double a, double b) {
          V3 q;
          for (size_t i = 0; i < 3; i++) q[i] = o[i] - off * n[i] + 4 * len * (a * u[i] + b * v[i]);
          return q;
        };
        sheet = polygonFace({at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)});
      } else if (g.gtype == "axis" && g.radius) {
        const V3 base = {g.gorigin[0] - 4 * len * g.gdir[0], g.gorigin[1] - 4 * len * g.gdir[1], g.gorigin[2] - 4 * len * g.gdir[2]};
        const TopoDS_Shape cyl = BRepPrimAPI_MakeCylinder(gp_Ax2(pnt(base), dir(g.gdir)), g.radius, 8 * len, 2 * M_PI).Shape();
        for (const auto& f : unique(cyl, TopAbs_FACE)) if (surfaceOf(f) == GeomAbs_Cylinder) { sheet = f; break; }
      } else if (faces.size() == 1) sheet = faces[0];
      else throw Error(upTo + " is " + std::to_string(faces.size()) + " faces now: pick one flat or round face");
      NCollection_List<TopoDS_Shape> args, tls;
      args.Append(pr.solid);
      tls.Append(sheet);
      auto sp = std::make_unique<BRepAlgoAPI_Splitter>();
      sp->SetArguments(args);
      sp->SetTools(tls);
      sp->Build(Message_ProgressRange());
      op = std::move(sp);
      missed = "it doesn't reach " + upTo + ": that face isn't in front of the whole profile that way (reverse it, or pick another face)";
    }
    if (!op->IsDone()) throw Error("the " + word + " couldn't be cut where it meets " + (next ? "the next face" : upTo));
    const TopoDS_Shape outS = op->Shape();
    const Names nm = remap(op.get(), own, outS);
    auto hasRole = [&](const TopoDS_Shape& x, const char* k) {
      const ShapeSet& fs = index(x, TopAbs_FACE);
      if (const Name* n = nm.get(k)) for (const auto& f : n->faces) if (fs.has(f)) return true;
      return false;
    };
    Shapes kept;
    for (const auto& x : unique(outS, TopAbs_SOLID)) if (hasRole(x, "start ")) kept.push_back(x);
    if (kept.empty()) throw Error(sign == 1 ? "there's no gap to fill: the sketch is already inside the body that way (reverse it)" : "there's no material at the sketch that way (reverse it, or give a length)");
    for (const auto& x : kept) if (hasRole(x, "end ")) throw Error(missed);
    TopoDS_Shape solid = kept[0];
    if (kept.size() > 1) {
      TopoDS_Compound comp;
      BRep_Builder bb;
      bb.MakeCompound(comp);
      for (const auto& x : kept) bb.Add(comp, x);
      solid = comp;
    }
    const ShapeSet all = index(solid, TopAbs_FACE);
    ShapeSet known;
    std::vector<Named> named;
    for (const auto& n : sideNames(nm)) {
      Shapes fs;
      for (const auto& f : n.faces) if (all.has(f)) fs.push_back(f);
      if (n.role == "end" || fs.empty()) continue;
      for (const auto& f : fs) known.add(f);
      named.push_back({n.role, n.element, fs});
    }
    Shapes ends;
    for (const auto& f : all.list()) if (!known.has(f)) ends.push_back(f);
    if (!ends.empty()) named.push_back({"end", "", ends});
    return {solid, named, pr.regions};
  }

  /** The body's faces by ref, each once ("Invalid face link", as a direct edit and occt-worker.ts `facesOfRefs` say it). */
  Shapes faceLinks(const std::vector<std::string>& refs, const Names& names) {
    Shapes picked;
    for (const auto& ref : refs) {
      const Name* n = names.get(ref);
      if (!n || n->faces.empty()) throw Error("Invalid face link: " + ref + " (no face of the body has that name now)");
      for (const auto& f : n->faces) {
        bool dup = false;
        for (const auto& x : picked) if (x.IsSame(f)) { dup = true; break; }
        if (!dup) picked.push_back(f);
      }
    }
    return picked;
  }

  static qjson::Value vecValue(const V3& v) {
    qjson::Value a;
    a.kind = qjson::Value::Array;
    for (const double x : v) { qjson::Value n; n.kind = qjson::Value::Number; n.n = x; a.a.push_back(n); }
    return a;
  }
  static void put(qjson::Value& o, const std::string& k, qjson::Value v) {
    if (!o.o.count(k)) o.keys.push_back(k);
    o.o[k] = std::move(v);
  }
  /** `{origin, dir | normal}` as a value, so a step can carry a picked axis or plane like a given one. */
  static qjson::Value frameValue(const std::pair<V3, V3>& f, const char* k) {
    qjson::Value o;
    o.kind = qjson::Value::Object;
    put(o, "origin", vecValue(f.first));
    put(o, k, vecValue(f.second));
    return o;
  }

  /** The plane of a picked flat face (occt-worker.ts `pickedPlane`). */
  std::pair<V3, V3> pickedPlane(const std::string& ref, const Names& names) {
    const Desc g = geometryOfFaces(faceLinks({ref}, names)).second;
    if (g.gtype != "plane") throw Error(ref + " isn't flat, so it gives no plane: pick a flat face");
    return {g.gorigin, g.gdir};
  }

  /** The axis of a picked round face or edge, else the given one (occt-worker.ts `pickedAxis`). */
  std::optional<std::pair<V3, V3>> pickedAxis(const qjson::Value& st, const Names& names, const TopoDS_Shape& cur) {
    const std::string ref = strOf(st, "axisRef");
    const qjson::Value* pick = st.get("axisEdge");
    if (pick && pick->kind != qjson::Value::Object) pick = nullptr;
    if (ref.empty() && !pick) {
      const qjson::Value* a = st.get("axis");
      if (!a || a->kind != qjson::Value::Object) return std::nullopt;
      return std::make_pair(v3(a->get("origin")), v3(a->get("dir")));
    }
    if (cur.IsNull()) throw Error("there is no body yet to take the axis from");
    if (!ref.empty()) {
      const Desc g = geometryOfFaces(faceLinks({ref}, names)).second;
      if (g.gtype != "axis") throw Error(ref + " isn't round, so it has no axis: pick a round face (a hole, a boss) or an edge");
      return std::make_pair(g.gorigin, g.gdir);
    }
    const Picked picked = edgesOf(*pick, names, cur);
    std::optional<std::pair<V3, V3>> out;
    for (const auto& e : picked.edges) {
      BRepAdaptor_Curve c(TopoDS::Edge(e));
      V3 origin, d;
      if (c.GetType() == GeomAbs_Line) {
        origin = xyz(c.Value(c.FirstParameter()));
        const V3 q = xyz(c.Value(c.LastParameter()));
        d = {q[0] - origin[0], q[1] - origin[1], q[2] - origin[2]};
      } else if (c.GetType() == GeomAbs_Circle) {
        const gp_Circ circ = c.Circle();
        origin = xyz(circ.Location());
        d = xyz(circ.Axis().Direction());
      } else throw Error("the picked edge is neither straight nor round, so it gives no axis");
      const double l = jshypot({d[0], d[1], d[2]});
      for (double& x : d) x = x / l;
      const double m = std::max({std::fabs(d[0]), std::fabs(d[1]), std::fabs(d[2])});
      for (const double x : V3(d)) if (std::fabs(x) > m - 1e-9) { if (x < 0) for (double& y : d) y = -y; break; }
      if (!out) out = std::make_pair(origin, d);
      else {
        const V3 v = {origin[0] - out->first[0], origin[1] - out->first[1], origin[2] - out->first[2]};
        const V3 od = out->second;
        const double along = v[0] * od[0] + v[1] * od[1] + v[2] * od[2];
        const double off = jshypot({v[0] - along * od[0], v[1] - along * od[1], v[2] - along * od[2]});
        if (off > 1e-6 || jshypot({d[0] - od[0], d[1] - od[1], d[2] - od[2]}) > 1e-6)
          throw Error("that pick is " + std::to_string(picked.edges.size()) + " edges with different axes: pick one edge");
      }
    }
    if (!out) throw Error("that pick has no edge to turn about");
    return out;
  }
  /** A turned feature's axis: given, or picked on the body (occt-worker.ts `axisOf`). */
  std::pair<V3, V3> axisOf(const qjson::Value& st, const Names& names, const TopoDS_Shape& cur) {
    const auto a = pickedAxis(st, names, cur);
    if (!a) throw Error("it needs an axis to turn about");
    return *a;
  }
  /** The step with its axis found (for `revolve` and `surfaceStep`, which read `axis`). */
  qjson::Value withAxis(const qjson::Value& st, const Names& names, const TopoDS_Shape& cur) {
    qjson::Value x = st;
    put(x, "axis", frameValue(axisOf(st, names, cur), "dir"));
    return x;
  }

  static bool isBodyOp(const std::string& op) { return op == "move-body" || op == "rotate-body" || op == "scale-body" || op == "mirror-body"; }
  /** The move of a whole-body direct edit (occt-worker.ts `bodyMove`). */
  gp_Trsf bodyMove(const qjson::Value& p, const Names& names, const TopoDS_Shape& cur) {
    const std::string op = strOf(p, "op");
    gp_Trsf tr;
    if (op == "move-body") { const V3 b = v3(p.get("by")); tr.SetTranslation(gp_Vec(b[0], b[1], b[2])); }
    else if (op == "rotate-body") {
      const auto ax = axisOf(p, names, cur);
      tr.SetRotation(gp_Ax1(pnt(ax.first), dir(ax.second)), (num(p, "angle") * M_PI) / 180);
    } else if (op == "scale-body") tr.SetScale(pnt(has(p, "about") ? v3(p.get("about")) : V3{0, 0, 0}), num(p, "factor"));
    else {
      const std::string ref = strOf(p, "planeRef");
      const qjson::Value* pl = p.get("plane");
      const std::pair<V3, V3> at = !ref.empty() ? pickedPlane(ref, names) : std::make_pair(v3(pl->get("origin")), v3(pl->get("normal")));
      tr.SetMirror(gp_Ax2(pnt(at.first), dir(at.second)));
    }
    return tr;
  }
  /** A shape moved by `tr`, and where each of its faces went (occt-worker.ts `movedWith`). */
  struct Moved {
    TopoDS_Shape shape;
    std::shared_ptr<BRepBuilderAPI_Transform> mt;
    ShapeSet faces;
    Shapes to(const Shapes& fs) const {
      Shapes out;
      for (const auto& f : fs) if (const TopoDS_Shape* x = faces.get(mt->ModifiedShape(f))) out.push_back(*x);
      return out;
    }
    Names to(const Names& names) const {
      Names out;
      for (const auto& [n, v] : names.v) out.set(n, Name{v.feature, to(v.faces)});
      return out;
    }
  };
  Moved movedWith(const TopoDS_Shape& s, const gp_Trsf& tr) {
    Moved m;
    m.mt = std::make_shared<BRepBuilderAPI_Transform>(s, tr, true, false);
    if (!m.mt->IsDone()) throw Error("the body couldn't be moved");
    m.shape = m.mt->Shape();
    if (count(m.shape, TopAbs_SOLID) && gprops(m.shape, 'v') < 0) m.shape = m.shape.Reversed();
    m.faces = index(m.shape, TopAbs_FACE);
    return m;
  }

  // ── Why it failed, by name (occt-worker.ts `faceLabel`, `edgeLabel`, `culprits`, `outline`; Niulang 0240) ──
  std::string faceLabel(const TopoDS_Shape& f, const Names& names) {
    for (const auto& [n, v] : names.v) for (const auto& x : v.faces) if (x.IsSame(f)) return n;
    return "the face at " + at3(xyz(gp(f, 'a').CentreOfMass()));
  }
  std::string edgeLabel(const TopoDS_Shape& e, const Names& names, const TopoDS_Shape& solid) {
    BRepAdaptor_Curve c(TopoDS::Edge(e));
    const std::string mid = at3(xyz(c.Value((c.FirstParameter() + c.LastParameter()) / 2)));
    std::vector<std::string> by;
    for (const auto& f : unique(solid, TopAbs_FACE)) if (index(f, TopAbs_EDGE).has(e)) by.push_back(faceLabel(f, names));
    if (by.size() == 2 && by[0] != by[1]) return "the edge between " + by[0] + " and " + by[1] + ", at " + mid;
    return !by.empty() ? "an edge of " + by[0] + ", at " + mid : "the edge at " + mid;
  }
  template <class T> struct Culprits {
    std::vector<T> bad;
    bool alone = false;
    double fits = 0, fails = 1;
  };
  template <class T> Culprits<T> culprits(const std::vector<T>& items, double asked, const std::function<bool(const std::vector<T>&, double)>& works) {
    Culprits<T> c;
    c.bad = items;
    c.alone = items.size() == 1;
    if (items.size() > 1 && items.size() <= 24) {
      std::vector<T> b;
      for (const auto& x : items) if (!works({x}, 1)) b.push_back(x);
      if (!b.empty()) { c.bad = b; c.alone = true; }
      else
        for (size_t k = 2; k <= items.size(); k++)
          if (!works(std::vector<T>(items.begin(), items.begin() + static_cast<long>(k)), 1)) { c.bad = {items[k - 1]}; break; }
    }
    int lo = 0, hi = 16;
    while (hi - lo > 1) {
      const int m = (lo + hi) >> 1;
      if (works(items, m / 16.0)) lo = m; else hi = m;
    }
    c.fits = lo / 16.0;
    c.fails = hi / 16.0;
    // Even a sixteenth too much: halved on down to about 0.01 of the size asked for.
    while (c.fits == 0 && c.fails > std::ldexp(1.0, -20) && (c.fails * std::fabs(asked)) / 2 >= 0.01) {
      if (works(items, c.fails / 2)) c.fits = c.fails / 2; else c.fails /= 2;
    }
    if (c.fits != 0 && lo == 0)
      for (int k = 0; k < 3; k++) { const double m = (c.fits + c.fails) / 2; if (works(items, m)) c.fits = m; else c.fails = m; }
    return c;
  }
  Shapes outline(const Shapes& fs) {
    Shapes out;
    for (const auto& f : fs) for (const auto& e : unique(f, TopAbs_EDGE)) if (out.size() < 200) out.push_back(e);
    return out;
  }

  // ── imported STEPs, unify, thicken, face fillets (occt-worker.ts `interior`, `distance`, `unify`, `seedNames`, …) ──

  int surfaceOf(const TopoDS_Shape& f) { return static_cast<int>(BRepAdaptor_Surface(TopoDS::Face(f), true).GetType()); }

  /** A point inside a face, on its surface: the centre of its mesh's biggest triangle, taken in (u, v). */
  V3 interior(const TopoDS_Shape& f) {
    const TopoDS_Face face = TopoDS::Face(f);
    BRepMesh_IncrementalMesh(face, 0.05, false, 0.2, false);
    TopLoc_Location loc;
    const occ::handle<Poly_Triangulation>& tr = BRep_Tool::Triangulation(face, loc);
    if (tr.IsNull() || tr->NbTriangles() < 1) return xyz(gp(f, 'a').CentreOfMass());
    int best = 1;
    double area = -1;
    auto P = [&](int i) { return xyz(tr->Node(i)); };
    for (int i = 1; i <= tr->NbTriangles(); i++) {
      const Poly_Triangle& T = tr->Triangle(i);
      const V3 a = P(T.Value(1)), b = P(T.Value(2)), c = P(T.Value(3));
      const V3 u = {b[0] - a[0], b[1] - a[1], b[2] - a[2]}, v = {c[0] - a[0], c[1] - a[1], c[2] - a[2]};
      const double s = jshypot({u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]});
      if (s > area) { area = s; best = i; }
    }
    const Poly_Triangle& T = tr->Triangle(best);
    const int ids[3] = {T.Value(1), T.Value(2), T.Value(3)};
    if (tr->HasUVNodes()) {
      const gp_Pnt2d uv0 = tr->UVNode(ids[0]), uv1 = tr->UVNode(ids[1]), uv2 = tr->UVNode(ids[2]);
      const double u = (uv0.X() + uv1.X() + uv2.X()) / 3, v = (uv0.Y() + uv1.Y() + uv2.Y()) / 3;
      return xyz(BRepAdaptor_Surface(face, true).Value(u, v));  // BRepAdaptor_Surface applies the face's location
    }
    const gp_Trsf trsf = loc.Transformation();
    V3 pts[3];
    for (int k = 0; k < 3; k++) pts[k] = xyz(tr->Node(ids[k]).Transformed(trsf));
    return {(pts[0][0] + pts[1][0] + pts[2][0]) / 3, (pts[0][1] + pts[1][1] + pts[2][1]) / 3, (pts[0][2] + pts[1][2] + pts[2][2]) / 3};
  }
  /** How far a point is from a shape (BRepExtrema_DistShapeShape between a vertex and it). */
  double distance(const V3& p, const TopoDS_Shape& s) {
    const TopoDS_Vertex v = BRepBuilderAPI_MakeVertex(pnt(p)).Vertex();
    BRepExtrema_DistShapeShape d(v, s);
    return d.IsDone() ? d.Value() : INFINITY;
  }
  /** Is a point inside a solid? A tiny cube there, and whether the solid holds most of it. */
  bool inside(const V3& p, const TopoDS_Shape& s, double h = 1e-3) {
    const TopoDS_Shape cube = BRepPrimAPI_MakeBox(pnt({p[0] - h, p[1] - h, p[2] - h}), pnt({p[0] + h, p[1] + h, p[2] + h})).Shape();
    BRepAlgoAPI_Common c(s, cube, Message_ProgressRange());
    return c.IsDone() && gprops(c.Shape(), 'v') > 4 * h * h * h;
  }
  /** A planar face from points in order (a closed polygon). */
  TopoDS_Face polygonFace(const std::vector<V3>& pts) {
    BRepBuilderAPI_MakeWire mw;
    for (size_t i = 0; i < pts.size(); i++) mw.Add(BRepBuilderAPI_MakeEdge(pnt(pts[i]), pnt(pts[(i + 1) % pts.size()])).Edge());
    return BRepBuilderAPI_MakeFace(mw.Wire(), true).Face();
  }

  /** ShapeUpgrade_UnifySameDomain with names followed by where faces are (occt-worker.ts `unify`). */
  std::pair<TopoDS_Shape, Names> unify(const TopoDS_Shape& s, const Names& names) {
    ShapeUpgrade_UnifySameDomain u(s, true, true, false);
    u.Build();
    const TopoDS_Shape out = u.Shape();
    const ShapeSet& idx = index(out, TopAbs_FACE);
    const Shapes faces = idx.list();
    ShapeSet seen;
    std::vector<TopoDS_Shape> went;
    auto where = [&](const TopoDS_Shape& f) -> TopoDS_Shape {
      const int i = seen.indexOf(f);
      if (i >= 0) return went[static_cast<size_t>(i)];
      TopoDS_Shape to;
      if (const TopoDS_Shape* x = idx.get(f)) to = *x;
      if (to.IsNull()) {
        const V3 p = interior(f);
        const int t = surfaceOf(f);
        double best = 1e-4;
        for (const auto& g : faces) {
          if (surfaceOf(g) != t) continue;
          const double d = distance(p, g);
          if (d < best) { best = d; to = g; }
        }
      }
      seen.add(f);
      went.push_back(to);
      return to;
    };
    Names next;
    for (const auto& [n, v] : names.v) {
      ShapeSet fs;
      for (const auto& f : v.faces) { const TopoDS_Shape g = where(f); if (!g.IsNull()) fs.add(g); }
      next.set(n, Name{v.feature, fs.list()});
    }
    return {out, next};
  }

  /** @niulang/core faceDistance (faces.ts; FITTED limits D0009). */
  static double dot3(const V3& a, const V3& b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  static V3 norm3(const V3& a) {
    const double l = jshypot({a[0], a[1], a[2]});
    return l > 0 ? V3{a[0] / l, a[1] / l, a[2] / l} : V3{0, 0, 0};
  }
  static double axisAngle(const V3& a, const V3& b) {
    const double c = std::min(1.0, std::fabs(dot3(norm3(a), norm3(b))));
    return (std::acos(c) * 180) / M_PI;
  }
  static double faceDistance(const Desc& a, const Desc& b) {
    if (a.surface != b.surface) return INFINITY;
    const double size = std::sqrt(std::max({a.area, b.area, 1e-6}));
    const double moved = jshypot({a.centroid[0] - b.centroid[0], a.centroid[1] - b.centroid[1], a.centroid[2] - b.centroid[2]});
    const double areaChange = std::fabs(a.area - b.area) / std::max({a.area, b.area, 1e-9});
    if (moved > std::max(5.0, size)) return INFINITY;
    if (areaChange > 0.25) return INFINITY;
    double turn = 0;
    if (a.surface == "plane") {
      if (dot3(a.normal, b.normal) < std::cos((5 * M_PI) / 180)) return INFINITY;
      turn = axisAngle(a.normal, b.normal);
    } else if (a.surface == "cylinder") {
      turn = axisAngle(a.axis, b.axis);
      if (turn > 5) return INFINITY;
      const double dr = std::fabs(a.radius - b.radius) / std::max(a.radius, b.radius);
      if (dr > 0.1) return INFINITY;
      turn += dr * 100;
    }
    return moved / size + areaChange + turn / 10;
  }
  /** @niulang/core matchFaces: for each stored fingerprint the closest face still alike, each face used once; empty: no match. */
  static std::vector<int> matchFaces(const std::vector<Desc>& stored, const std::vector<Desc>& current) {
    if (stored.empty()) return {};
    struct Pair { size_t s; int f; double d; };
    std::vector<Pair> pairs;
    for (size_t si = 0; si < stored.size(); si++)
      for (size_t fi = 0; fi < current.size(); fi++) {
        const double d = faceDistance(stored[si], current[fi]);
        if (d < INFINITY) pairs.push_back({si, static_cast<int>(fi), d});
      }
    std::stable_sort(pairs.begin(), pairs.end(), [](const Pair& a, const Pair& b) { return a.d < b.d; });
    std::unordered_map<size_t, int> got;
    std::set<int> used;
    for (const auto& p : pairs) {
      if (got.count(p.s) || used.count(p.f)) continue;
      got[p.s] = p.f;
      used.insert(p.f);
    }
    std::vector<int> out;
    for (size_t i = 0; i < stored.size(); i++) {
      auto it = got.find(i);
      if (it == got.end()) return {};
      out.push_back(it->second);
    }
    return out;
  }
  static Desc readFingerprint(const qjson::Value& v) {
    Desc d;
    d.surface = strOf(v, "surface");
    d.area = num(v, "area");
    d.centroid = v3(v.get("centroid"));
    if (has(v, "normal")) d.normal = v3(v.get("normal"));
    if (has(v, "axis")) d.axis = v3(v.get("axis"));
    d.radius = num(v, "radius", NAN);
    return d;
  }
  /** Find faces by fingerprint for refs that have no face yet (occt-worker.ts `seedNames`). */
  void seedNames(Names& names, const qjson::Value* seed, const TopoDS_Shape& solid, const std::string& owner) {
    if (!seed || seed->kind != qjson::Value::Object) return;
    const Shapes faces = unique(solid, TopAbs_FACE);
    std::optional<std::vector<Desc>> fits;
    for (const auto& ref : seed->keys) {
      if (const Name* n = names.get(ref); n && !n->faces.empty()) continue;
      if (!fits) { fits.emplace(); for (const auto& f : faces) fits->push_back(describe(f)); }
      std::vector<Desc> fps;
      for (const auto& x : seed->o.at(ref).a) fps.push_back(readFingerprint(x));
      const auto m = matchFaces(fps, *fits);
      if (!m.empty()) {
        Shapes fs;
        for (int i : m) fs.push_back(faces[static_cast<size_t>(i)]);
        names.set(ref, Name{owner, fs});
      }
    }
  }

  /** A thickened face (occt-worker.ts `thicken`; Niulang D0170): one offset layer per face, the far faces found by distance. */
  std::pair<TopoDS_Shape, Shapes> thicken(const Shapes& faces, double thickness, const std::string& side) {
    if (!(thickness > 0)) throw Error("Thickness must be greater than zero");
    TopoDS_Shape solid;
    std::vector<std::pair<TopoDS_Shape, TopoDS_Shape>> fars;  // face, from
    for (const auto& f : faces) {
      BRepOffsetAPI_MakeThickSolid mk;
      try {
        mk.MakeThickSolidBySimple(f, side == "out" ? thickness : -thickness);
        if (!mk.IsDone()) throw Error("not done");
      } catch (...) {
        throw Error("Thicken failed: this face can't be offset by " + jsNum(thickness) + " mm (a curved face tighter than that, offset inward, is the usual cause)");
      }
      TopoDS_Shape layer = mk.Shape();
      const Shapes sol = unique(layer, TopAbs_SOLID);
      if (sol.empty()) throw Error("Thicken: the offset made no solid");
      layer = sol[0];
      if (gprops(layer, 'v') < 0) layer = layer.Reversed();
      for (const auto& g : unique(layer, TopAbs_FACE)) {
        const double d = distance(interior(g), f);
        if (std::fabs(d - thickness) < 1e-5) fars.emplace_back(g, f);
      }
      solid = solid.IsNull() ? layer : BRepAlgoAPI_Fuse(solid, layer, Message_ProgressRange()).Shape();
    }
    Shapes far;
    for (const auto& g : unique(solid, TopAbs_FACE))
      for (const auto& [face, from] : fars)
        if (std::fabs(distance(interior(g), from) - thickness) < 1e-5 && distance(interior(g), face) < 1e-5) { far.push_back(g); break; }
    return {solid, far};
  }

  /** The ball between two flat faces that don't meet (occt-worker.ts `planeFillet`; Niulang D0169). */
  struct PlaneFillet {
    TopoDS_Shape tool;
    bool cut;
    V3 at, dir;
  };
  PlaneFillet planeFillet(const Shapes& A, const Shapes& B, double radius, const TopoDS_Shape& body) {
    struct Pl { V3 n; double d; V3 c; };
    auto plane = [&](const Shapes& fs, const char* which) {
      const Desc g = geometryOfFaces(fs).second;
      if (g.gtype != "plane") throw Error(std::string("Face fillet: ") + which + " isn't flat; faces that don't meet can only be rounded between two flat faces for now");
      const V3 q = interior(fs[0]);
      const V3 n = g.gdir;
      const bool out = !inside({q[0] + n[0] * 1e-2, q[1] + n[1] * 1e-2, q[2] + n[2] * 1e-2}, body, 2e-3);
      const V3 nn = out ? n : V3{-n[0], -n[1], -n[2]};
      return Pl{nn, nn[0] * q[0] + nn[1] * q[1] + nn[2] * q[2], xyz(gp(fs[0], 'a').CentreOfMass())};
    };
    const Pl a = plane(A, "the first face"), b = plane(B, "the second face");
    auto cross = [](const V3& p, const V3& q) { return V3{p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]}; };
    const V3 u0 = cross(a.n, b.n);
    const double ul = jshypot({u0[0], u0[1], u0[2]});
    if (ul < 1e-6) throw Error("Face fillet: the two faces are parallel, so no round touches both");
    const V3 u = {u0[0] / ul, u0[1] / ul, u0[2] / ul};
    auto meet = [&](const V3& n1, double d1, const V3& n2, double d2, const V3& n3, double d3) {
      const double den = dot3(n1, cross(n2, n3));
      const V3 p = cross(n2, n3), q = cross(n3, n1), r = cross(n1, n2);
      return V3{(d1 * p[0] + d2 * q[0] + d3 * r[0]) / den, (d1 * p[1] + d2 * q[1] + d3 * r[1]) / den, (d1 * p[2] + d2 * q[2] + d3 * r[2]) / den};
    };
    const bool concave = dot3(b.c, a.n) - a.d > 1e-9;
    const double s = concave ? 1 : -1;
    auto span = [&](const Shapes& fs) {
      double lo = INFINITY, hi = -INFINITY;
      for (const auto& f : fs)
        for (const auto& v : unique(f, TopAbs_VERTEX)) {
          const double x = dot3(xyz(BRep_Tool::Pnt(TopoDS::Vertex(v))), u);
          lo = std::min(lo, x);
          hi = std::max(hi, x);
        }
      return std::make_pair(lo, hi);
    };
    const auto [a0, a1] = span(A);
    const auto [b0, b1] = span(B);
    const double k0 = std::max(a0, b0), k1 = std::min(a1, b1);
    if (!(k1 - k0 > 1e-6)) throw Error("Face fillet: the two faces don't overlap along the line where they'd meet");
    const V3 L0 = meet(a.n, a.d, b.n, b.d, u, k0);
    const V3 c = meet(a.n, a.d + s * radius, b.n, b.d + s * radius, u, k0);
    const V3 tA = {c[0] - s * radius * a.n[0], c[1] - s * radius * a.n[1], c[2] - s * radius * a.n[2]};
    const V3 tB = {c[0] - s * radius * b.n[0], c[1] - s * radius * b.n[1], c[2] - s * radius * b.n[2]};
    const TopoDS_Face kite = polygonFace({L0, tA, c, tB});
    const double len = k1 - k0;
    const TopoDS_Shape wedge = BRepPrimAPI_MakePrism(kite, gp_Vec(u[0] * len, u[1] * len, u[2] * len), false, true).Shape();
    const TopoDS_Shape cyl = BRepPrimAPI_MakeCylinder(gp_Ax2(pnt({c[0] - u[0], c[1] - u[1], c[2] - u[2]}), dir(u)), radius, len + 2).Shape();
    BRepAlgoAPI_Cut tool(wedge, cyl, Message_ProgressRange());
    if (!tool.IsDone()) throw Error("Face fillet: couldn't shape the round");
    return {tool.Shape(), !concave, c, u};
  }

  // ── sheet metal (occt-worker.ts `sheetEdge`, `sheetPrism`, `sheetBend`; Niulang D0185) ──
  struct Frame { V3 origin, x, y, n; };
  static Frame frameOf(const qjson::Value& p) { return {v3(p.get("origin")), v3(p.get("x")), v3(p.get("y")), v3(p.get("n"))}; }
  /** sheet-metal.ts Edge2: a line, an arc (a → m → b) or a circle, in a frame's (x, y). */
  struct E2 {
    std::string t, name;
    std::array<double, 2> a{}, m{}, b{}, c{};
    double r = 0;
  };
  static std::array<double, 2> v2(const qjson::Value* q) {
    if (!q || q->kind != qjson::Value::Array || q->a.size() < 2) throw Error("expected a point [x, y]");
    return {q->a[0].n, q->a[1].n};
  }
  static std::vector<E2> loopOf(const qjson::Value* l) {
    std::vector<E2> out;
    if (!l || l->kind != qjson::Value::Array) return out;
    for (const auto& e : l->a) {
      E2 x;
      x.t = strOf(e, "t");
      x.name = strOf(e, "name");
      if (x.t == "circle") { x.c = v2(e.get("c")); x.r = num(e, "r"); }
      else {
        x.a = v2(e.get("a"));
        x.b = v2(e.get("b"));
        if (x.t == "arc") x.m = v2(e.get("m"));
      }
      out.push_back(x);
    }
    return out;
  }
  static V3 v2at(const Frame& fr, const std::array<double, 2>& q, double h) {
    return {fr.origin[0] + q[0] * fr.x[0] + q[1] * fr.y[0] + h * fr.n[0], fr.origin[1] + q[0] * fr.x[1] + q[1] * fr.y[1] + h * fr.n[1], fr.origin[2] + q[0] * fr.x[2] + q[1] * fr.y[2] + h * fr.n[2]};
  }
  TopoDS_Edge sheetEdge(const Frame& fr, const E2& e, double h) {
    if (e.t == "line") return BRepBuilderAPI_MakeEdge(pnt(v2at(fr, e.a, h)), pnt(v2at(fr, e.b, h))).Edge();
    if (e.t == "arc") return BRepBuilderAPI_MakeEdge(GC_MakeArcOfCircle(pnt(v2at(fr, e.a, h)), pnt(v2at(fr, e.m, h)), pnt(v2at(fr, e.b, h))).Value()).Edge();
    return BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(pnt(v2at(fr, e.c, h)), dir(fr.n), dir(fr.x)), e.r)).Edge();
  }
  using SheetNamed = std::vector<std::pair<std::string, Shapes>>;
  static void put(SheetNamed& named, const std::string& name, const Shapes& fs) {
    if (name.empty() || fs.empty()) return;
    for (auto& [n, f] : named) if (n == name) { f.insert(f.end(), fs.begin(), fs.end()); return; }
    named.emplace_back(name, fs);
  }
  /** A flat piece of sheet: its outline swept `from`..`to` along the normal; names: caps, each outline edge's side. */
  std::pair<TopoDS_Shape, SheetNamed> sheetPrism(const Frame& fr, const std::vector<E2>& loop, double from, double to, const std::string& a, const std::string& b,
                                                 const std::function<std::string(const E2&)>& side) {
    BRepBuilderAPI_MakeWire mw;
    struct Mine { const E2* e; V3 at; double len; };
    std::vector<Mine> mine;
    for (const auto& e : loop) {
      const TopoDS_Edge edge = sheetEdge(fr, e, from);
      mw.Add(edge);
      GProp_GProps g = gp(edge, 'l');
      mine.push_back({&e, xyz(g.CentreOfMass()), g.Mass()});
    }
    if (!mw.IsDone()) throw Error("a sheet panel's outline doesn't close");
    const V3 o = {fr.origin[0] + from * fr.n[0], fr.origin[1] + from * fr.n[1], fr.origin[2] + from * fr.n[2]};
    const gp_Pln pln(gp_Ax3(pnt(o), dir(fr.n), dir(fr.x)));
    BRepBuilderAPI_MakeFace mf(pln, mw.Wire(), true);
    if (!mf.IsDone()) throw Error("a sheet panel's face couldn't be made");
    const TopoDS_Face face = mf.Face();
    const double L = to - from;
    BRepPrimAPI_MakePrism pr(face, gp_Vec(fr.n[0] * L, fr.n[1] * L, fr.n[2] * L), false, true);
    pr.Build(Message_ProgressRange());
    if (!pr.IsDone()) throw Error("a sheet panel couldn't be made");
    TopoDS_Shape solid = pr.Shape();
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    const ShapeSet& faces = index(solid, TopAbs_FACE);
    SheetNamed named;
    auto inSolid = [&](const Shapes& hs) { Shapes xs; for (const auto& h : hs) if (const TopoDS_Shape* x = faces.get(h)) xs.push_back(*x); return xs; };
    put(named, a, inSolid(unique(pr.FirstShape(), TopAbs_FACE)));
    put(named, b, inSolid(unique(pr.LastShape(), TopAbs_FACE)));
    for (const auto& edge : unique(face, TopAbs_EDGE)) {
      GProp_GProps g = gp(edge, 'l');
      const V3 c = xyz(g.CentreOfMass());
      const double l = g.Mass();
      int best = -1;
      double bd = 0;
      for (size_t i = 0; i < mine.size(); i++) {
        const double d = jshypot({mine[i].at[0] - c[0], mine[i].at[1] - c[1], mine[i].at[2] - c[2], mine[i].len - l});
        if (best < 0 || d < bd) { best = static_cast<int>(i); bd = d; }
      }
      if (best < 0 || bd > 1e-4) throw Error("couldn't tell which outline edge a sheet panel's edge came from");
      put(named, side(*mine[static_cast<size_t>(best)].e), inSolid(list(pr.Generated(TopoDS::Edge(edge)))));
    }
    return {solid, named};
  }
  /** A bend: the rectangle between the radii, `width` along the axis, turned `angle`° about it. */
  std::pair<TopoDS_Shape, SheetNamed> sheetBend(const qjson::Value& b) {
    const V3 origin = v3(b.get("origin")), r0 = v3(b.get("r0")), axis = v3(b.get("axis"));
    const double rIn = num(b, "rIn"), rOut = num(b, "rOut"), width = num(b, "width"), angle = num(b, "angle");
    auto P = [&](double r, double s) { return V3{origin[0] + r * r0[0] + s * axis[0], origin[1] + r * r0[1] + s * axis[1], origin[2] + r * r0[2] + s * axis[2]}; };
    auto seg = [&](const V3& p, const V3& q) { return BRepBuilderAPI_MakeEdge(pnt(p), pnt(q)).Edge(); };
    const bool hasIn = rIn > 1e-9;
    BRepBuilderAPI_MakeWire mw;
    const TopoDS_Edge e0 = seg(P(rIn, 0), P(rOut, 0)), eOut = seg(P(rOut, 0), P(rOut, width)), e1 = seg(P(rOut, width), P(rIn, width));
    mw.Add(e0);
    mw.Add(eOut);
    mw.Add(e1);
    if (hasIn) mw.Add(seg(P(rIn, width), P(rIn, 0)));
    if (!hasIn) mw.Add(seg(P(0, width), P(0, 0)));
    const TopoDS_Face face = BRepBuilderAPI_MakeFace(mw.Wire(), true).Face();
    BRepPrimAPI_MakeRevol mk(face, gp_Ax1(pnt(origin), dir(axis)), (angle * M_PI) / 180, true);
    mk.Build(Message_ProgressRange());
    if (!mk.IsDone()) throw Error("a bend couldn't be made");
    TopoDS_Shape solid = mk.Shape();
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    const ShapeSet& faces = index(solid, TopAbs_FACE);
    const qjson::Value* nm = b.get("names");
    const std::pair<V3, std::string> want[] = {{P(rIn, width / 2), strOf(*nm, "in")}, {P(rOut, width / 2), strOf(*nm, "out")}, {P((rIn + rOut) / 2, 0), strOf(*nm, "end0")}, {P((rIn + rOut) / 2, width), strOf(*nm, "end1")}};
    SheetNamed named;
    for (const auto& edge : unique(face, TopAbs_EDGE)) {
      const V3 c = xyz(gp(edge, 'l').CentreOfMass());
      const std::pair<V3, std::string>* w = nullptr;
      for (const auto& x : want) if (jshypot({x.first[0] - c[0], x.first[1] - c[1], x.first[2] - c[2]}) < 1e-6) { w = &x; break; }
      if (!w) continue;  // the axis line of a zero-radius bend sweeps nothing
      Shapes gen;
      for (const auto& h : list(mk.Generated(TopoDS::Edge(edge)))) if (const TopoDS_Shape* x = faces.get(h)) gen.push_back(*x);
      if (!gen.empty()) named.emplace_back(w->second, gen);
    }
    return {solid, named};
  }


  // ── faceOutline, flatPattern (occt-worker.ts `wiresOf`, `faceOutline`, `flatPattern`, `flatSection`; D0167, D0186, D0207) ──
  struct OEdge {
    std::string type;  // line | circle | polyline
    V3 from{}, to{}, center{}, normal{};
    double radius = 0;
    bool arc = false;
    std::vector<V3> points;
  };
  /** A face's wires, outer first, each edge a line, a circle (or arc), or 64 steps of anything else. */
  std::vector<std::vector<OEdge>> wiresOf(const TopoDS_Shape& face) {
    const TopoDS_Wire outer = BRepTools::OuterWire(TopoDS::Face(face));
    Shapes wires = {outer};
    for (TopExp_Explorer ex(face, TopAbs_WIRE, TopAbs_SHAPE); ex.More(); ex.Next()) if (!ex.Current().IsSame(outer)) wires.push_back(ex.Current());
    std::vector<std::vector<OEdge>> out;
    for (const auto& w : wires) {
      std::vector<OEdge> edges;
      for (TopExp_Explorer ex(w, TopAbs_EDGE, TopAbs_SHAPE); ex.More(); ex.Next()) {
        BRepAdaptor_Curve c(TopoDS::Edge(ex.Current()));
        const double t0 = c.FirstParameter(), t1 = c.LastParameter();
        const GeomAbs_CurveType ty = c.GetType();
        OEdge e;
        if (ty == GeomAbs_Line) { e.type = "line"; e.from = xyz(c.Value(t0)); e.to = xyz(c.Value(t1)); }
        else if (ty == GeomAbs_Circle) {
          const gp_Circ circ = c.Circle();
          e.type = "circle";
          e.center = xyz(circ.Location());
          e.normal = xyz(circ.Axis().Direction());
          e.radius = circ.Radius();
          if (!(std::fabs(t1 - t0 - 2 * M_PI) < 1e-9)) { e.arc = true; e.from = xyz(c.Value(t0)); e.to = xyz(c.Value(t1)); }
        } else {
          e.type = "polyline";
          const int n = 64;
          for (int i = 0; i <= n; i++) e.points.push_back(xyz(c.Value(t0 + ((t1 - t0) * i) / n)));
        }
        edges.push_back(e);
      }
      out.push_back(edges);
    }
    return out;
  }
  void faceOutline(std::string& o, const qjson::Value& params) {
    const TopoDS_Shape s = shape(strOf(params, "shape", "undefined"));
    const Shapes faces = unique(s, TopAbs_FACE);
    std::vector<Desc> fits;
    for (const auto& f : faces) fits.push_back(describe(f));
    std::vector<Desc> fps;
    if (const qjson::Value* fv = params.get("faces")) for (const auto& x : fv->a) fps.push_back(readFingerprint(x));
    const auto m = matchFaces(fps, fits);
    if (m.empty()) throw Error("that face isn't on the body any more");
    if (m.size() > 1) throw Error("that ref is " + std::to_string(m.size()) + " faces; a DXF is of one flat face");
    const TopoDS_Shape face = faces[static_cast<size_t>(m[0])];
    const Desc d = describe(face);
    if (d.surface != "plane") throw Error(std::string("that face isn't flat (it's ") + (d.surface == "cylinder" ? "round" : "curved") + "); a DXF is of a flat face");
    const auto wires = wiresOf(face);
    o += "{\"plane\":{\"origin\":";
    vec(o, d.gtype == "plane" ? d.gorigin : d.centroid);
    o += ",\"normal\":";
    vec(o, d.normal);
    o += "},\"area\":";
    qjson::num(o, d.area);
    o += ",\"wires\":[";
    for (size_t i = 0; i < wires.size(); i++) {
      if (i) o += ',';
      o += '[';
      for (size_t k = 0; k < wires[i].size(); k++) {
        if (k) o += ',';
        const OEdge& e = wires[i][k];
        o += "{\"type\":";
        qjson::str(o, e.type);
        if (e.type == "line") { o += ",\"from\":"; vec(o, e.from); o += ",\"to\":"; vec(o, e.to); }
        else if (e.type == "circle") {
          o += ",\"center\":"; vec(o, e.center);
          o += ",\"normal\":"; vec(o, e.normal);
          o += ",\"radius\":"; qjson::num(o, e.radius);
          if (e.arc) { o += ",\"from\":"; vec(o, e.from); o += ",\"to\":"; vec(o, e.to); }
        } else {
          o += ",\"points\":[";
          for (size_t j = 0; j < e.points.size(); j++) { if (j) o += ','; vec(o, e.points[j]); }
          o += ']';
        }
        o += '}';
      }
      o += ']';
    }
    o += "]}";
  }

  using P2 = std::array<double, 2>;
  /** One section of a finished sheet body, laid flat (occt-worker.ts `flatSection`, D0207). */
  std::vector<std::pair<std::vector<E2>, std::vector<std::vector<E2>>>> flatSection(const TopoDS_Shape& body, const qjson::Value& sec) {
    auto sub = [](const V3& a, const V3& b) { return V3{a[0] - b[0], a[1] - b[1], a[2] - b[2]}; };
    auto cross = [](const V3& a, const V3& b) { return V3{a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; };
    const bool plane = strOf(sec, "kind") == "plane";
    const V3 origin = v3(sec.get("origin"));
    const qjson::Value* to = sec.get("to");
    TopoDS_Shape tool;
    std::function<P2(const V3&)> map;
    if (plane) {
      const Frame fr{origin, v3(sec.get("x")), v3(sec.get("y")), v3(sec.get("n"))};
      const double h = num(sec, "h");
      BRepBuilderAPI_MakeWire mw;
      for (const auto& e : loopOf(sec.get("loop"))) mw.Add(sheetEdge(fr, e, h));
      const V3 o = {origin[0] + h * fr.n[0], origin[1] + h * fr.n[1], origin[2] + h * fr.n[2]};
      tool = BRepBuilderAPI_MakeFace(gp_Pln(gp_Ax3(pnt(o), dir(fr.n), dir(fr.x))), mw.Wire(), true).Face();
      const P2 to_o = v2(to->get("o")), X = v2(to->get("X")), Y = v2(to->get("Y"));
      map = [=](const V3& p) {
        const V3 d = sub(p, origin);
        const double qx = dot3(d, fr.x), qy = dot3(d, fr.y);
        return P2{to_o[0] + X[0] * qx + Y[0] * qy, to_o[1] + X[1] * qx + Y[1] * qy};
      };
    } else {
      const V3 axis = v3(sec.get("axis")), r0 = v3(sec.get("r0"));
      const double radius = num(sec, "radius"), width = num(sec, "width"), angle = num(sec, "angle");
      auto at = [&](double r, double sAlong) { return V3{origin[0] + r * r0[0] + sAlong * axis[0], origin[1] + r * r0[1] + sAlong * axis[1], origin[2] + r * r0[2] + sAlong * axis[2]}; };
      const TopoDS_Edge line = BRepBuilderAPI_MakeEdge(pnt(at(radius, 0)), pnt(at(radius, width))).Edge();
      BRepPrimAPI_MakeRevol mk(line, gp_Ax1(pnt(origin), dir(axis)), (angle * M_PI) / 180, true);
      mk.Build(Message_ProgressRange());
      if (!mk.IsDone()) throw Error("a bend's neutral surface couldn't be made");
      tool = mk.Shape();
      const P2 to_o = v2(to->get("o")), S = v2(to->get("S")), A = v2(to->get("A"));
      map = [=](const V3& p) {
        const V3 d = sub(p, origin);
        const double along = dot3(d, axis);
        const V3 rad = sub(d, {axis[0] * along, axis[1] * along, axis[2] * along});
        double phi = std::atan2(dot3(cross(r0, rad), axis), dot3(r0, rad));
        if (phi < -1e-7) phi += 2 * M_PI;
        else if (phi < 0) phi = 0;
        const double arc = phi * radius;
        return P2{to_o[0] + S[0] * along + A[0] * arc, to_o[1] + S[1] * along + A[1] * arc};
      };
    }
    BRepAlgoAPI_Common com(body, tool, Message_ProgressRange());
    if (!com.IsDone()) throw Error("couldn't read the sheet's material for the flat pattern");
    auto near = [](const P2& a, const P2& b) { return jshypot({a[0] - b[0], a[1] - b[1]}) < 1e-5; };
    auto collinear = [](const std::vector<P2>& pts) {
      const P2 a = pts.front(), b = pts.back();
      const double L = jshypot({b[0] - a[0], b[1] - a[1]});
      if (L < 1e-9) return false;
      for (const auto& p : pts) if (!(std::fabs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / L < 1e-6)) return false;
      return true;
    };
    auto line2 = [](const P2& a, const P2& b) { E2 e; e.t = "line"; e.a = a; e.b = b; return e; };
    auto edgeFlat = [&](const TopoDS_Shape& edge) {
      BRepAdaptor_Curve c(TopoDS::Edge(edge));
      const double t0 = c.FirstParameter(), t1 = c.LastParameter();
      const GeomAbs_CurveType ty = c.GetType();
      auto V = [&](double t) { return map(xyz(c.Value(t))); };
      std::vector<E2> out;
      if (plane) {
        if (ty == GeomAbs_Line) { out.push_back(line2(V(t0), V(t1))); return out; }
        if (ty == GeomAbs_Circle) {
          E2 e;
          if (std::fabs(t1 - t0 - 2 * M_PI) < 1e-9) { e.t = "circle"; e.c = map(xyz(c.Circle().Location())); e.r = c.Circle().Radius(); }
          else { e.t = "arc"; e.a = V(t0); e.m = V((t0 + t1) / 2); e.b = V(t1); }
          out.push_back(e);
          return out;
        }
      }
      const int n = ty == GeomAbs_Line ? 1 : 24;
      std::vector<P2> pts;
      for (int i = 0; i <= n; i++) pts.push_back(V(t0 + ((t1 - t0) * i) / n));
      if (collinear(pts)) { out.push_back(line2(pts[0], pts[static_cast<size_t>(n)])); return out; }
      for (size_t i = 1; i < pts.size(); i++) out.push_back(line2(pts[i - 1], pts[i]));
      return out;
    };
    auto ends = [](const std::vector<E2>& g) -> std::optional<std::pair<P2, P2>> {
      if (g.front().t == "circle" || g.back().t == "circle") return std::nullopt;
      return std::make_pair(g.front().a, g.back().b);
    };
    auto flip = [](const std::vector<E2>& g) {
      std::vector<E2> r(g.rbegin(), g.rend());
      for (auto& e : r) if (e.t != "circle") std::swap(e.a, e.b);
      return r;
    };
    auto loopOfWire = [&](const TopoDS_Shape& w) {
      std::vector<std::vector<E2>> groups;
      for (TopExp_Explorer ex(w, TopAbs_EDGE, TopAbs_SHAPE); ex.More(); ex.Next()) {
        std::vector<E2> g;
        for (const auto& e : edgeFlat(ex.Current())) if (e.t == "circle" || !near(e.a, e.b)) g.push_back(e);
        if (!g.empty()) groups.push_back(g);
      }
      if (groups.size() == 1 && groups[0].size() == 1 && groups[0][0].t == "circle") return groups[0];
      if (groups.empty()) throw Error("Cannot read properties of undefined (reading 'length')");
      std::vector<E2> out = groups.front();
      groups.erase(groups.begin());
      while (!groups.empty()) {
        const P2 end = out.back().b;
        size_t k = groups.size();
        for (size_t i = 0; i < groups.size(); i++) { auto e = ends(groups[i]); if (e && (near(e->first, end) || near(e->second, end))) { k = i; break; } }
        if (k == groups.size()) break;
        std::vector<E2> g = groups[k];
        groups.erase(groups.begin() + static_cast<long>(k));
        auto gg = near(ends(g)->first, end) ? g : flip(g);
        out.insert(out.end(), gg.begin(), gg.end());
      }
      if (!groups.empty()) throw Error("a cut-out's outline on the sheet doesn't close (flat pattern)");
      for (size_t i = 0; i < out.size(); i++) {
        E2& nx = out[(i + 1) % out.size()];
        if (out[i].t != "circle" && nx.t != "circle") nx.a = out[i].b;
      }
      return out;
    };
    std::vector<std::pair<std::vector<E2>, std::vector<std::vector<E2>>>> res;
    for (const auto& f : unique(com.Shape(), TopAbs_FACE)) {
      const TopoDS_Wire outer = BRepTools::OuterWire(TopoDS::Face(f));
      std::vector<std::vector<E2>> holes;
      for (TopExp_Explorer ex(f, TopAbs_WIRE, TopAbs_SHAPE); ex.More(); ex.Next()) if (!ex.Current().IsSame(outer)) holes.push_back(loopOfWire(ex.Current()));
      res.emplace_back(loopOfWire(outer), holes);
    }
    return res;
  }
  void flatPattern(std::string& o, const qjson::Value& params) {
    const Frame fr{{0, 0, 0}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
    const gp_Pln pln(gp_Ax3(pnt({0, 0, 0}), dir({0, 0, 1}), dir({1, 0, 0})));
    auto faceOf = [&](const std::vector<E2>& loop) {
      BRepBuilderAPI_MakeWire mw;
      for (const auto& e : loop) mw.Add(sheetEdge(fr, e, 0));
      if (!mw.IsDone()) throw Error("a flat pattern piece's outline doesn't close");
      BRepBuilderAPI_MakeFace mf(pln, mw.Wire(), true);
      if (!mf.IsDone()) throw Error("a flat pattern piece's face couldn't be made");
      return mf.Face();
    };
    std::vector<std::vector<E2>> add, cut;
    if (const qjson::Value* a = params.get("add")) for (const auto& l : a->a) add.push_back(loopOf(&l));
    if (const qjson::Value* c = params.get("cut")) for (const auto& l : c->a) cut.push_back(loopOf(&l));
    const qjson::Value* secs = params.get("sections");
    if (has(params, "body") && secs && secs->kind == qjson::Value::Array && !secs->a.empty()) {
      const TopoDS_Shape body = shape(strOf(params, "body", "undefined"));
      std::vector<std::vector<E2>> nadd, ncut;
      for (const auto& sec : secs->a)
        for (auto& [outer, holes] : flatSection(body, sec)) {
          nadd.push_back(outer);
          for (auto& h : holes) ncut.push_back(h);
        }
      for (auto& l : cut) ncut.push_back(l);
      add = nadd;
      cut = ncut;
    }
    if (add.empty()) throw Error("the flat pattern has no pieces");
    TopoDS_Shape s = faceOf(add[0]);
    for (size_t i = 1; i < add.size(); i++) s = BRepAlgoAPI_Fuse(s, faceOf(add[i]), Message_ProgressRange()).Shape();
    for (const auto& l : cut) s = BRepAlgoAPI_Cut(s, faceOf(l), Message_ProgressRange()).Shape();
    ShapeUpgrade_UnifySameDomain u(s, true, true, false);
    u.Build();
    const Shapes faces = unique(u.Shape(), TopAbs_FACE);
    if (faces.size() != 1) throw Error("the flat pattern came out as " + std::to_string(faces.size()) + " pieces, not one (two flanges overlap when laid flat?)");
    const TopoDS_Shape face = faces[0];
    auto xy = [&](const V3& v) { o += '['; qjson::num(o, v[0]); o += ','; qjson::num(o, v[1]); o += ']'; };
    o += "{\"wires\":[";
    const auto wires = wiresOf(face);
    for (size_t i = 0; i < wires.size(); i++) {
      if (i) o += ',';
      o += '[';
      for (size_t k = 0; k < wires[i].size(); k++) {
        if (k) o += ',';
        const OEdge& e = wires[i][k];
        o += "{\"type\":";
        qjson::str(o, e.type);
        if (e.type == "line") { o += ",\"from\":"; xy(e.from); o += ",\"to\":"; xy(e.to); }
        else if (e.type == "circle") {
          o += ",\"center\":"; xy(e.center);
          o += ",\"radius\":"; qjson::num(o, e.radius);
          if (e.arc) { o += ",\"from\":"; xy(e.from); o += ",\"to\":"; xy(e.to); o += ",\"ccw\":"; o += e.normal[2] > 0 ? "true" : "false"; }
        } else {
          o += ",\"points\":[";
          for (size_t j = 0; j < e.points.size(); j++) { if (j) o += ','; xy(e.points[j]); }
          o += ']';
        }
        o += '}';
      }
      o += ']';
    }
    Bnd_Box box;
    BRepBndLib::Add(face, box, false);
    const V3 lo = xyz(box.CornerMin()), hi = xyz(box.CornerMax());
    o += "],\"area\":";
    qjson::num(o, gprops(face, 'a'));
    o += ",\"bbox\":[";
    xy(lo);
    o += ',';
    xy(hi);
    o += "]}";
  }

  // ── hlr (occt-hlr.ts: FreeCAD TechDraw's GeometryObject::projectShape, reimplemented) ──
  /** JavaScript's Math.round (half up), then `|| 0` (no −0). */
  static double r4(double v) {
    const double x = v * 1e4;
    double r = std::floor(x);
    if (x - r >= 0.5) r += 1;
    r = r / 1e4;
    return r == 0 || std::isnan(r) ? 0 : r;
  }
  struct HLine {
    std::string kind;
    bool visible;
    std::vector<P2> pts;
    bool circle = false, full = false;
    P2 c{};
    double r = 0;
  };
  static std::optional<std::pair<P2, P2>> straight(const std::vector<P2>& pts) {
    P2 a = pts[0], b = pts[0];
    double best = 0;
    for (const auto& p : pts) { const double d = jshypot({p[0] - pts[0][0], p[1] - pts[0][1]}); if (d > best) { best = d; b = p; } }
    best = 0;
    for (const auto& p : pts) { const double d = jshypot({p[0] - b[0], p[1] - b[1]}); if (d > best) { best = d; a = p; } }
    if (best < 1e-6) return std::nullopt;
    const double dx = b[0] - a[0], dy = b[1] - a[1];
    for (const auto& p : pts) if (std::fabs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / best > 1e-4) return std::nullopt;
    return std::make_pair(a, b);
  }
  void linesOf(const TopoDS_Shape& compound, const char* kind, bool visible, std::vector<HLine>& out) {
    if (compound.IsNull()) return;
    BRepLib::BuildCurves3d(compound);
    for (TopExp_Explorer ex(compound, TopAbs_EDGE, TopAbs_SHAPE); ex.More(); ex.Next()) {
      BRepAdaptor_Curve c(TopoDS::Edge(ex.Current()));
      const double t0 = c.FirstParameter(), t1 = c.LastParameter();
      auto at = [&](double t) { const gp_Pnt p = c.Value(t); return P2{r4(p.X()), r4(p.Y())}; };
      const GeomAbs_CurveType ty = c.GetType();
      HLine l{kind, visible, {}};
      if (ty == GeomAbs_Line) { l.pts = {at(t0), at(t1)}; out.push_back(l); continue; }
      if (ty == GeomAbs_Circle) {
        const gp_Circ circ = c.Circle();
        const gp_Pnt loc = circ.Location();
        const bool full = std::fabs(t1 - t0 - 2 * M_PI) < 1e-7;
        const int n = std::max(8, static_cast<int>(std::ceil(((t1 - t0) / (2 * M_PI)) * 64)));
        for (int i = 0; i <= n; i++) l.pts.push_back(at(t0 + ((t1 - t0) * i) / n));
        l.circle = true;
        l.c = {r4(loc.X()), r4(loc.Y())};
        l.r = r4(circ.Radius());
        l.full = full;
        out.push_back(l);
        continue;
      }
      const int n = 48;
      std::vector<P2> pts;
      for (int i = 0; i <= n; i++) pts.push_back(at(t0 + ((t1 - t0) * i) / n));
      auto flat = straight(pts);
      l.pts = flat ? std::vector<P2>{flat->first, flat->second} : pts;
      out.push_back(l);
    }
  }
  static std::vector<HLine> dropCovered(const std::vector<HLine>& lines) {
    std::vector<const HLine*> vis;
    for (const auto& l : lines) if (l.visible && l.pts.size() == 2 && !l.circle) vis.push_back(&l);
    auto on = [](const P2& p, const P2& a, const P2& b) {
      const double dx = b[0] - a[0], dy = b[1] - a[1], L = jshypot({dx, dy});
      if (L < 1e-9) return false;
      const double cr = std::fabs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / L;
      const double t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L);
      return cr < 1e-4 && t > -1e-6 && t < 1 + 1e-6;
    };
    std::vector<const HLine*> rims;
    for (const auto& l : lines) if (l.visible && l.circle && l.full) rims.push_back(&l);
    auto underRim = [&](const HLine& l) {
      if (!l.circle) return false;
      for (const auto* c : rims) if (jshypot({c->c[0] - l.c[0], c->c[1] - l.c[1]}) < 1e-4 && std::fabs(c->r - l.r) < 1e-4) return true;
      return false;
    };
    std::vector<HLine> out;
    for (const auto& l : lines) {
      bool keepIt;
      if (l.visible) keepIt = true;
      else if (l.circle) keepIt = !underRim(l);
      else if (l.pts.size() != 2) keepIt = true;
      else {
        keepIt = true;
        for (const auto* v : vis) if (on(l.pts[0], v->pts[0], v->pts[1]) && on(l.pts[1], v->pts[0], v->pts[1])) { keepIt = false; break; }
      }
      if (keepIt) out.push_back(l);
    }
    return out;
  }
  // ── hlr's cuts (occt-hlr.ts `cutTool`, `faceEdges`, `cutShapes`; Niulang 0245) ──
  struct HCut { V3 origin{}, normal{}; std::vector<P2> inside; bool hasInside = false; };
  struct HCutFace { size_t cut, shape; TopoDS_Shape face; };
  static V3 hunit(const V3& a) {
    const double l = jshypot({a[0], a[1], a[2]});
    if (!(l > 0)) throw Error("a view's or a cut's direction can't be zero");
    return {a[0] / l, a[1] / l, a[2] / l};
  }
  static V3 hcross(const V3& a, const V3& b) { return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; }
  /** The cut's face on its plane, and the prism over it that is taken away (out past the shape's box). */
  std::pair<TopoDS_Face, TopoDS_Shape> cutTool(const TopoDS_Shape& s, const HCut& c, const V3& dir, const V3& xDir) {
    const V3 n = hunit(c.normal);
    Bnd_Box box;
    BRepBndLib::Add(s, box, false);
    const gp_Pnt a = box.CornerMin(), b = box.CornerMax();
    const V3 lo{a.X(), a.Y(), a.Z()}, hi{b.X(), b.Y(), b.Z()};
    const V3 mid{(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2};
    const double D = jshypot({hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]}) + 1;
    const double w = dot3({mid[0] - c.origin[0], mid[1] - c.origin[1], mid[2] - c.origin[2]}, n);
    std::vector<V3> pts;
    if (c.hasInside) {
      if (c.inside.size() < 3) throw Error("a broken-out section needs an outline of at least three points");
      const V3 x = hunit(xDir), y = hcross(hunit(dir), x);
      if (dot3(n, hunit(dir)) < 1 - 1e-9) throw Error("a broken-out section is cut along the view's own direction");
      const double k = dot3(c.origin, n);
      for (const auto& q : c.inside) pts.push_back({q[0] * x[0] + q[1] * y[0] + k * n[0], q[0] * x[1] + q[1] * y[1] + k * n[1], q[0] * x[2] + q[1] * y[2] + k * n[2]});
    } else {
      const V3 s0 = std::fabs(n[2]) < 0.9 ? V3{0, 0, 1} : V3{1, 0, 0};
      const V3 x = hunit(hcross(s0, n)), y = hcross(n, x);
      const V3 o{mid[0] - w * n[0], mid[1] - w * n[1], mid[2] - w * n[2]};
      for (const auto& q : {P2{-D, -D}, P2{D, -D}, P2{D, D}, P2{-D, D}}) pts.push_back({o[0] + q[0] * x[0] + q[1] * y[0], o[1] + q[0] * x[1] + q[1] * y[1], o[2] + q[0] * x[2] + q[1] * y[2]});
    }
    const TopoDS_Face face = polygonFace(pts);
    const double L = std::max(w, 0.0) + D;
    return {face, BRepPrimAPI_MakePrism(face, gp_Vec(n[0] * L, n[1] * L, n[2] * L), false, true).Shape()};
  }
  static bool hasFace(const TopoDS_Shape& s) { return TopExp_Explorer(s, TopAbs_FACE, TopAbs_SHAPE).More(); }
  /** Each edge of the cut faces as a polyline in the view's 2D (sampled as `linesOf` samples lines). */
  static std::vector<std::vector<P2>> faceEdges(const TopoDS_Shape& s, const V3& dir, const V3& xDir) {
    const V3 x = hunit(xDir), y = hcross(hunit(dir), x);
    std::vector<std::vector<P2>> out;
    for (TopExp_Explorer ex(s, TopAbs_EDGE, TopAbs_SHAPE); ex.More(); ex.Next()) {
      BRepAdaptor_Curve c(TopoDS::Edge(ex.Current()));
      const double t0 = c.FirstParameter(), t1 = c.LastParameter();
      const GeomAbs_CurveType ty = c.GetType();
      const int n = ty == GeomAbs_Line ? 1 : ty == GeomAbs_Circle ? std::max(8, static_cast<int>(std::ceil(((t1 - t0) / (2 * M_PI)) * 64))) : 48;
      std::vector<P2> pts;
      for (int i = 0; i <= n; i++) {
        const gp_Pnt p = c.Value(t0 + ((t1 - t0) * i) / n);
        const V3 q{p.X(), p.Y(), p.Z()};
        pts.push_back({r4(dot3(q, x)), r4(dot3(q, y))});
      }
      out.push_back(pts);
    }
    return out;
  }
  /** The shape's own flat faces that lie in the cut's plane (occt-hlr.ts `facesInPlane`); null when it has none. */
  static TopoDS_Shape facesInPlane(const TopoDS_Shape& s, const HCut& c) {
    const V3 n = hunit(c.normal);
    BRep_Builder b;
    TopoDS_Compound all;
    for (TopExp_Explorer ex(s, TopAbs_FACE, TopAbs_SHAPE); ex.More(); ex.Next()) {
      BRepAdaptor_Surface ad(TopoDS::Face(ex.Current()), true);
      if (ad.GetType() != GeomAbs_Plane) continue;
      const gp_Pln pl = ad.Plane();
      const gp_Dir d = pl.Axis().Direction();
      const gp_Pnt p = pl.Location();
      if (std::fabs(dot3({d.X(), d.Y(), d.Z()}, n)) < 1 - 1e-9 || std::fabs(dot3({p.X() - c.origin[0], p.Y() - c.origin[1], p.Z() - c.origin[2]}, n)) > 1e-5) continue;
      if (all.IsNull()) b.MakeCompound(all);
      b.Add(all, ex.Current());
    }
    return all;
  }
  /** The shapes with a view's cuts taken away, and the material each cut goes through. */
  std::pair<Shapes, std::vector<HCutFace>> cutShapes(const Shapes& shapes, const std::vector<HCut>& cuts, const V3& dir, const V3& xDir) {
    Shapes kept;
    std::vector<HCutFace> found;
    for (size_t i = 0; i < shapes.size(); i++) {
      TopoDS_Shape s = shapes[i];
      std::vector<HCutFace> mine;
      for (size_t k = 0; k < cuts.size(); k++) {
        if (!hasFace(s)) continue;
        const auto [face, prism] = cutTool(s, cuts[k], dir, xDir);
        BRepAlgoAPI_Common com(face, s, Message_ProgressRange());
        BRepAlgoAPI_Cut rest(s, prism, Message_ProgressRange());
        if (!com.IsDone() || !rest.IsDone()) throw Error("the section couldn't be cut (OCCT's boolean failed)");
        for (auto& m : mine) m.face = BRepAlgoAPI_Cut(m.face, prism, Message_ProgressRange()).Shape();
        const TopoDS_Shape touched = facesInPlane(shapes[i], cuts[k]);
        mine.push_back({k, i, touched.IsNull() ? com.Shape() : BRepAlgoAPI_Cut(com.Shape(), touched, Message_ProgressRange()).Shape()});
        s = rest.Shape();
      }
      found.insert(found.end(), mine.begin(), mine.end());
      if (hasFace(s)) kept.push_back(s);
    }
    return {kept, found};
  }
  void cutFacesOut(std::string& o, const std::vector<HCutFace>& faces, const V3& dir, const V3& xDir) {
    o += ",\"faces\":[";
    bool first = true;
    for (const auto& f : faces) {
      if (!hasFace(f.face)) continue;
      if (!first) o += ',';
      first = false;
      o += "{\"cut\":"; qjson::num(o, static_cast<double>(f.cut));
      o += ",\"shape\":"; qjson::num(o, static_cast<double>(f.shape));
      o += ",\"area\":"; qjson::num(o, r4(gprops(f.face, 'a')));
      o += ",\"edges\":[";
      const auto edges = faceEdges(f.face, dir, xDir);
      for (size_t i = 0; i < edges.size(); i++) {
        if (i) o += ',';
        o += '[';
        for (size_t k = 0; k < edges[i].size(); k++) { if (k) o += ','; o += '['; qjson::num(o, edges[i][k][0]); o += ','; qjson::num(o, edges[i][k][1]); o += ']'; }
        o += ']';
      }
      o += "]}";
    }
    o += ']';
  }
  static TopoDS_Shape together(const Shapes& list) {
    if (list.size() == 1) return list[0];
    BRep_Builder b;
    TopoDS_Compound c;
    b.MakeCompound(c);
    for (const auto& s : list) b.Add(c, s);
    return c;
  }
  void hlr(std::string& o, const qjson::Value& params) {
    const auto t0 = std::chrono::steady_clock::now();
    Shapes ss;
    if (const qjson::Value* sv = params.get("shapes")) for (const auto& x : sv->a) ss.push_back(shape(x.isString() ? x.s : "undefined"));
    const TopoDS_Shape whole = ss.empty() ? TopoDS_Shape() : together(ss);
    const bool hidden = boolOf(params, "hidden");
    const qjson::Value* sm = params.get("smooth");
    const bool smooth = !(sm && sm->kind == qjson::Value::Bool && !sm->b);
    o += "{\"views\":[";
    bool firstView = true;
    if (const qjson::Value* views = params.get("views"))
      for (const auto& v : views->a) {
        const V3 d = v3(v.get("dir")), xd = v3(v.get("xDir"));
        std::vector<HCut> cuts;
        if (const qjson::Value* cv = v.get("cuts"))
          for (const auto& c : cv->a) {
            HCut h;
            h.origin = v3(c.get("origin"));
            h.normal = v3(c.get("normal"));
            if (const qjson::Value* in = c.get("inside")) { h.hasInside = true; for (const auto& q : in->a) h.inside.push_back({q.a.at(0).n, q.a.at(1).n}); }
            cuts.push_back(h);
          }
        TopoDS_Shape sh = whole;
        std::vector<HCutFace> cutFaces;
        if (!cuts.empty()) {
          auto [kept, found] = cutShapes(ss, cuts, d, xd);
          cutFaces = std::move(found);
          if (kept.empty()) { // the cut took everything away
            if (!firstView) o += ',';
            firstView = false;
            o += "{\"id\":";
            qjson::str(o, strOf(v, "id"));
            o += ",\"lines\":[],\"box\":[[0,0],[0,0]]";
            cutFacesOut(o, cutFaces, d, xd);
            o += '}';
            continue;
          }
          sh = together(kept);
        }
        occ::handle<HLRBRep_Algo> algo = new HLRBRep_Algo();
        algo->Add(sh, 0);
        const gp_Ax2 ax(gp_Pnt(0, 0, 0), gp_Dir(d[0], d[1], d[2]), gp_Dir(xd[0], xd[1], xd[2]));
        algo->Projector(HLRAlgo_Projector(ax));
        algo->Update();
        algo->Hide();
        HLRBRep_HLRToShape h(algo);
        std::vector<HLine> lines;
        linesOf(h.VCompound(), "sharp", true, lines);
        if (smooth) linesOf(h.Rg1LineVCompound(), "smooth", true, lines);
        linesOf(h.OutLineVCompound(), "outline", true, lines);
        if (hidden) {
          linesOf(h.HCompound(), "sharp", false, lines);
          if (smooth) linesOf(h.Rg1LineHCompound(), "smooth", false, lines);
          linesOf(h.OutLineHCompound(), "outline", false, lines);
        }
        const auto kept = dropCovered(lines);
        double x0 = INFINITY, y0 = INFINITY, x1 = -INFINITY, y1 = -INFINITY;
        for (const auto& l : kept) for (const auto& p : l.pts) { x0 = std::min(x0, p[0]); y0 = std::min(y0, p[1]); x1 = std::max(x1, p[0]); y1 = std::max(y1, p[1]); }
        if (!firstView) o += ',';
        firstView = false;
        o += "{\"id\":";
        qjson::str(o, strOf(v, "id"));
        o += ",\"lines\":[";
        for (size_t i = 0; i < kept.size(); i++) {
          const HLine& l = kept[i];
          if (i) o += ',';
          o += "{\"kind\":";
          qjson::str(o, l.kind);
          o += l.visible ? ",\"visible\":true" : ",\"visible\":false";
          o += ",\"pts\":[";
          for (size_t k = 0; k < l.pts.size(); k++) { if (k) o += ','; o += '['; qjson::num(o, l.pts[k][0]); o += ','; qjson::num(o, l.pts[k][1]); o += ']'; }
          o += ']';
          if (l.circle) {
            o += ",\"circle\":{\"c\":[";
            qjson::num(o, l.c[0]); o += ','; qjson::num(o, l.c[1]);
            o += "],\"r\":";
            qjson::num(o, l.r);
            if (l.full) o += ",\"full\":true";
            o += '}';
          }
          o += '}';
        }
        o += "],\"box\":";
        if (kept.empty()) o += "[[0,0],[0,0]]";
        else { o += "[["; qjson::num(o, x0); o += ','; qjson::num(o, y0); o += "],["; qjson::num(o, x1); o += ','; qjson::num(o, y1); o += "]]"; }
        if (!cuts.empty()) cutFacesOut(o, cutFaces, d, xd);
        o += '}';
      }
    o += "],\"ms\":";
    qjson::num(o, std::round(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count() * 10) / 10);
    o += '}';
  }


  // ── rib, sweep, loft, route sweep (occt-worker.ts `rib`, `sweep`, `helixWire`, `loft`, `routeSweep`) ──

  /** A rib or web (Niulang D0170) from an open sketch: the gap between the line and the body in a slab. */
  std::pair<TopoDS_Shape, std::vector<Named>> rib(const PSketch& sk, const qjson::Value& st, const TopoDS_Shape& body) {
    const double t = num(st, "thickness");
    if (!(t > 0)) throw Error("Rib thickness must be greater than zero");
    if (!sk.rib.has) throw Error("the native worker needs the rib's line prepared by the host");
    if (!sk.rib.error.empty()) throw Error(sk.rib.error);
    sk.framed();
    const std::string side = strOf(st, "side");
    const double lo = side == "both" ? -t / 2 : side == "first" ? 0 : -t;
    const double hi = side == "both" ? t / 2 : side == "first" ? t : 0;
    Bnd_Box box;
    BRepBndLib::Add(body, box, false);
    const V3 bmin = xyz(box.CornerMin()), bmax = xyz(box.CornerMax());
    const double D = 2 * jshypot({bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]}) + 10;
    const V3 mid3 = {(bmin[0] + bmax[0]) / 2 - sk.origin[0], (bmin[1] + bmax[1]) / 2 - sk.origin[1], (bmin[2] + bmax[2]) / 2 - sk.origin[2]};
    const double u0 = mid3[0] * sk.x[0] + mid3[1] * sk.x[1] + mid3[2] * sk.x[2], v0 = mid3[0] * sk.y[0] + mid3[1] * sk.y[1] + mid3[2] * sk.y[2];
    auto at = [&](double u, double v, double w) { return V3{sk.origin[0] + u * sk.x[0] + v * sk.y[0] + w * sk.n[0], sk.origin[1] + u * sk.x[1] + v * sk.y[1] + w * sk.n[1], sk.origin[2] + u * sk.x[2] + v * sk.y[2] + w * sk.n[2]}; };
    auto nv = [&](double k) { return gp_Vec(sk.n[0] * k, sk.n[1] * k, sk.n[2] * k); };
    const TopoDS_Face square = polygonFace({at(u0 - D, v0 - D, lo), at(u0 + D, v0 - D, lo), at(u0 + D, v0 + D, lo), at(u0 - D, v0 + D, lo)});
    const TopoDS_Shape slab = BRepPrimAPI_MakePrism(square, nv(hi - lo), false, true).Shape();
    const double far = 3 * D;
    BRepBuilderAPI_MakeWire mw;
    const double w0 = lo - 1;
    const auto& R = sk.rib;
    mw.Add(BRepBuilderAPI_MakeEdge(pnt(at(R.start[0] + R.startOut[0] * far, R.start[1] + R.startOut[1] * far, w0)), pnt(at(R.start[0], R.start[1], w0))).Edge());
    if (!R.chainError.empty()) throw Error(R.chainError);
    for (int i : R.chain) mw.Add(edgeOf(sk, sk.el.at(static_cast<size_t>(i)), w0));
    mw.Add(BRepBuilderAPI_MakeEdge(pnt(at(R.end[0], R.end[1], w0)), pnt(at(R.end[0] + R.endOut[0] * far, R.end[1] + R.endOut[1] * far, w0))).Edge());
    if (!mw.IsDone()) throw Error("Rib: the sketch's lines and arcs must join end to end");
    const TopoDS_Shape sheet = BRepPrimAPI_MakePrism(mw.Wire(), nv(hi - lo + 2), false, true).Shape();
    BRepAlgoAPI_Cut cut(slab, body, Message_ProgressRange());
    if (!cut.IsDone()) throw Error("Rib: couldn't take the body out of the rib's slab");
    NCollection_List<TopoDS_Shape> args, tls;
    args.Append(cut.Shape());
    tls.Append(sheet);
    BRepAlgoAPI_Splitter sp;
    sp.SetArguments(args);
    sp.SetTools(tls);
    sp.Build(Message_ProgressRange());
    if (!sp.IsDone()) throw Error("Rib: couldn't split the gap along the line");
    const Shapes pieces = unique(sp.Shape(), TopAbs_SOLID);
    if (!R.midError.empty()) throw Error(R.midError);
    const std::array<double, 2> left = {-R.midTangent[1], R.midTangent[0]};
    const double eps = std::min(0.05, t / 4);
    const double wm = (lo + hi) / 2;
    auto pieceAt = [&](double k) -> TopoDS_Shape {
      for (const auto& x : pieces) if (inside(at(R.midAt[0] + left[0] * eps * k, R.midAt[1] + left[1] * eps * k, wm), x, eps / 4)) return x;
      return TopoDS_Shape();
    };
    auto bounded = [&](const TopoDS_Shape& x) {
      Bnd_Box b;
      BRepBndLib::Add(x, b, false);
      const V3 p = xyz(b.CornerMin()), q = xyz(b.CornerMax());
      for (double cx : {p[0], q[0]}) for (double cy : {p[1], q[1]}) for (double cz : {p[2], q[2]}) {
        const V3 d = {cx - sk.origin[0], cy - sk.origin[1], cz - sk.origin[2]};
        const double u = d[0] * sk.x[0] + d[1] * sk.x[1] + d[2] * sk.x[2], v = d[0] * sk.y[0] + d[1] * sk.y[1] + d[2] * sk.y[2];
        if (std::fabs(u - u0) > D - 1e-3 || std::fabs(v - v0) > D - 1e-3) return false;
      }
      return true;
    };
    const TopoDS_Shape L = pieceAt(1), Rt = pieceAt(-1);
    Shapes sides;
    for (const auto& x : {L, Rt}) if (!x.IsNull() && bounded(x)) sides.push_back(x);
    TopoDS_Shape pick = sides.size() == 2 ? (gprops(sides[0], 'v') <= gprops(sides[1], 'v') ? sides[0] : sides[1]) : sides.empty() ? TopoDS_Shape() : sides[0];
    const bool flip = boolOf(st, "flip");
    // `pick === L` compares JavaScript objects: the very shape found for that side.
    if (flip) pick = !pick.IsNull() && !L.IsNull() && pick.IsEqual(L) ? Rt : !pick.IsNull() && !Rt.IsNull() && pick.IsEqual(Rt) ? L : TopoDS_Shape();
    if (pick.IsNull() || !bounded(pick))
      throw Error(std::string("Rib: the line doesn't close a gap against the body") + (flip ? " on the flipped side" : "") + "; its ends must reach the body (they're carried straight on until they meet it)" + (flip ? "" : ", or try flipping it"));
    const TopoDS_Shape solid = pick;
    std::vector<Named> named;
    Shapes capS, capE;
    std::vector<std::pair<std::string, Shapes>> bySide;
    std::vector<std::pair<std::string, TopoDS_Edge>> edges;
    for (int i : R.els) edges.emplace_back(sk.el.at(static_cast<size_t>(i)).id, edgeOf(sk, sk.el.at(static_cast<size_t>(i)), wm));
    for (const auto& f : unique(solid, TopAbs_FACE)) {
      const V3 q = interior(f);
      const double w = (q[0] - sk.origin[0]) * sk.n[0] + (q[1] - sk.origin[1]) * sk.n[1] + (q[2] - sk.origin[2]) * sk.n[2];
      if (std::fabs(w - lo) < 1e-6) { capS.push_back(f); continue; }
      if (std::fabs(w - hi) < 1e-6) { capE.push_back(f); continue; }
      const V3 flat = {q[0] + (wm - w) * sk.n[0], q[1] + (wm - w) * sk.n[1], q[2] + (wm - w) * sk.n[2]};
      for (const auto& [eid, edge] : edges)
        if (distance(flat, edge) < 1e-5) {
          auto it = std::find_if(bySide.begin(), bySide.end(), [&](const auto& x) { return x.first == eid; });
          if (it == bySide.end()) bySide.emplace_back(eid, Shapes{f});
          else it->second.push_back(f);
          break;
        }
    }
    if (!capS.empty()) named.push_back({"start", "", capS});
    if (!capE.empty()) named.push_back({"end", "", capE});
    for (const auto& [eid, fs] : bySide) named.push_back({"side", eid, fs});
    return {solid, named};
  }

  /** A helix as a wire (Niulang D0147, as FreeCAD's TopoShape::makeHelix). */
  TopoDS_Wire helixWire(const qjson::Value& h) {
    const double pitch = num(h, "pitch"), height = num(h, "height"), radius = num(h, "radius");
    if (!(pitch > 0) || !(height > 0) || !(radius > 0)) throw Error("Helix: pitch, height and radius must be greater than zero");
    const qjson::Value* axis = h.get("axis");
    const gp_Ax3 ax3(pnt(v3(axis->get("origin"))), dir(v3(axis->get("dir"))), dir(v3(h.get("xDir"))));
    occ::handle<Geom_CylindricalSurface> surf = new Geom_CylindricalSurface(ax3, radius);
    occ::handle<Geom2d_Line> line = new Geom2d_Line(gp_Pnt2d(0, 0), gp_Dir2d((boolOf(h, "leftHanded") ? -1 : 1) * 2 * M_PI, pitch));
    const double turns = height / pitch;
    const TopoDS_Edge e = BRepBuilderAPI_MakeEdge(line, surf, 0, turns * jshypot({2 * M_PI, pitch})).Edge();
    BRepLib::BuildCurves3d(e);
    BRepBuilderAPI_MakeWire mw;
    mw.Add(e);
    if (!mw.IsDone()) throw Error("Helix: couldn't make its wire");
    return mw.Wire();
  }
  /** Which profile element a generated face came from, or "" (the sweep's and loft's `continue`). */
  std::string elementNear(const std::vector<ElementAt>& centroids, const TopoDS_Shape& edge) {
    GProp_GProps g = gp(edge, 'l');
    const V3 c = xyz(g.CentreOfMass());
    int best = -1;
    double bd = 0;
    for (size_t i = 0; i < centroids.size(); i++) {
      const auto& x = centroids[i];
      const double d = std::max(0.0, jshypot({x.at[0] - c[0], x.at[1] - c[1], x.at[2] - c[2], x.length - g.Mass()}) - x.slack);
      if (best < 0 || d < bd) { best = static_cast<int>(i); bd = d; }
    }
    if (best < 0 || bd > 1e-4) return "";
    return centroids[static_cast<size_t>(best)].id;
  }
  /**
   * A sweep (Niulang D0147, 0241): the profile's one region along the path (or a helix), BRepOffsetAPI_MakePipe. `st`: its
   * `spine` as the host found it (src/native-prep.ts): the elements in order and the way they run, a curve through points,
   * whether the path turns sharply (`corner`), or a whole `skin` when it twists, grows or follows a guide.
   */
  std::pair<TopoDS_Shape, std::vector<Named>> sweep(const PSketch& profile, const qjson::Value& st) {
    if (has(st, "error")) throw Error(strOf(st, "error"));
    if (has(st, "skin")) return skinSolid(*st.get("skin"), "Sweep");
    auto [face, regionFaces] = profileFace(profile, 0);
    if (regionFaces.size() != 1) throw Error("Sweep: the profile must be one closed region");
    if (has(st, "spineError")) throw Error(strOf(st, "spineError"));
    TopoDS_Wire spine;
    const qjson::Value* helix = st.get("helix");
    if (helix && helix->kind == qjson::Value::Object) spine = helixWire(*helix);
    else if (const qjson::Value* c = st.get("curve"); c && c->kind == qjson::Value::Object) spine = BRepBuilderAPI_MakeWire(BRepBuilderAPI_MakeEdge(bspline(*c->get("poles"), c->get("knots"), c->get("mults"))).Edge()).Wire();
    else {
      std::vector<PSketch> paths;
      for (const auto& x : st.get("spine")->a) { paths.push_back(readSketch(&x)); paths.back().framed(); }
      BRepBuilderAPI_MakeWire mw;
      if (const qjson::Value* order = st.get("order"); order && order->kind == qjson::Value::Array) {
        for (const auto& x : order->a) {
          const PSketch& p = paths.at(static_cast<size_t>(x.a.at(0).n));
          const TopoDS_Edge e = edgeOf(p, p.el.at(static_cast<size_t>(x.a.at(1).n)), 0);
          mw.Add(x.a.at(2).b ? TopoDS::Edge(e.Reversed()) : e);
          if (!mw.IsDone()) throw Error("Sweep: the path's lines and arcs must join end to end");
        }
      } else for (const auto& e : paths.at(0).el) mw.Add(edgeOf(paths[0], e, 0));
      if (!mw.IsDone()) throw Error("Sweep: the path's lines and arcs must join end to end");
      spine = mw.Wire();
      if (boolOf(st, "corner")) return mitred(profile, spine, face);
    }
    BRepOffsetAPI_MakePipe mk(spine, face);
    mk.Build(Message_ProgressRange());
    if (!mk.IsDone()) throw Error("Sweep: could not move the profile along the path (is the profile at the path's start, across it?)");
    TopoDS_Shape solid = mk.Shape();
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    const ShapeSet& faces = index(solid, TopAbs_FACE);
    std::vector<Named> named;
    const std::pair<TopoDS_Shape, const char*> caps[] = {{mk.FirstShape(), "start"}, {mk.LastShape(), "end"}};
    for (const auto& [h, role] : caps) {
      Shapes xs;
      for (const auto& f : unique(h, TopAbs_FACE)) if (const TopoDS_Shape* x = faces.get(f)) xs.push_back(*x);
      if (!xs.empty()) named.push_back({role, "", xs});
    }
    const auto centroids = elementsAt(profile, 0);
    for (const auto& edge : unique(face, TopAbs_EDGE)) {
      const std::string id = elementNear(centroids, edge);
      if (id.empty()) continue;
      Shapes gen;
      for (const auto& g : list(mk.Generated(edge))) if (const TopoDS_Shape* x = faces.get(g)) gen.push_back(*x);
      if (!gen.empty()) named.push_back({"side", id, gen});
    }
    return {solid, named};
  }
  /**
   * A loft (Niulang D0145, 0241) through the sections' outer wires, BRepOffsetAPI_ThruSections. `st.points`: which sections
   * are one point; `st.skin`: the sides worked out by the host when it has guides or square ends.
   */
  std::pair<TopoDS_Shape, std::vector<Named>> loft(const std::vector<PSketch>& sks, const qjson::Value& st) {
    if (has(st, "error")) throw Error(strOf(st, "error"));
    if (has(st, "skin")) return skinSolid(*st.get("skin"), "Loft");
    const bool ruled = boolOf(st, "ruled"), closed = boolOf(st, "closed");
    BRepOffsetAPI_ThruSections mk(true, ruled, 1e-6);
    TopoDS_Wire firstWire;
    size_t named0 = 0;  // the first section with an outline: its elements name the sides
    const auto& points = st.get("points")->a;
    for (size_t i = 0; i < sks.size(); i++) {
      // A section that is one point: the sides come together there (AddVertex; Niulang 0241).
      if (points.at(i).kind == qjson::Value::Array) { mk.AddVertex(BRepBuilderAPI_MakeVertex(pnt(v3(&points[i]))).Vertex()); continue; }
      auto [face, regionFaces] = profileFace(sks[i], 0);
      if (regionFaces.size() != 1) throw Error("Loft: section " + std::to_string(i + 1) + " (" + sks[i].title + ") must be one closed profile");
      const TopoDS_Wire w = BRepTools::OuterWire(TopoDS::Face(face));
      if (firstWire.IsNull()) { firstWire = w; named0 = i; }
      mk.AddWire(w);
    }
    if (closed) mk.AddWire(firstWire);
    mk.Build(Message_ProgressRange());
    if (!mk.IsDone()) throw Error("Loft: could not make a solid through the sections (do they all have the same direction?)");
    TopoDS_Shape solid = mk.Shape();
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    const ShapeSet& faces = index(solid, TopAbs_FACE);
    std::vector<Named> named;
    if (!closed) {
      const std::pair<TopoDS_Shape, const char*> caps[] = {{mk.FirstShape(), "start"}, {mk.LastShape(), "end"}};
      for (const auto& [h, role] : caps) {
        Shapes xs;
        for (const auto& f : unique(h, TopAbs_FACE)) if (const TopoDS_Shape* x = faces.get(f)) xs.push_back(*x);
        if (!xs.empty()) named.push_back({role, "", xs});
      }
    }
    const auto centroids = elementsAt(sks[named0], 0);
    for (const auto& edge : unique(firstWire, TopAbs_EDGE)) {
      const std::string id = elementNear(centroids, edge);
      if (id.empty()) continue;
      Shapes gen;
      for (const auto& g : list(mk.Generated(TopoDS::Edge(edge)))) if (const TopoDS_Shape* x = faces.get(g)) gen.push_back(*x);
      if (!gen.empty()) named.push_back({"side", id, gen});
    }
    return {solid, named};
  }
  /** A cable route's solid (Qixi Q0025): a round profile swept along each branch, balls at the joints, all fused. */
  void routeSweep(std::string& o, const qjson::Value& params) {
    Shapes solids;
    int nBranches = 0;
    if (const qjson::Value* bs = params.get("branches"))
      for (const auto& b : bs->a) {
        const qjson::Value* segs = b.get("segments");
        if (!segs || segs->a.empty()) continue;
        nBranches++;
        const std::string bid = strOf(b, "id", "undefined");
        const double diameter = num(b, "diameter");
        if (!(diameter > 0)) throw Error("Route branch " + bid + ": its diameter must be greater than zero");
        BRepBuilderAPI_MakeWire mw;
        for (const auto& g : segs->a) {
          if (strOf(g, "kind") == "line") mw.Add(BRepBuilderAPI_MakeEdge(pnt(v3(g.get("from"))), pnt(v3(g.get("to")))).Edge());
          else mw.Add(BRepBuilderAPI_MakeEdge(GC_MakeArcOfCircle(pnt(v3(g.get("from"))), pnt(v3(g.get("mid"))), pnt(v3(g.get("to")))).Value()).Edge());
        }
        if (!mw.IsDone()) throw Error("Route branch " + bid + ": its pieces don't join end to end");
        const TopoDS_Wire spine = mw.Wire();
        const qjson::Value& first = segs->a[0];
        const bool arc = strOf(first, "kind") != "line";
        const V3 start = v3(first.get("from"));
        const V3 towards = arc ? v3(first.get("mid")) : v3(first.get("to"));
        const V3 t = {towards[0] - start[0], towards[1] - start[1], towards[2] - start[2]};
        V3 tangent = t;
        if (arc) {
          const V3 cc = v3(first.get("center"));
          const V3 r = {start[0] - cc[0], start[1] - cc[1], start[2] - cc[2]};
          const V3 n = {r[1] * t[2] - r[2] * t[1], r[2] * t[0] - r[0] * t[2], r[0] * t[1] - r[1] * t[0]};
          tangent = {n[1] * r[2] - n[2] * r[1], n[2] * r[0] - n[0] * r[2], n[0] * r[1] - n[1] * r[0]};
        }
        const TopoDS_Edge circle = BRepBuilderAPI_MakeEdge(gp_Circ(gp_Ax2(pnt(start), dir(tangent)), diameter / 2)).Edge();
        const TopoDS_Wire profile = BRepBuilderAPI_MakeWire(circle).Wire();
        BRepOffsetAPI_MakePipeShell mk(spine);
        mk.SetMode(false);
        mk.SetTransitionMode(BRepBuilderAPI_RoundCorner);
        mk.Add(profile, false, false);
        mk.Build(Message_ProgressRange());
        if (!mk.IsDone()) throw Error("Route branch " + bid + ": the profile couldn't be swept along it (a corner tighter than the cable is thick?)");
        mk.MakeSolid();
        TopoDS_Shape solid = mk.Shape();
        if (gprops(solid, 'v') < 0) solid = solid.Reversed();
        solids.push_back(solid);
      }
    if (const qjson::Value* js = params.get("joints"))
      for (const auto& j : js->a) if (num(j, "diameter") > 0) solids.push_back(BRepPrimAPI_MakeSphere(pnt(v3(j.get("at"))), num(j, "diameter") / 2).Shape());
    if (solids.empty()) throw Error("Route: no branch has a shape to sweep yet");
    TopoDS_Shape sh = solids[0];
    try {
      for (size_t i = 1; i < solids.size(); i++) {
        BRepAlgoAPI_Fuse f(sh, solids[i], Message_ProgressRange());
        if (!f.IsDone()) throw Error("fuse");
        sh = f.Shape();
      }
    } catch (...) {
      TopoDS_Compound comp;
      BRep_Builder bb;
      bb.MakeCompound(comp);
      for (const auto& x : solids) bb.Add(comp, x);
      sh = comp;
    }
    o += "{\"shape\":";
    qjson::str(o, keep(sh));
    o += ",\"props\":";
    props(o, sh);
    o += ",\"branches\":";
    qjson::num(o, nBranches);
    o += '}';
  }


  // ── surfaces (occt-worker.ts `sketchWires`, `edgeEnds`, `openLoops`, `curveLoop`, `wireOf`, `surfaceStep`, `knit`) ──

  /** A sketch's profile as wires (one per chain, open or closed) and which element each edge came from. */
  struct Wires {
    TopoDS_Shape shape;
    Shapes edges;
    std::vector<std::string> ids;  // per edge, "" when none
  };
  Wires sketchWires(const PSketch& sk, double shift) {
    if (sk.el.empty()) throw Error("the sketch has no profile: only points or construction geometry");
    if (!sk.chainsError.empty()) throw Error(sk.chainsError);
    sk.framed();
    TopoDS_Compound comp;
    BRep_Builder bb;
    bb.MakeCompound(comp);
    for (const auto& chain : sk.chains) {
      BRepBuilderAPI_MakeWire mw;
      for (int i : chain) mw.Add(edgeOf(sk, sk.el.at(static_cast<size_t>(i)), shift));
      if (!mw.IsDone()) {
        std::string ids;
        for (size_t k = 0; k < chain.size(); k++) ids += (k ? ", " : "") + sk.el.at(static_cast<size_t>(chain[k])).id;
        throw Error("couldn't join " + ids + " into a wire");
      }
      bb.Add(comp, mw.Wire());
    }
    Wires w;
    w.shape = comp;
    const auto centroids = elementsAt(sk, shift);
    w.edges = unique(comp, TopAbs_EDGE);
    for (const auto& e : w.edges) w.ids.push_back(elementNear(centroids, e));
    return w;
  }
  std::pair<V3, V3> edgeEnds(const TopoDS_Shape& e) {
    BRepAdaptor_Curve c(TopoDS::Edge(e));
    const V3 a = xyz(c.Value(c.FirstParameter())), b = xyz(c.Value(c.LastParameter()));
    return e.Orientation() == TopAbs_REVERSED ? std::make_pair(b, a) : std::make_pair(a, b);
  }
  static bool near3(const V3& p, const V3& q) { return jshypot({p[0] - q[0], p[1] - q[1], p[2] - q[2]}) < 1e-5; }
  struct Loop {
    Shapes edges, faces;
    std::vector<V3> points;
  };
  /** The open edges of a surface: on one face only (seams twice, degenerate ones skipped), joined into loops. */
  std::vector<Loop> openLoops(const TopoDS_Shape& sheet) {
    ShapeSet all;
    std::vector<int> cnt;
    Shapes faceOf;
    for (const auto& f : unique(sheet, TopAbs_FACE))
      for (TopExp_Explorer ex(f, TopAbs_EDGE, TopAbs_SHAPE); ex.More(); ex.Next()) {
        const TopoDS_Shape& e = ex.Current();
        if (BRep_Tool::Degenerated(TopoDS::Edge(e))) continue;
        const int i = all.indexOf(e);
        if (i < 0) { all.add(e); cnt.push_back(1); faceOf.push_back(f); }
        else cnt[static_cast<size_t>(i)]++;
      }
    Shapes open, openFace;
    for (int i = 0; i < all.size(); i++) if (cnt[static_cast<size_t>(i)] == 1) { open.push_back(all.at(i)); openFace.push_back(faceOf[static_cast<size_t>(i)]); }
    std::vector<std::pair<V3, V3>> ends;
    for (const auto& e : open) ends.push_back(edgeEnds(e));
    std::vector<size_t> parent(open.size());
    for (size_t i = 0; i < open.size(); i++) parent[i] = i;
    std::function<size_t(size_t)> root = [&](size_t i) -> size_t { return parent[i] == i ? i : (parent[i] = root(parent[i])); };
    for (size_t i = 0; i < open.size(); i++)
      for (size_t j = i + 1; j < open.size(); j++) {
        const V3 pi[2] = {ends[i].first, ends[i].second}, pj[2] = {ends[j].first, ends[j].second};
        bool touch = false;
        for (const auto& p : pi) for (const auto& q : pj) if (near3(p, q)) touch = true;
        if (touch) parent[root(i)] = root(j);
      }
    std::vector<std::pair<size_t, std::vector<size_t>>> groups;
    for (size_t i = 0; i < open.size(); i++) {
      const size_t r = root(i);
      auto it = std::find_if(groups.begin(), groups.end(), [&](const auto& g) { return g.first == r; });
      if (it == groups.end()) groups.push_back({r, {i}});
      else it->second.push_back(i);
    }
    std::vector<Loop> out;
    for (const auto& [r, ix] : groups) {
      Loop l;
      for (size_t i : ix) {
        l.edges.push_back(open[i]);
        l.faces.push_back(openFace[i]);
        for (const auto& p : polyline(open[i], 8)) l.points.push_back(p);
      }
      out.push_back(l);
    }
    return out;
  }
  /** A curve source's edges (a sketch's profile, or one loop of a surface's open edges with their faces). */
  Loop curveLoop(const qjson::Value& c, const Sheets& sheets) {
    if (const qjson::Value* skv = c.get("sketch")) {
      const PSketch sk = readSketch(skv);
      Loop l;
      l.edges = unique(sketchWires(sk, 0).shape, TopAbs_EDGE);
      return l;
    }
    const std::string id = strOf(c, "surface", "undefined");
    const Sheet* sh = sheets.get(id);
    if (!sh) throw Error(id + " isn't an open surface of this body here (not made yet, or knitted into the solid already)");
    auto loops = openLoops(sh->shape);
    if (loops.empty()) throw Error(id + " has no open edges (it is closed)");
    if (has(c, "near")) {
      const V3 p = v3(c.get("near"));
      auto d = [&](const Loop& l) {
        double m = INFINITY;
        for (const auto& q : l.points) m = std::min(m, jshypot({q[0] - p[0], q[1] - p[1], q[2] - p[2]}));
        return m;
      };
      std::stable_sort(loops.begin(), loops.end(), [&](const Loop& a, const Loop& b) { return d(a) < d(b); });
      return loops[0];
    }
    if (loops.size() > 1) {
      std::string where;
      for (size_t i = 0; i < loops.size(); i++) {
        V3 c3{};
        for (int k = 0; k < 3; k++) {
          double sum = 0;
          for (const auto& p : loops[i].points) sum = sum + p[k];
          c3[k] = fixed(sum / loops[i].points.size(), 3);
        }
        where += (i ? ", (" : "(") + jsNum(c3[0]) + ", " + jsNum(c3[1]) + ", " + jsNum(c3[2]) + ")";
      }
      throw Error(id + " has " + std::to_string(loops.size()) + " loops of open edges; say which with a point near it (near): they are around " + where);
    }
    return loops[0];
  }
  /** Edges joined end to end into one wire, in order; `closed` whether it closes on itself. */
  struct WireOut {
    TopoDS_Wire wire;
    bool closed;
    Shapes ordered;
  };
  WireOut wireOf(const Shapes& edges, const std::string& words) {
    if (edges.empty()) throw Error(words + ": no edges");
    std::vector<std::pair<V3, V3>> ends;
    for (const auto& e : edges) ends.push_back(edgeEnds(e));
    std::vector<size_t> left;
    for (size_t i = 0; i < edges.size(); i++) left.push_back(i);
    auto touchesOther = [&](size_t x, const V3& p) {
      for (size_t y : left) if (y != x && (near3(ends[y].first, p) || near3(ends[y].second, p))) return true;
      return false;
    };
    // Start at an open end when there is one.
    long startAt = -1;
    for (size_t k = 0; k < left.size(); k++) {
      const size_t x = left[k];
      if (!touchesOther(x, ends[x].first) || !touchesOther(x, ends[x].second)) { startAt = static_cast<long>(k); break; }
    }
    const size_t first = left[static_cast<size_t>(std::max(0L, startAt))];
    left.erase(left.begin() + std::max(0L, startAt));
    Shapes ordered = {edges[first]};
    const V3 head = ends[first].first;
    const V3* tail = &ends[first].second;
    auto touchesLeft = [&](const V3& p) {
      for (size_t y : left) if (near3(ends[y].first, p) || near3(ends[y].second, p)) return true;
      return false;
    };
    if (startAt >= 0 && touchesLeft(ends[first].first) && !touchesLeft(ends[first].second)) tail = &ends[first].first;
    while (!left.empty()) {
      long i = -1;
      for (size_t k = 0; k < left.size(); k++) if (near3(ends[left[k]].first, *tail) || near3(ends[left[k]].second, *tail)) { i = static_cast<long>(k); break; }
      if (i < 0) throw Error(words + ": the edges don't join end to end (a gap near (" + jsNum(fixed((*tail)[0], 3)) + ", " + jsNum(fixed((*tail)[1], 3)) + ", " + jsNum(fixed((*tail)[2], 3)) + "))");
      const size_t x = left[static_cast<size_t>(i)];
      left.erase(left.begin() + i);
      ordered.push_back(edges[x]);
      tail = near3(ends[x].first, *tail) ? &ends[x].second : &ends[x].first;
    }
    BRepBuilderAPI_MakeWire mw;
    for (const auto& e : ordered) mw.Add(TopoDS::Edge(e));
    if (!mw.IsDone()) throw Error(words + ": the edges don't join into one wire");
    const V3 start = startAt >= 0 && tail == &ends[first].first ? ends[first].second : head;
    return {mw.Wire(), near3(start, *tail), ordered};
  }

  // ── Freer shapes (occt-worker.ts, same names; Niulang 0241): the numbers of a skin, a path or an outline come worked out
  // by the host (src/native-prep.ts, @niulang/core skin.ts) ──

  static std::vector<double> nums(const qjson::Value* v) {
    std::vector<double> out;
    if (v) for (const auto& x : v->a) out.push_back(x.n);
    return out;
  }
  static NCollection_Array1<double> reals(const std::vector<double>& xs) {
    NCollection_Array1<double> a(1, static_cast<int>(xs.size()));
    for (size_t i = 0; i < xs.size(); i++) a.SetValue(static_cast<int>(i) + 1, xs[i]);
    return a;
  }
  static NCollection_Array1<int> ints(const std::vector<double>& xs) {
    NCollection_Array1<int> a(1, static_cast<int>(xs.size()));
    for (size_t i = 0; i < xs.size(); i++) a.SetValue(static_cast<int>(i) + 1, static_cast<int>(xs[i]));
    return a;
  }
  /** A cubic B-spline curve from its numbers. */
  static occ::handle<Geom_BSplineCurve> bspline(const qjson::Value& poles, const qjson::Value* knots, const qjson::Value* mults) {
    NCollection_Array1<gp_Pnt> P(1, static_cast<int>(poles.a.size()));
    for (size_t i = 0; i < poles.a.size(); i++) P.SetValue(static_cast<int>(i) + 1, pnt(v3(&poles.a[i])));
    return new Geom_BSplineCurve(P, reals(nums(knots)), ints(nums(mults)), 3, false);
  }

  /** The solid of sides worked out in numbers (occt-worker.ts `skinSolid`). */
  std::pair<TopoDS_Shape, std::vector<Named>> skinSolid(const qjson::Value& skin, const std::string& words) {
    struct Piece { std::string role, element; TopoDS_Shape face; };
    std::vector<Piece> pieces;
    const auto& patches = skin.get("patches")->a;
    for (const auto& p : patches) {
      const auto& rows = p.get("poles")->a;
      const int nu = static_cast<int>(rows.at(0).a.size()), nv = static_cast<int>(rows.size());
      NCollection_Array2<gp_Pnt> P(1, nu, 1, nv);
      for (int j = 0; j < nv; j++) for (int i = 0; i < nu; i++) P.SetValue(i + 1, j + 1, pnt(v3(&rows[static_cast<size_t>(j)].a[static_cast<size_t>(i)])));
      const auto uk = nums(p.get("uKnots")), vk = nums(p.get("vKnots"));
      const std::string el = strOf(p, "element");
      occ::handle<Geom_BSplineSurface> surf = new Geom_BSplineSurface(P, reals(uk), reals(vk), ints(nums(p.get("uMults"))), ints(nums(p.get("vMults"))), 3, 3, false, false);
      BRepBuilderAPI_MakeFace mf(surf, uk.front(), uk.back(), vk.front(), vk.back(), 1e-7);
      if (!mf.IsDone()) throw Error(words + ": the side" + (el.empty() ? "" : " of " + el) + " couldn't be made");
      pieces.push_back({"side", el, mf.Face()});
    }
    const int loops = static_cast<int>(num(skin, "loops"));
    for (const std::string role : {"start", "end"}) {
      const qjson::Value* cap = skin.get(role.c_str());
      if (!cap || cap->kind != qjson::Value::Object) continue;
      std::vector<TopoDS_Wire> wires;
      for (int k = 0; k < loops; k++) {
        BRepBuilderAPI_MakeWire mw;
        for (const auto& p : patches) {
          if (static_cast<int>(num(p, "loop")) != k) continue;
          const auto& rows = p.get("poles")->a;
          mw.Add(BRepBuilderAPI_MakeEdge(bspline(role == "start" ? rows.front() : rows.back(), p.get("uKnots"), p.get("uMults"))).Edge());
        }
        if (!mw.IsDone()) throw Error(words + ": the outline at the " + role + " doesn't close");
        wires.push_back(mw.Wire());
      }
      BRepBuilderAPI_MakeFace mf(gp_Pln(pnt(v3(cap->get("origin"))), dir(v3(cap->get("normal")))), wires.at(0), true);
      for (size_t i = 1; i < wires.size(); i++) mf.Add(wires[i]);
      if (!mf.IsDone()) throw Error(words + ": the flat " + role + " couldn't be made");
      pieces.push_back({role, "", mf.Face()});
    }
    BRepBuilderAPI_Sewing sew(1e-5, true, true, true, false);
    for (const auto& p : pieces) sew.Add(p.face);
    sew.Perform(Message_ProgressRange());
    const TopoDS_Shape sewed = sew.SewedShape();
    const Shapes shells = sewed.IsNull() ? Shapes{} : unique(sewed, TopAbs_SHELL);
    const int open = sew.NbFreeEdges();
    if (shells.size() != 1 || open > 0) throw Error(words + ": the sides don't close into a solid (" + std::to_string(open) + " open edge" + (open == 1 ? "" : "s") + "); they may run into each other");
    TopoDS_Shape solid = ShapeFix_Solid().SolidFromShell(TopoDS::Shell(shells[0]));
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    Names named;
    const ShapeSet& faces = index(solid, TopAbs_FACE);
    for (const auto& p : pieces) {
      const TopoDS_Shape* f = faces.get(sew.IsModifiedSubShape(p.face) ? sew.ModifiedSubShape(p.face) : sew.IsModified(p.face) ? sew.Modified(p.face) : p.face);
      if (!f) continue;
      const std::string k = p.role + " " + p.element;
      if (Name* had = named.get(k)) had->faces.push_back(*f);
      else named.set(k, Name{"", {*f}});
    }
    return {solid, sideNames(named)};
  }

  /** A sweep round sharp corners, mitred (occt-worker.ts `mitred`). */
  std::pair<TopoDS_Shape, std::vector<Named>> mitred(const PSketch& profile, const TopoDS_Wire& spine, const TopoDS_Shape& face) {
    const auto centroids = elementsAt(profile, 0);
    const TopoDS_Wire outer = BRepTools::OuterWire(TopoDS::Face(face));
    Shapes wires = {outer};
    for (const auto& w : unique(face, TopAbs_WIRE)) if (!w.IsSame(outer)) wires.push_back(w);
    TopoDS_Shape solid;
    Names names;
    const char* why = "Sweep: could not move the profile round the path's corner (is a piece of the path shorter than the profile reaches?)";
    for (const auto& w : wires) {
      BRepOffsetAPI_MakePipeShell mk(spine);
      mk.SetMode(false);
      mk.SetTransitionMode(BRepBuilderAPI_RightCorner);
      mk.Add(w, false, false);
      mk.Build(Message_ProgressRange());
      if (!mk.IsDone() || !mk.MakeSolid()) throw Error(why);
      TopoDS_Shape one = mk.Shape();
      if (!BRepCheck_Analyzer(one, true, false, false).IsValid()) throw Error(why);  // two mitres run into each other
      if (gprops(one, 'v') < 0) one = one.Reversed();
      const ShapeSet& faces = index(one, TopAbs_FACE);
      Names own;
      ShapeSet taken;
      for (const auto& edge : unique(w, TopAbs_EDGE)) {
        const std::string id = elementNear(centroids, edge);
        Shapes gen;
        for (const auto& h : list(mk.Generated(edge))) if (const TopoDS_Shape* x = faces.get(h)) { gen.push_back(*x); taken.add(*x); }
        if (!id.empty() && !gen.empty()) own.set("side " + id, Name{"", gen});
      }
      // What is left are the two flat ends; the start is the one on the profile's plane.
      std::vector<std::pair<TopoDS_Shape, double>> ends;
      for (const auto& f : faces.list()) {
        if (taken.has(f)) continue;
        const V3 p = interior(f);
        double a = 0;
        for (int i = 0; i < 3; i++) a = a + (p[static_cast<size_t>(i)] - profile.origin[static_cast<size_t>(i)]) * profile.n[static_cast<size_t>(i)];
        ends.emplace_back(f, std::fabs(a));
      }
      std::stable_sort(ends.begin(), ends.end(), [](const auto& a, const auto& b) { return a.second < b.second; });
      if (solid.IsNull()) {
        if (!ends.empty()) own.set("start ", Name{"", {ends[0].first}});
        if (ends.size() > 1) own.set("end ", Name{"", {ends[1].first}});
        solid = one;
        names = own;
      } else {
        BRepAlgoAPI_Cut op(solid, one, Message_ProgressRange());
        if (!op.IsDone()) throw Error("Sweep: the hole couldn't be cut out along the path");
        solid = op.Shape();
        names = remap(&op, names.with(own), solid);
      }
    }
    return {solid, sideNames(names)};
  }

  // ── Loose surfaces: thicken, offset, extend (occt-worker.ts, same names; Niulang 0241) ──

  V3 edgeMiddle(const TopoDS_Shape& e) {
    BRepAdaptor_Curve c(TopoDS::Edge(e));
    return xyz(c.Value((c.FirstParameter() + c.LastParameter()) / 2));
  }
  static bool degenerated(const TopoDS_Shape& e) { return BRep_Tool::Degenerated(TopoDS::Edge(e)); }
  static double apart(const V3& a, const V3& b) { return jshypot({a[0] - b[0], a[1] - b[1], a[2] - b[2]}); }
  /** A surface's outward normal at a point of one of its edges, half way along it. */
  V3 normalAtEdge(const TopoDS_Shape& edge, const TopoDS_Shape& face) {
    const TopoDS_Face f = TopoDS::Face(face);
    BRepAdaptor_Curve2d c(TopoDS::Edge(edge), f);
    const gp_Pnt2d uv = c.Value((c.FirstParameter() + c.LastParameter()) / 2);
    gp_Pnt p;
    gp_Vec n;
    BRepGProp_Face(f, false).Normal(uv.X(), uv.Y(), p, n);
    double l = jshypot({n.X(), n.Y(), n.Z()});
    if (l == 0) l = 1;
    return {n.X() / l, n.Y() / l, n.Z() / l};
  }
  /** Do two faces of a sheet meet at an angle (more than about 0.1°)? */
  bool creased(const TopoDS_Shape& sheet) {
    ShapeSet on;
    std::vector<Shapes> faces;
    for (const auto& f : unique(sheet, TopAbs_FACE)) for (const auto& e : unique(f, TopAbs_EDGE)) {
      if (degenerated(e)) continue;
      const int i = on.indexOf(e);
      if (i < 0) { on.add(e); faces.push_back({f}); } else faces[static_cast<size_t>(i)].push_back(f);
    }
    for (int i = 0; i < on.size(); i++) {
      const Shapes& fs = faces[static_cast<size_t>(i)];
      if (fs.size() < 2) continue;
      const V3 a = normalAtEdge(on.at(i), fs[0]), b = normalAtEdge(on.at(i), fs[1]);
      if (std::fabs(dot3(a, b)) < 1 - 1.5e-6) return true;
    }
    return false;
  }
  /** Faces joined into one open shell the way the first of them faces; one face stays as it is. */
  TopoDS_Shape oneSheet(const Shapes& faces, const std::string& words) {
    if (faces.size() == 1) return faces[0];
    BRepBuilderAPI_Sewing sew(1e-5, true, true, true, false);
    for (const auto& f : faces) sew.Add(f);
    sew.Perform(Message_ProgressRange());
    const Shapes shells = unique(sew.SewedShape(), TopAbs_SHELL);
    if (shells.size() != 1) throw Error("Thicken: " + words + " is " + std::to_string(std::max<size_t>(shells.size(), 2)) + " separate pieces: thicken each on its own");
    const TopoDS_Shape sh = shells[0], f0 = faces[0], g0 = sew.IsModified(f0) ? sew.Modified(f0) : f0;
    TopoDS_Shape inShell = g0;
    for (const auto& x : unique(sh, TopAbs_FACE)) if (x.IsSame(g0)) { inShell = x; break; }
    TopoDS_Shape e, e0;
    for (const auto& x : unique(inShell, TopAbs_EDGE)) if (!degenerated(x)) { e = x; break; }
    const V3 at = edgeMiddle(e);
    double best = INFINITY;
    for (const auto& x : unique(f0, TopAbs_EDGE)) if (!degenerated(x)) if (const double d = apart(edgeMiddle(x), at); d < best) { best = d; e0 = x; }
    return dot3(normalAtEdge(e, inShell), normalAtEdge(e0, f0)) < 0 ? sh.Reversed() : sh;
  }
  /** Whether a sheet moved `d` along its normals folds over itself (occt-worker.ts `folds`). */
  bool folds(const TopoDS_Shape& sheet, double d) {
    constexpr int N = 32;
    for (const auto& x : unique(sheet, TopAbs_FACE)) {
      const TopoDS_Face f = TopoDS::Face(x);
      if (BRepAdaptor_Surface(f, true).GetType() == GeomAbs_Plane) continue;
      double u0, u1, v0, v1;
      BRepTools::UVBounds(f, u0, u1, v0, v1);
      BRepGProp_Face g(f, false);
      std::vector<std::vector<V3>> P(N + 1), Q(N + 1);
      for (int i = 0; i <= N; i++)
        for (int j = 0; j <= N; j++) {
          gp_Pnt p;
          gp_Vec n;
          g.Normal(u0 + ((u1 - u0) * i) / N, v0 + ((v1 - v0) * j) / N, p, n);
          const double l = n.Magnitude() > 0 ? n.Magnitude() : 1;
          P[i].push_back({p.X(), p.Y(), p.Z()});
          Q[i].push_back({p.X() + (d * n.X()) / l, p.Y() + (d * n.Y()) / l, p.Z() + (d * n.Z()) / l});
        }
      auto turns = [&](int i, int j, int k, int m) {
        const V3 &p = P[i][j], &q = P[k][m], &r = Q[i][j], &s = Q[k][m];
        const V3 u = {q[0] - p[0], q[1] - p[1], q[2] - p[2]}, w = {s[0] - r[0], s[1] - r[1], s[2] - r[2]};
        const double uu = dot3(u, u);
        return uu > 1e-18 && dot3(u, w) < 1e-6 * uu;
      };
      for (int i = 0; i <= N; i++)
        for (int j = 0; j <= N; j++)
          if ((i < N && turns(i, j, i + 1, j)) || (j < N && turns(i, j, i, j + 1)))
            if (distance(P[i][j], x) < 1e-6) return true;
    }
    return false;
  }
  /** A sheet moved `d` along its normals (occt-worker.ts `offsetSheet`). */
  TopoDS_Shape offsetSheet(const TopoDS_Shape& sheet, double d) {
    const bool bent = creased(sheet);
    BRepOffsetAPI_MakeOffsetShape mk;
    try {
      if (folds(sheet, d)) throw Error("folds");
      if (bent) mk.PerformByJoin(sheet, d, 1e-5, BRepOffset_Skin, false, false, GeomAbs_Intersection, false, Message_ProgressRange());
      else mk.PerformBySimple(sheet, d);
      if (!mk.IsDone()) throw Error("not done");
      const TopoDS_Shape shape = mk.Shape();
      if (count(shape, TopAbs_FACE) < count(sheet, TopAbs_FACE)) throw Error("faces lost");
      return shape;
    } catch (...) {
      throw Error("Thicken: the surface can't be offset by " + r3(std::fabs(d)) + " mm " + (d > 0 ? "out" : "in") + " (a bend tighter than that on that side, or " + (bent ? "faces at an angle whose offsets don't meet again" : "a sharp point, is the usual cause") + "). Try the other side or a smaller distance.");
    }
  }
  struct Layer {
    TopoDS_Shape solid;
    Shapes near, far, walls;
  };
  /** The solid between a sheet and its copy `d` away (occt-worker.ts `sheetLayer`). */
  Layer sheetLayer(const TopoDS_Shape& sheet, double d) {
    TopoDS_Shape solid;
    const std::string dw = r3(std::fabs(d));
    if (folds(sheet, d)) offsetSheet(sheet, d);  // the same failure, in words
    if (!creased(sheet)) {
      BRepOffsetAPI_MakeThickSolid mk;
      try {
        mk.MakeThickSolidBySimple(sheet, d);
        if (mk.IsDone()) { const Shapes s = unique(mk.Shape(), TopAbs_SOLID); if (!s.empty()) solid = s[0]; }
      } catch (...) { /* said below */ }
      if (solid.IsNull()) offsetSheet(sheet, d);  // the same failure, in words
      if (solid.IsNull()) throw Error("Thicken: the surface and its copy " + dw + " mm away don't close into a solid");
    } else {
      const TopoDS_Shape off = offsetSheet(sheet, d);
      BRepBuilderAPI_Sewing sew(1e-5, true, true, true, false);
      sew.Add(sheet);
      sew.Add(off);
      const auto loops = openLoops(sheet), others = openLoops(off);
      auto mid = [](const Loop& l) {
        V3 o{};
        for (size_t k = 0; k < 3; k++) { double s = 0; for (const auto& p : l.points) s = s + p[k]; o[k] = s / static_cast<double>(l.points.size()); }
        return o;
      };
      for (const auto& l : loops) {
        const V3 c = mid(l);
        const Loop* o = nullptr;
        double best = INFINITY;
        for (const auto& x : others) if (const double q = apart(mid(x), c); !o || q < best) { o = &x; best = q; }
        if (!o || o->edges.size() != l.edges.size()) throw Error("Thicken: the walls round the surface's edge can't be made; thicken its faces one by one");
        for (const auto& e : l.edges) {
          const V3 p = edgeMiddle(e);
          TopoDS_Shape to;
          double bd = INFINITY;
          for (const auto& x : o->edges) if (const double q = apart(edgeMiddle(x), p); to.IsNull() || q < bd) { to = x; bd = q; }
          const auto a = edgeEnds(e), b = edgeEnds(to);
          BRepOffsetAPI_ThruSections wall(false, true, 1e-6);
          wall.AddWire(BRepBuilderAPI_MakeWire(TopoDS::Edge(e)).Wire());
          const bool same = apart(a.first, b.first) + apart(a.second, b.second) <= apart(a.first, b.second) + apart(a.second, b.first) + 1e-9;
          wall.AddWire(BRepBuilderAPI_MakeWire(TopoDS::Edge(same ? to : to.Reversed())).Wire());
          wall.CheckCompatibility(false);
          wall.Build(Message_ProgressRange());
          for (const auto& f : unique(wall.Shape(), TopAbs_FACE)) sew.Add(f);
        }
      }
      sew.Perform(Message_ProgressRange());
      const Shapes shells = unique(sew.SewedShape(), TopAbs_SHELL);
      if (shells.size() != 1 || sew.NbFreeEdges() > 0) throw Error("Thicken: the surface and its copy " + dw + " mm away don't close into a solid; thicken its faces one by one");
      solid = ShapeFix_Solid().SolidFromShell(TopoDS::Shell(shells[0]));
    }
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    Layer out;
    out.solid = solid;
    for (const auto& g : unique(solid, TopAbs_FACE)) {
      const double x = distance(interior(g), sheet);
      (x < 1e-5 ? out.near : x > std::fabs(d) - 1e-5 ? out.far : out.walls).push_back(g);
    }
    if (out.far.empty() || !BRepCheck_Analyzer(solid, true, false, false).IsValid())
      throw Error("Thicken: the surface can't be " + dw + " mm thick " + (d > 0 ? "out" : "in") + ": a bend tighter than that on that side folds over itself. Try the other side or less thickness.");
    return out;
  }

  /** A sheet made larger past its open edges (occt-worker.ts `extendSheet`). */
  Sheet extendSheet(const Sheet& S, const std::string& surface, double d, const std::optional<V3>& at) {
    if (!(d > 0)) throw Error("Extend: how far must be more than zero");
    std::vector<std::pair<TopoDS_Shape, TopoDS_Shape>> open;  // edge, its face
    for (const auto& l : openLoops(S.shape)) for (size_t i = 0; i < l.edges.size(); i++) open.emplace_back(l.edges[i], l.faces[i]);
    if (open.empty()) throw Error("Extend: " + surface + " has no open edges (it is closed)");
    if (at) {
      size_t k = 0;
      double best = INFINITY;
      for (size_t i = 0; i < open.size(); i++) if (const double q = distance(*at, open[i].first); q < best) { best = q; k = i; }
      open = {open[k]};
    }
    const Shapes faces = unique(S.shape, TopAbs_FACE);
    Shapes made;
    for (const auto& f0 : faces) made.push_back(extendFace(f0, open, d, S.names));
    ShapeSet from;
    for (const auto& f : faces) from.add(f);
    auto named = [&](const Shapes& g) {
      Names names;
      for (const auto& [k, v] : S.names.v) {
        Shapes fs;
        for (const auto& f : v.faces) { const int i = from.indexOf(f); fs.push_back(i < 0 ? f : g[static_cast<size_t>(i)]); }
        names.set(k, Name{v.feature, fs});
      }
      return names;
    };
    if (made.size() == 1) return {made[0], named(made)};
    BRepBuilderAPI_Sewing sew(1e-5, true, true, true, false);
    for (const auto& f : made) sew.Add(f);
    sew.Perform(Message_ProgressRange());
    const TopoDS_Shape shape = sew.SewedShape();
    Shapes sewn;
    for (const auto& f : made) sewn.push_back(sew.IsModified(f) ? sew.Modified(f) : f);
    return {shape, remap(nullptr, named(sewn), shape)};
  }
  TopoDS_Shape extendFace(const TopoDS_Shape& f0, const std::vector<std::pair<TopoDS_Shape, TopoDS_Shape>>& open, double d, const Names& names) {
    const TopoDS_Face f = TopoDS::Face(f0);
    Shapes mine;
    for (const auto& [e, g] : open) if (g.IsSame(f0)) mine.push_back(e);
    if (mine.empty()) return f0;
    double u0, u1, v0, v1;
    BRepTools::UVBounds(f, u0, u1, v0, v1);
    BRepBuilderAPI_MakeFace plain(BRep_Tool::Surface(f), u0, u1, v0, v1, 1e-7);
    const double area = gp(f, 'a').Mass();
    if (plain.IsDone() && std::fabs(gp(plain.Face(), 'a').Mass() - area) < 1e-6 * area) {
      bool side[4] = {false, false, false, false};
      for (const auto& e : mine) {
        BRepAdaptor_Curve2d c(TopoDS::Edge(e), f);
        const gp_Pnt2d p = c.Value((c.FirstParameter() + c.LastParameter()) / 2);
        const double near[4] = {(p.X() - u0) / (u1 - u0), (u1 - p.X()) / (u1 - u0), (p.Y() - v0) / (v1 - v0), (v1 - p.Y()) / (v1 - v0)};
        int k = 0;
        for (int i = 1; i < 4; i++) if (std::fabs(near[i]) < std::fabs(near[k])) k = i;
        side[k] = true;
      }
      TopoDS_Face out;
      BRepLib::ExtendFace(f, d, side[0], side[1], side[2], side[3], out);
      if (!out.IsNull()) return f0.Orientation() == TopAbs_REVERSED && out.Orientation() != f0.Orientation() ? out.Reversed() : TopoDS_Shape(out);
    }
    if (surfaceOf(f0) != static_cast<int>(GeomAbs_Plane)) throw Error("Extend: " + faceLabel(f0, names) + " is curved and trimmed to an outline of its own, so there is no side to carry on: extend the surface before it's trimmed");
    const Shapes edges = unique(f0, TopAbs_EDGE);
    if (mine.size() == edges.size()) {
      if (unique(f0, TopAbs_WIRE).size() > 1) throw Error("Extend: " + faceLabel(f0, names) + " has a hole; say which edge to extend (a point near it)");
      BRepOffsetAPI_MakeOffset mk(f, GeomAbs_Intersection, false);
      mk.Perform(d, 0);
      Shapes w;
      if (mk.IsDone()) w = unique(mk.Shape(), TopAbs_WIRE);
      if (w.empty()) throw Error("Extend: the outline of " + faceLabel(f0, names) + " can't grow by " + r3(d) + " mm");
      return BRepBuilderAPI_MakeFace(TopoDS::Wire(w[0]), true).Face();
    }
    // Straight edges of a flat face: a strip on each, one face with it.
    const V3 n = describe(f0).normal;
    TopoDS_Shape shape = f0;
    auto cross = [](const V3& a, const V3& b) { return V3{a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; };
    for (const auto& e : mine) {
      const auto [p, q] = edgeEnds(e);
      const double L = apart(q, p);
      if (std::fabs(gp(e, 'l').Mass() - L) > 1e-6) throw Error("Extend: that edge of " + faceLabel(f0, names) + " is curved; extend all its open edges instead (no point)");
      const V3 t = {(q[0] - p[0]) / L, (q[1] - p[1]) / L, (q[2] - p[2]) / L};
      V3 o = cross(t, n);
      const V3 m = edgeMiddle(e);
      if (distance({m[0] + 1e-3 * o[0], m[1] + 1e-3 * o[1], m[2] + 1e-3 * o[2]}, f0) < 5e-4) o = {-o[0], -o[1], -o[2]};  // out of the face
      auto by = [&](const V3& a) { return V3{a[0] + d * o[0], a[1] + d * o[1], a[2] + d * o[2]}; };
      // Wound as the face is, or the two aren't merged into one.
      const TopoDS_Face strip = polygonFace(dot3(cross(t, o), n) > 0 ? std::vector<V3>{p, q, by(q), by(p)} : std::vector<V3>{p, by(p), by(q), q});
      BRepAlgoAPI_Fuse op(shape, strip, Message_ProgressRange());
      shape = unify(op.Shape(), {}).first;
    }
    const Shapes fs = unique(shape, TopAbs_FACE);
    if (fs.size() != 1) throw Error("Extend: " + faceLabel(f0, names) + " couldn't be made larger there");
    return fs[0];
  }

  // ── A pad or pocket laid on a curved face (occt-worker.ts `wrapped`, `projected`; Niulang 0241) ──

  using Q2 = std::array<double, 2>;
  /** One element of the outline as a flat cubic curve, with the places on it the host worked out (0, 1/3, 1/2, 2/3 of it). */
  struct Flat {
    std::string element;
    std::vector<Q2> poles;
    std::vector<double> knots, mults;
    std::array<Q2, 4> at{};
  };
  struct FlatRegion {
    std::vector<Flat> outer;
    std::vector<std::vector<Flat>> holes;
    std::vector<const Flat*> all() const {
      std::vector<const Flat*> out;
      for (const auto& c : outer) out.push_back(&c);
      for (const auto& h : holes) for (const auto& c : h) out.push_back(&c);
      return out;
    }
  };
  static std::vector<FlatRegion> readOutline(const qjson::Value* v) {
    auto q2 = [](const qjson::Value& q) { return Q2{q.a.at(0).n, q.a.at(1).n}; };
    auto loop = [&](const qjson::Value& l) {
      std::vector<Flat> out;
      for (const auto& c : l.a) {
        Flat f;
        f.element = strOf(c, "element");
        for (const auto& p : c.get("poles")->a) f.poles.push_back(q2(p));
        f.knots = nums(c.get("knots"));
        f.mults = nums(c.get("mults"));
        for (size_t i = 0; i < 4; i++) f.at[i] = q2(c.get("at")->a.at(i));
        out.push_back(std::move(f));
      }
      return out;
    };
    std::vector<FlatRegion> out;
    if (v) for (const auto& r : v->a) {
      FlatRegion g;
      g.outer = loop(*r.get("outer"));
      for (const auto& h : r.get("holes")->a) g.holes.push_back(loop(h));
      out.push_back(std::move(g));
    }
    return out;
  }
  static std::string placeOf(const Q2& q) { return "(" + r3(q[0]) + ", " + r3(q[1]) + ")"; }
  /** Three places of every element, on the face as `at` puts them: all of them must be on it. */
  template <class At> void covers(const FlatRegion& r, const Shapes& faces, const std::string& ref, At at) {
    for (const Flat* c : r.all()) for (const size_t k : {size_t(0), size_t(1), size_t(3)}) {
      const TopoDS_Shape v = at(c->at[k]);
      double off = INFINITY;
      for (const auto& f : faces) { BRepExtrema_DistShapeShape x(v, f); if (x.IsDone()) off = std::min(off, x.Value()); }
      if (off > 1e-5) throw Error("the sketch runs off " + ref + ": " + c->element + " is past its edge at " + placeOf(c->at[k]) + " in the sketch" + (std::isfinite(off) ? ", by " + r3(off) + " mm" : "") + ". Move it or make it smaller");
    }
  }
  Made wrapped(const PSketch& sk, const qjson::Value& st, int sign, const Names& names, const TopoDS_Shape& body) {
    const std::string word = sign == 1 ? "pad" : "pocket", ref = strOf(st, "onto");
    if (body.IsNull()) throw Error("a " + word + " onto a face needs a body with that face");
    const std::string type = strOf(st, "type", "length"), side0 = strOf(st, "sideType", "one-side");
    const double length = num(st, "length");
    if (type != "length" || side0 != "one-side" || num(st, "taper", 0) != 0 || num(st, "taper2", 0) != 0)
      throw Error("a " + word + " onto a curved face has a length " + (sign == 1 ? "out from" : "into") + " the face and nothing else: One side, no taper, and not to a face or through all");
    if (!(length > 0)) throw Error(std::string("how ") + (sign == 1 ? "far the pad stands out" : "deep the pocket goes") + " must be more than zero");
    const Name* on0 = names.get(ref);
    if (!on0 || on0->faces.empty()) throw Error("the face " + ref + " isn't on the body any more");
    const Shapes faces = on0->faces;
    if (has(st, "outlineError")) throw Error(strOf(st, "outlineError"));
    const std::vector<FlatRegion> outline = readOutline(st.get("outline"));
    if (outline.empty()) throw Error("Creating a face from sketch failed");
    std::vector<Desc> g;
    for (const auto& f : faces) g.push_back(describe(f));
    if (std::all_of(g.begin(), g.end(), [](const Desc& x) { return x.surface == "plane"; })) throw Error(ref + " is flat: an ordinary " + word + " from a sketch on it does this");
    const Desc& g0 = g[0];
    const V3 C = g0.gorigin, A = g0.gdir;
    const double R = g0.radius;
    const bool round = g0.gtype == "axis" && R != 0 && std::all_of(g.begin(), g.end(), [&](const Desc& x) {
      if (x.gtype != "axis" || std::fabs(x.radius - R) > 1e-6 || std::fabs(std::fabs(dot3(x.gdir, A)) - 1) > 1e-9) return false;
      const V3 w = {x.gorigin[0] - C[0], x.gorigin[1] - C[1], x.gorigin[2] - C[2]};
      const double a = dot3(w, A);
      return jshypot({w[0] - a * A[0], w[1] - a * A[1], w[2] - a * A[2]}) < 1e-6;
    });
    const bool rev = boolOf(st, "reversed");
    if (!round) return projected(sk, st, sign, ref, length, rev, faces, outline);

    const double lean = std::fabs(dot3(sk.n, A));
    if (lean > 1e-6) throw Error("to wrap onto " + ref + " the sketch's plane must run along the round face's axis; it leans " + r3((std::asin(std::min(1.0, lean)) * 180) / M_PI) + "°");
    const V3 rel = {sk.origin[0] - C[0], sk.origin[1] - C[1], sk.origin[2] - C[2]};
    const double side = (dot3(rel, sk.n) < -1e-6 ? -1 : 1) * (rev ? -1 : 1);
    const V3 W = {sk.n[0] * side, sk.n[1] * side, sk.n[2] * side};
    const V3 T = {A[1] * W[2] - A[2] * W[1], A[2] * W[0] - A[0] * W[2], A[0] * W[1] - A[1] * W[0]};
    const double M[6] = {dot3(rel, T) / R, dot3(sk.x, T) / R, dot3(sk.y, T) / R, dot3(rel, A), dot3(sk.x, A), dot3(sk.y, A)};
    auto flat = [&](const Q2& q) { return Q2{M[0] + M[1] * q[0] + M[2] * q[1], M[3] + M[4] * q[0] + M[5] * q[1]}; };
    double lo = INFINITY, hi = -INFINITY;
    for (const auto& r : outline) for (const auto& c : r.outer) for (const auto& q : c.poles) { const double a = flat(q)[0]; lo = std::min(lo, a); hi = std::max(hi, a); }
    if (hi - lo > 2 * M_PI - 1e-6) throw Error("the sketch is " + r3((hi - lo) * R) + " mm wide, more than once round " + ref + " (" + r3(2 * M_PI * R) + " mm): make it narrower");
    const double mid = (lo + hi) / 2;
    V3 X{};
    for (size_t i = 0; i < 3; i++) X[i] = -(std::cos(mid) * W[i] + std::sin(mid) * T[i]);  // the seam opposite the middle
    auto on = [&](double rad, const Q2& q) {
      V3 o{};
      for (size_t i = 0; i < 3; i++) o[i] = C[i] + rad * (std::cos(q[0]) * W[i] + std::sin(q[0]) * T[i]) + q[1] * A[i];
      return o;
    };
    for (const auto& r : outline) covers(r, faces, ref, [&](const Q2& q) -> TopoDS_Shape { return BRepBuilderAPI_MakeVertex(pnt(on(R, flat(q)))).Vertex(); });
    // Which side of the face is air: outward on a boss, towards the axis in a hole.
    TopoDS_Shape e0;
    for (const auto& x : unique(faces[0], TopAbs_EDGE)) if (!degenerated(x)) { e0 = x; break; }
    const V3 m0 = edgeMiddle(e0), p0 = {m0[0] - C[0], m0[1] - C[1], m0[2] - C[2]};
    const double pa = dot3(p0, A);
    const int air = dot3(normalAtEdge(e0, faces[0]), {p0[0] - pa * A[0], p0[1] - pa * A[1], p0[2] - pa * A[2]}) > 0 ? 1 : -1;
    // From the face itself: started a little inside it, OCCT's fuse can drop the pad without a word (seen on a boss, 8.0).
    const double from = R, to = R + sign * air * length;
    if (!(to > 1e-6)) throw Error(r3(length) + " mm reaches the middle of " + ref + " (R " + r3(R) + " mm): make it less than " + r3(R) + " mm");
    occ::handle<Geom_CylindricalSurface> surf = new Geom_CylindricalSurface(gp_Ax3(pnt(C), dir(A), dir(X)), from);
    TopoDS_Compound comp;
    BRep_Builder bb;
    bb.MakeCompound(comp);
    Names named;
    auto put = [&](const std::string& role, const std::string& element, const TopoDS_Shape& f) {
      const std::string k = role + " " + element;
      if (Name* had = named.get(k)) had->faces.push_back(f);
      else named.set(k, Name{"", {f}});
    };
    for (const auto& region : outline) {
      auto wire = [&](const std::vector<Flat>& loop) {
        BRepBuilderAPI_MakeWire mw;
        for (const auto& c : loop) {
          std::vector<Q2> P;
          for (const auto& q : c.poles) { const Q2 f = flat(q); P.push_back({M_PI + f[0] - mid, f[1]}); }
          const Q2 a = P.front(), b = P.back();
          const double dx = b[0] - a[0], dy = b[1] - a[1], l = jshypot({dx, dy});
          TopoDS_Edge edge;
          if (l > 0 && std::all_of(P.begin(), P.end(), [&](const Q2& q) { return std::fabs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) <= 1e-12 * l; })) {
            occ::handle<Geom2d_Line> line = new Geom2d_Line(gp_Pnt2d(a[0], a[1]), gp_Dir2d(dx, dy));
            edge = BRepBuilderAPI_MakeEdge(line, surf, 0, l).Edge();
          } else {
            NCollection_Array1<gp_Pnt2d> arr(1, static_cast<int>(P.size()));
            for (size_t i = 0; i < P.size(); i++) arr.SetValue(static_cast<int>(i) + 1, gp_Pnt2d(P[i][0], P[i][1]));
            occ::handle<Geom2d_BSplineCurve> bs = new Geom2d_BSplineCurve(arr, reals(c.knots), ints(c.mults), 3, false);
            edge = BRepBuilderAPI_MakeEdge(bs, surf, c.knots.front(), c.knots.back()).Edge();
          }
          BRepLib::BuildCurves3d(edge);
          mw.Add(edge);
        }
        if (!mw.IsDone()) {
          std::string ids;
          for (size_t i = 0; i < loop.size(); i++) ids += (i ? ", " : "") + loop[i].element;
          throw Error("couldn't join the loop " + ids + " into a wire on " + ref);
        }
        return mw.Wire();
      };
      // Seen from behind, the sketch is mirrored on the face: its loops run the other way round, holes too.
      const auto way = [&](const TopoDS_Wire& w) { return M[1] * M[5] - M[2] * M[4] < 0 ? TopoDS::Wire(w.Reversed()) : w; };
      BRepBuilderAPI_MakeFace mf(surf, way(wire(region.outer)), true);
      for (const auto& h : region.holes) mf.Add(way(wire(h)));
      if (!mf.IsDone()) throw Error("the sketch couldn't be laid on " + ref);
      const TopoDS_Face cap = mf.Face();
      BRepOffsetAPI_MakeThickSolid mk;
      const int inward = cap.Orientation() == TopAbs_REVERSED ? -1 : 1;
      mk.MakeThickSolidBySimple(cap, inward * (to - from));
      TopoDS_Shape solid;
      if (mk.IsDone()) { const Shapes s = unique(mk.Shape(), TopAbs_SOLID); if (!s.empty()) solid = s[0]; }
      if (solid.IsNull()) throw Error("the sketch laid on " + ref + " couldn't be made " + r3(length) + " mm " + (sign == 1 ? "thick" : "deep"));
      if (gprops(solid, 'v') < 0) solid = solid.Reversed();
      bb.Add(comp, solid);
      // Names: the two round faces by their radius, each wall by the cap's edge it stands on.
      std::vector<std::pair<std::string, V3>> mids;
      for (const Flat* c : region.all()) mids.emplace_back(c->element, on(from, flat(c->at[2])));
      ShapeSet idx;
      std::vector<std::string> idOf;
      for (const auto& e : unique(cap, TopAbs_EDGE)) {
        idx.add(e);
        const V3 p = edgeMiddle(e);
        std::string id;
        double best = INFINITY;
        for (const auto& [i, q] : mids) if (const double x = apart(q, p); x < best) { best = x; id = i; }
        idOf.push_back(id);
      }
      for (const auto& f : unique(solid, TopAbs_FACE)) {
        const Desc x = describe(f);
        if (x.gtype == "axis" && std::fabs(std::fabs(dot3(x.gdir, A)) - 1) < 1e-9) {
          if (std::fabs(x.radius - from) < 1e-7) { put("start", "", f); continue; }
          if (std::fabs(x.radius - to) < 1e-7) { put("end", "", f); continue; }
        }
        for (const auto& e : unique(f, TopAbs_EDGE)) if (const int i = idx.indexOf(e); i >= 0) { put("side", idOf[static_cast<size_t>(i)], f); break; }
      }
    }
    return {comp, sideNames(named), outline.size()};
  }
  Made projected(const PSketch& sk, const qjson::Value& st, int sign, const std::string& ref, double length, bool rev, const Shapes& faces, const std::vector<FlatRegion>& outline) {
    const auto layer = thicken(faces, length, sign == 1 ? "out" : "in");
    Bnd_Box box;
    BRepBndLib::Add(layer.first, box, false);
    BRepBndLib::Add(profileFace(sk, 0).first, box, false);
    box.SetGap(0);
    const double len = 2 * std::sqrt(box.SquareExtent());
    std::vector<PSketch> parts;
    for (const auto& p : st.get("parts")->a) parts.push_back(readSketch(&p));
    struct Hit {
      TopoDS_Shape solid;
      double off = 0;
      std::shared_ptr<BRepAlgoAPI_Common> op;
      std::vector<Named> named;
    };
    auto hit = [&](const PSketch& part, int way) -> std::optional<Hit> {
      const PrismOut pr = prism(part, std::nullopt, "one-side", false, way, len);
      auto op = std::make_shared<BRepAlgoAPI_Common>(pr.solid, layer.first, Message_ProgressRange());
      if (!op->IsDone()) return std::nullopt;
      std::optional<Hit> best;
      for (const auto& x : unique(op->Shape(), TopAbs_SOLID)) {
        const V3 c = xyz(gp(x, 'v').CentreOfMass());
        double a = 0;
        for (size_t i = 0; i < 3; i++) a = a + (c[i] - sk.origin[i]) * sk.n[i];
        if (!best || std::fabs(a) < best->off) best = Hit{x, std::fabs(a), op, pr.named};
      }
      return best;
    };
    // The way the face is nearer; reversed, the other way.
    std::vector<std::pair<int, Hit>> ways;
    for (const int d : {-1, 1}) if (auto h = hit(parts.at(0), d)) ways.emplace_back(d, *h);
    std::stable_sort(ways.begin(), ways.end(), [](const auto& a, const auto& b) { return a.second.off < b.second.off; });
    const size_t pick = rev ? 1 : 0;
    if (ways.size() <= pick) throw Error("the sketch, moved straight along its normal, doesn't meet " + ref + (rev && !ways.empty() ? " on that side (turn Reversed off)" : ""));
    const int d = ways[pick].first;
    auto reach = [&](const Q2& q) -> TopoDS_Shape {
      V3 p{}, e{};
      for (size_t i = 0; i < 3; i++) { p[i] = sk.origin[i] + q[0] * sk.x[i] + q[1] * sk.y[i]; e[i] = p[i] + d * len * sk.n[i]; }
      return BRepBuilderAPI_MakeEdge(pnt(p), pnt(e)).Edge();
    };
    TopoDS_Compound comp;
    BRep_Builder bb;
    bb.MakeCompound(comp);
    Names names;
    for (size_t i = 0; i < parts.size(); i++) {
      covers(outline.at(i), faces, ref, reach);
      std::optional<Hit> h = i == 0 ? std::optional<Hit>(ways[pick].second) : hit(parts[i], d);
      if (!h) {
        std::vector<std::string> ids;
        for (const auto& c : outline[i].outer) ids.push_back(c.element);
        throw Error("the sketch, moved straight along its normal, doesn't meet " + ref + " at " + these(ids));
      }
      bb.Add(comp, h->solid);
      Names own;
      for (const auto& n : h->named) if (n.role == "side") own.set("side " + n.element, Name{"", n.faces});
      own.set("end ", Name{"", layer.second});
      for (const auto& [k, v] : remap(h->op.get(), own, h->solid).v) {
        if (v.faces.empty()) continue;
        Shapes fs;
        if (const Name* had = names.get(k)) fs = had->faces;
        fs.insert(fs.end(), v.faces.begin(), v.faces.end());
        names.set(k, Name{"", fs});
      }
    }
    return {comp, sideNames(names), parts.size()};
  }

  /** One surface step's sheet (occt-worker.ts `surfaceStep`; Niulang D0179–D0181, D0204, D0205). */
  Sheet surfaceStep(const qjson::Value& st, const std::string& id, const std::string& op, const Sheets& sheets, const TopoDS_Shape& solid) {
    auto named = [&](const TopoDS_Shape& shape, const std::vector<std::pair<std::string, Shapes>>& pairs) {
      const ShapeSet& faces = index(shape, TopAbs_FACE);
      Sheet out{shape, {}};
      for (const auto& [ref, fs] : pairs) {
        Shapes got;
        for (const auto& f : fs) if (const TopoDS_Shape* x = faces.get(f)) got.push_back(*x);
        if (got.empty()) continue;
        Shapes all;
        if (const Name* n = out.names.get(ref)) all = n->faces;
        all.insert(all.end(), got.begin(), got.end());
        out.names.set(ref, Name{id, all});
      }
      return out;
    };
    if (op == "surface-extrude") {
      const auto [a, b] = padExtent(num(st, "length"), optNum(st, "length2"), strOf(st, "sideType", "one-side"));
      const PSketch sk = readSketch(st.get("sketch"));
      sk.framed();
      const double sg = boolOf(st, "reversed") ? -1 : 1;
      const Wires w = sketchWires(sk, sg * a);
      const double len = (b - a) * sg;
      BRepPrimAPI_MakePrism mk(w.shape, gp_Vec(sk.n[0] * len, sk.n[1] * len, sk.n[2] * len), false, true);
      mk.Build(Message_ProgressRange());
      if (!mk.IsDone()) throw Error("Extrude: could not extrude the sketch as a surface");
      std::vector<std::pair<std::string, Shapes>> pairs;
      for (size_t i = 0; i < w.edges.size(); i++) if (!w.ids[i].empty()) pairs.emplace_back(featureRef(id, "side", w.ids[i]), list(mk.Generated(TopoDS::Edge(w.edges[i]))));
      return named(mk.Shape(), pairs);
    }
    if (op == "surface-revolve") {
      const double angle = num(st, "angle");
      const std::optional<double> angle2 = optNum(st, "angle2");
      const std::string side = strOf(st, "sideType");
      double total = angle, start = 0;
      if (side == "symmetric") start = -angle / 2;
      else if (side == "two-sides") { total = angle + angle2.value_or(0); start = -angle2.value_or(0); }
      if (!(total > 0)) throw Error("Revolve angle must be greater than zero");
      if (total > 360 + 1e-9) throw Error("Angle of revolution too large");
      const double sg = boolOf(st, "reversed") ? -1 : 1;
      const qjson::Value* axis = st.get("axis");
      if (!axis || axis->kind != qjson::Value::Object) throw Error("Cannot read properties of undefined (reading 'origin')");
      const V3 ad = v3(axis->get("dir"));
      const gp_Ax1 ax(pnt(v3(axis->get("origin"))), dir({sg * ad[0], sg * ad[1], sg * ad[2]}));
      const PSketch sk = readSketch(st.get("sketch"));
      const Wires w = sketchWires(sk, 0);
      TopoDS_Shape base = w.shape;
      std::optional<BRepBuilderAPI_Transform> moved;
      if (start) {
        gp_Trsf tr;
        tr.SetRotation(ax, (start * M_PI) / 180);
        moved.emplace(w.shape, tr, true, false);
        base = moved->Shape();
      }
      BRepPrimAPI_MakeRevol mk(base, ax, (std::min(total, 360.0) * M_PI) / 180, true);
      mk.Build(Message_ProgressRange());
      if (!mk.IsDone()) throw Error("Revolve: could not revolve the sketch as a surface");
      std::vector<std::pair<std::string, Shapes>> pairs;
      for (size_t i = 0; i < w.edges.size(); i++) {
        if (w.ids[i].empty()) continue;
        const TopoDS_Shape e2 = moved ? moved->ModifiedShape(w.edges[i]) : w.edges[i];
        pairs.emplace_back(featureRef(id, "side", w.ids[i]), list(mk.Generated(TopoDS::Edge(e2))));
      }
      return named(mk.Shape(), pairs);
    }
    if (op == "fill") {
      Shapes edges;
      ShapeSet support;
      std::vector<std::pair<TopoDS_Shape, std::string>> supportOf;
      if (const qjson::Value* ev = st.get("edges"))
        for (const auto& c : ev->a) {
          const Loop loop = curveLoop(c, sheets);
          edges.insert(edges.end(), loop.edges.begin(), loop.edges.end());
          const std::string order = c.get("surface") ? strOf(c, "continuity") : "";
          if (order.empty() || order == "C0") continue;
          if (loop.faces.empty()) throw Error("Fill: G1 / G2 is for a surface's open edges (a sketch's curve has no face to be tangent to)");
          for (size_t i = 0; i < loop.edges.size(); i++) { support.add(loop.edges[i]); supportOf.emplace_back(loop.faces[i], order); }
        }
      const WireOut wo = wireOf(edges, "Fill");
      if (!wo.closed) throw Error("Fill: the edges don't close into one loop (a fill surface needs a closed boundary)");
      const bool smooth = !supportOf.empty();
      TopoDS_Shape face;
      if (!smooth) {
        try {
          BRepBuilderAPI_MakeFace mf(wo.wire, true);
          if (mf.IsDone()) face = mf.Face();
        } catch (...) {
          face.Nullify();
        }
      }
      if (face.IsNull()) {
        BRepOffsetAPI_MakeFilling mk(3, 15, 2, false, 0.00001, 0.0001, 0.01, 0.1, 8, 9);
        bool g2 = false;
        for (const auto& x : supportOf) if (x.second == "G2") g2 = true;
        if (smooth) {
          for (const auto& e : wo.ordered) {
            const int i = support.indexOf(e);
            if (i < 0) mk.Add(TopoDS::Edge(e), GeomAbs_C0, true);
            // G2 goes as C1 (the curvature order in this OCCT's integer, as occt-worker.ts explains).
            else mk.Add(TopoDS::Edge(e), TopoDS::Face(supportOf[static_cast<size_t>(i)].first), supportOf[static_cast<size_t>(i)].second == "G2" ? GeomAbs_C1 : GeomAbs_G1, true);
          }
        } else
          for (const auto& e : unique(wo.wire, TopAbs_EDGE)) mk.Add(TopoDS::Edge(e), GeomAbs_C0, true);
        try {
          mk.Build(Message_ProgressRange());
        } catch (...) {
        }
        if (!mk.IsDone()) throw Error(std::string("Fill: failed to create a face from constraints") + (g2 ? " (G2 can't always be met: try G1, or a loop of more than one edge)" : ""));
        face = mk.Shape();
      }
      return named(face, {{featureRef(id, "face"), unique(face, TopAbs_FACE)}});
    }
    if (op == "boundary") {
      const TopoDS_Face face = boundary(st, sheets);
      return named(face, {{featureRef(id, "face"), {face}}});
    }
    if (op == "ruled") {
      const qjson::Value* cv = st.get("curves");
      const TopoDS_Wire w1 = wireOf(curveLoop(cv->a.at(0), sheets).edges, "Ruled surface, first curve").wire;
      TopoDS_Wire w2 = wireOf(curveLoop(cv->a.at(1), sheets).edges, "Ruled surface, second curve").wire;
      auto at = [&](const TopoDS_Wire& w, double t) {
        BRepAdaptor_CompCurve c(w, false);
        return xyz(c.EvalD0((1 - t) * c.FirstParameter() + t * c.LastParameter()));
      };
      const std::string orient = strOf(st, "orientation", "auto");
      if (orient == "reversed") w2 = TopoDS::Wire(w2.Reversed());
      else if (orient == "auto") {
        const V3 p1 = at(w1, 0.1), p2 = at(w1, 0.9), p3 = at(w2, 0.1), p4 = at(w2, 0.9);
        auto sub = [](const V3& a, const V3& b) { return V3{b[0] - a[0], b[1] - a[1], b[2] - a[2]}; };
        auto cross = [](const V3& a, const V3& b) { return V3{a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]}; };
        const V3 n1 = cross(sub(p1, p2), sub(p1, p3)), n2 = cross(sub(p4, p3), sub(p4, p2));
        if (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] < 0) w2 = TopoDS::Wire(w2.Reversed());
      }
      BRepOffsetAPI_ThruSections ts(false, true, 1e-6);
      ts.CheckCompatibility(false);
      ts.AddWire(w1);
      ts.AddWire(w2);
      ts.Build(Message_ProgressRange());
      if (!ts.IsDone()) throw Error("Ruled surface: could not make it between these curves");
      const TopoDS_Shape shape = ts.Shape();
      return named(shape, {{featureRef(id, "face"), unique(shape, TopAbs_FACE)}});
    }
    // Trim (Niulang D0181).
    const std::string surface = strOf(st, "surface", "undefined");
    const Sheet* S = sheets.get(surface);
    if (!S) throw Error("Trim: " + surface + " isn't an open surface of this body here (not made yet, or knitted already)");
    if (has(st, "extend")) return extendSheet(*S, surface, num(st, "extend"), has(st, "at") ? std::optional<V3>(v3(st.get("at"))) : std::nullopt);
    TopoDS_Shape T;
    const bool bySolid = has(st, "solid");
    const bool remove = boolOf(st, "remove");
    if (bySolid) {
      const std::string sv = strOf(st, "solid");
      const TopoDS_Shape tool = sv == "self" ? solid : importStep(sv);
      if (tool.IsNull() || count(tool, TopAbs_SOLID) == 0) throw Error(sv == "self" ? "Trim: the body has no solid here yet to trim by" : "Trim: that body has no solid to trim by");
      if (has(st, "keep")) {
        const bool in = strOf(st, "keep") == "inside" ? !remove : remove;
        std::unique_ptr<BRepAlgoAPI_BooleanOperation> bo;
        if (in) bo = std::make_unique<BRepAlgoAPI_Common>(S->shape, tool, Message_ProgressRange());
        else bo = std::make_unique<BRepAlgoAPI_Cut>(S->shape, tool, Message_ProgressRange());
        if (!bo->IsDone()) throw Error("Trim: couldn't cut the surface by the solid");
        const TopoDS_Shape out = bo->Shape();
        if (!count(out, TopAbs_FACE)) throw Error("Trim: nothing of " + surface + " is " + (in ? "inside" : "outside") + " the solid");
        Names nm = remap(bo.get(), S->names, out);
        for (size_t i = nm.v.size(); i-- > 0;) if (nm.v[i].second.faces.empty()) nm.erase(nm.v[i].first);
        return {out, nm};
      }
      TopoDS_Compound comp;
      BRep_Builder bb;
      bb.MakeCompound(comp);
      for (const auto& f : unique(tool, TopAbs_FACE)) bb.Add(comp, f);
      T = comp;
    } else {
      const std::string by = strOf(st, "by");
      const Sheet* T0 = has(st, "by") ? sheets.get(by) : nullptr;
      if (!T0) throw Error("Trim: " + (has(st, "by") ? by : std::string("(nothing)")) + " isn't an open surface of this body here (not made yet, or knitted already)");
      if (surface == by) throw Error("Trim: a surface can't trim itself");
      T = T0->shape;
    }
    if (!has(st, "at")) throw Error("Trim: say which piece to keep (a point on it, at), or inside / outside the solid (keep)");
    const V3 at = v3(st.get("at"));
    const std::string byWords = bySolid ? "the solid" : strOf(st, "by");
    NCollection_List<TopoDS_Shape> args, tls;
    args.Append(S->shape);
    tls.Append(T);
    BRepAlgoAPI_Splitter sp;
    sp.SetArguments(args);
    sp.SetTools(tls);
    sp.Build(Message_ProgressRange());
    if (!sp.IsDone()) throw Error("Trim: couldn't split the surface where the other crosses it");
    const Shapes faces = unique(sp.Shape(), TopAbs_FACE);
    if (faces.size() < 2) throw Error("Trim: " + byWords + " doesn't cross " + surface + ", so there is nothing to trim");
    auto onTool = [&](const TopoDS_Shape& e) {
      BRepAdaptor_Curve c(TopoDS::Edge(e));
      const gp_Pnt m = c.Value((c.FirstParameter() + c.LastParameter()) / 2);
      BRepExtrema_DistShapeShape d(BRepBuilderAPI_MakeVertex(m).Vertex(), T);
      return d.IsDone() && d.Value() < 1e-5;
    };
    ShapeSet edgeSet;
    std::vector<std::vector<size_t>> facesOfEdge;
    for (size_t fi = 0; fi < faces.size(); fi++)
      for (const auto& e : unique(faces[fi], TopAbs_EDGE)) {
        const int i = edgeSet.indexOf(e);
        if (i < 0) { edgeSet.add(e); facesOfEdge.push_back({fi}); }
        else if (std::find(facesOfEdge[static_cast<size_t>(i)].begin(), facesOfEdge[static_cast<size_t>(i)].end(), fi) == facesOfEdge[static_cast<size_t>(i)].end()) facesOfEdge[static_cast<size_t>(i)].push_back(fi);
      }
    std::vector<size_t> parent(faces.size());
    for (size_t i = 0; i < faces.size(); i++) parent[i] = i;
    std::function<size_t(size_t)> root = [&](size_t i) -> size_t { return parent[i] == i ? i : (parent[i] = root(parent[i])); };
    for (int i = 0; i < edgeSet.size(); i++) {
      const auto& fs = facesOfEdge[static_cast<size_t>(i)];
      if (fs.size() < 2 || onTool(edgeSet.at(i))) continue;
      for (size_t k = 1; k < fs.size(); k++) parent[root(fs[k])] = root(fs[0]);
    }
    const TopoDS_Vertex p = BRepBuilderAPI_MakeVertex(pnt(at)).Vertex();
    size_t nearest = 0;
    double best = INFINITY;
    for (size_t i = 0; i < faces.size(); i++) {
      BRepExtrema_DistShapeShape d(p, faces[i]);
      const double v = d.IsDone() ? d.Value() : INFINITY;
      if (v < best) { best = v; nearest = i; }
    }
    const size_t group = root(nearest);
    Shapes kept;
    for (size_t i = 0; i < faces.size(); i++) if ((root(i) == group) != remove) kept.push_back(faces[i]);
    if (kept.empty()) throw Error("Trim: nothing of the surface would be left");
    TopoDS_Compound comp;
    BRep_Builder bb;
    bb.MakeCompound(comp);
    for (const auto& f : kept) bb.Add(comp, f);
    Names nm = remap(&sp, S->names, comp);
    for (size_t i = nm.v.size(); i-- > 0;) if (nm.v[i].second.faces.empty()) nm.erase(nm.v[i].first);
    return {comp, nm};
  }

  /** A boundary surface (occt-worker.ts `boundary`; Niulang D0203): 3 or 4 edges, GeomFill's poles reimplemented. */
  struct BCurve {
    std::vector<V3> poles;
    std::vector<double> weights, knots;
    std::vector<int> mults;
    int degree = 1;
  };
  static BCurve bsOf(const occ::handle<Geom_BSplineCurve>& o) {
    BCurve c;
    const int n = o->NbPoles(), k = o->NbKnots();
    const bool rat = o->IsRational();
    for (int i = 1; i <= n; i++) { c.poles.push_back(xyz(o->Pole(i))); c.weights.push_back(rat ? o->Weight(i) : 1); }
    for (int i = 1; i <= k; i++) { c.knots.push_back(o->Knot(i)); c.mults.push_back(o->Multiplicity(i)); }
    c.degree = o->Degree();
    return c;
  }
  static occ::handle<Geom_BSplineCurve> makeB(const BCurve& c) {
    NCollection_Array1<gp_Pnt> P(1, static_cast<int>(c.poles.size()));
    NCollection_Array1<double> W(1, static_cast<int>(c.poles.size()));
    NCollection_Array1<double> K(1, static_cast<int>(c.knots.size()));
    NCollection_Array1<int> M(1, static_cast<int>(c.knots.size()));
    for (size_t i = 0; i < c.poles.size(); i++) { P.SetValue(static_cast<int>(i) + 1, pnt(c.poles[i])); W.SetValue(static_cast<int>(i) + 1, c.weights[i]); }
    for (size_t i = 0; i < c.knots.size(); i++) { K.SetValue(static_cast<int>(i) + 1, c.knots[i]); M.SetValue(static_cast<int>(i) + 1, c.mults[i]); }
    bool rational = false;
    for (double w : c.weights) if (w != 1) rational = true;
    if (rational) return new Geom_BSplineCurve(P, W, K, M, c.degree, false, true);
    return new Geom_BSplineCurve(P, K, M, c.degree, false);
  }
  TopoDS_Face boundary(const qjson::Value& st, const Sheets& sheets) {
    Shapes edges;
    if (const qjson::Value* cv = st.get("curves"))
      for (const auto& c : cv->a) { const Loop l = curveLoop(c, sheets); edges.insert(edges.end(), l.edges.begin(), l.edges.end()); }
    if (edges.size() < 3 || edges.size() > 4)
      throw Error("Boundary surface: takes 3 or 4 edges meeting end to end (these curves have " + std::to_string(edges.size()) + (edges.size() == 2 ? "; between two curves use a ruled surface" : edges.size() > 4 ? "; use a fill for more" : "") + ")");
    const Shapes ordered = wireOf(edges, "Boundary surface").ordered;
    std::vector<BCurve> curves;
    for (const auto& e : ordered) {
      TopLoc_Location loc;
      double u1 = 0, u2 = 0;
      const occ::handle<Geom_Curve> got = BRep_Tool::Curve(TopoDS::Edge(e), loc, u1, u2);
      BRepAdaptor_Curve ad(TopoDS::Edge(e));
      occ::handle<Geom_BSplineCurve> b;
      if (ad.GetType() == GeomAbs_BSplineCurve) {
        b = makeB(bsOf(ad.BSpline()));  // the adaptor's B-spline has the edge's placement applied
        if (u1 > b->FirstParameter() + 1e-12 || u2 < b->LastParameter() - 1e-12) b->Segment(u1, u2);
      } else {
        occ::handle<Geom_TrimmedCurve> trim = new Geom_TrimmedCurve(got, u1, u2, true, true);
        b = makeB(bsOf(GeomConvert::CurveToBSplineCurve(trim, Convert_Polynomial)));
        if (!loc.IsIdentity()) b->Transform(loc.Transformation());
      }
      curves.push_back(bsOf(b));
    }
    auto dist = [](const V3& a, const V3& b) { return jshypot({a[0] - b[0], a[1] - b[1], a[2] - b[2]}); };
    auto first = [](const BCurve& c) { return c.poles.front(); };
    auto last = [](const BCurve& c) { return c.poles.back(); };
    auto reversed = [](const BCurve& c) {
      BCurve r = c;
      const double a = c.knots.front(), b = c.knots.back();
      std::reverse(r.poles.begin(), r.poles.end());
      std::reverse(r.weights.begin(), r.weights.end());
      std::reverse(r.knots.begin(), r.knots.end());
      for (auto& x : r.knots) x = a + b - x;
      std::reverse(r.mults.begin(), r.mults.end());
      return r;
    };
    const double tol = 1e-7;  // Precision::Confusion()
    if (curves.size() == 3) {
      const BCurve c1 = curves[0], c2 = curves[1], c3 = curves[2];
      auto touches = [&](const V3& p) { return dist(p, first(c2)) <= tol || dist(p, last(c2)) <= tol; };
      const V3 a = touches(first(c1)) ? last(c1) : first(c1);
      const V3 b = touches(first(c3)) ? last(c3) : first(c3);
      BCurve c4;
      c4.poles = {a, b};
      c4.weights = {1, 1};
      c4.knots = {c2.knots.front(), c2.knots.back()};
      c4.mults = {2, 2};
      c4.degree = 1;
      curves.push_back(c4);
    }
    std::vector<BCurve> gc = curves;
    for (int i = 1; i <= 3; i++) {
      bool found = false;
      for (int j = i; j <= 3 && !found; j++) {
        if (dist(first(gc[static_cast<size_t>(j)]), last(gc[static_cast<size_t>(i - 1)])) < tol) found = true;
        else if (dist(last(gc[static_cast<size_t>(j)]), last(gc[static_cast<size_t>(i - 1)])) < tol) { gc[static_cast<size_t>(j)] = reversed(gc[static_cast<size_t>(j)]); found = true; }
        if (found) std::swap(gc[static_cast<size_t>(i)], gc[static_cast<size_t>(j)]);
      }
      if (!found) throw Error("Boundary surface: the curves don't meet end to end");
    }
    BCurve cc1 = gc[0], cc2 = gc[1], cc3 = reversed(gc[2]), cc4 = reversed(gc[3]);
    auto raise = [&](const BCurve& c, int d) {
      if (c.degree >= d) return c;
      occ::handle<Geom_BSplineCurve> o = makeB(c);
      o->IncreaseDegree(d);
      return bsOf(o);
    };
    auto same = [&](BCurve x, BCurve y) {
      auto map = [](BCurve c, double a, double b) {
        const double c0 = c.knots.front(), c1 = c.knots.back();
        for (size_t i = 0; i < c.knots.size(); i++) c.knots[i] = i == 0 ? a : i == c.knots.size() - 1 ? b : a + ((c.knots[i] - c0) * (b - a)) / (c1 - c0);
        return c;
      };
      const double rx = x.knots.back() - x.knots.front(), ry = y.knots.back() - y.knots.front();
      if (rx >= ry) y = map(y, x.knots.front(), x.knots.back());
      else x = map(x, y.knots.front(), y.knots.back());
      auto ins = [&](const BCurve& c, const BCurve& other) {
        occ::handle<Geom_BSplineCurve> o = makeB(c);
        NCollection_Array1<double> K(1, static_cast<int>(other.knots.size()));
        NCollection_Array1<int> M(1, static_cast<int>(other.knots.size()));
        for (size_t i = 0; i < other.knots.size(); i++) { K.SetValue(static_cast<int>(i) + 1, other.knots[i]); M.SetValue(static_cast<int>(i) + 1, other.mults[i]); }
        o->InsertKnots(K, M, 1e-9, false);
        return bsOf(o);
      };
      return std::make_pair(ins(x, y), ins(y, x));
    };
    auto pair = [&](const BCurve& a, const BCurve& b, int minDegree) { const int d = std::max({a.degree, b.degree, minDegree}); return same(raise(a, d), raise(b, d)); };
    std::tie(cc1, cc3) = pair(cc1, cc3, 1);
    std::tie(cc2, cc4) = pair(cc2, cc4, 1);
    const std::string style = strOf(st, "style");
    if (style == "coons") {
      if (cc1.poles.size() < 4) std::tie(cc1, cc3) = pair(cc1, cc3, 3);
      if (cc2.poles.size() < 4) std::tie(cc2, cc4) = pair(cc2, cc4, 3);
    }
    const size_t NU = cc1.poles.size(), NV = cc2.poles.size();
    std::vector<std::vector<V3>> P(NU, std::vector<V3>(NV, V3{0, 0, 0}));
    std::vector<std::vector<double>> W(NU, std::vector<double>(NV, 1));
    for (size_t i = 0; i < NU; i++) { P[i][0] = cc1.poles[i]; P[i][NV - 1] = cc3.poles[i]; W[i][0] = cc1.weights[i]; W[i][NV - 1] = cc3.weights[i]; }
    for (size_t j = 0; j < NV; j++) { P[0][j] = cc4.poles[j]; P[NU - 1][j] = cc2.poles[j]; W[0][j] = cc4.weights[j]; W[NU - 1][j] = cc2.weights[j]; }
    auto lin = [](const std::vector<std::pair<double, V3>>& terms) {
      V3 out{};
      for (int k = 0; k < 3; k++) { double s = 0; for (const auto& [c, p] : terms) s = s + c * p[k]; out[k] = s; }
      return out;
    };
    auto hermite = [](size_t n) {
      std::vector<double> F = {1, 1, 0, 0}, G = {0, 0, 1, 1};
      auto up = [](const std::vector<double>& c) {
        const size_t m = c.size();
        std::vector<double> r(m + 1);
        for (size_t i = 0; i <= m; i++) r[i] = i == 0 ? c[0] : i == m ? c[m - 1] : (static_cast<double>(i) / m) * c[i - 1] + (1 - static_cast<double>(i) / m) * c[i];
        return r;
      };
      while (F.size() < n) { F = up(F); G = up(G); }
      return std::make_pair(F, G);
    };
    const auto hu = hermite(NU), hv = hermite(NV);
    const V3 p00 = P[0][0], p0n = P[0][NV - 1], pn0 = P[NU - 1][0], pnn = P[NU - 1][NV - 1];
    for (size_t j = 1; j + 1 < NV; j++)
      for (size_t i = 1; i + 1 < NU; i++) {
        const double pu = static_cast<double>(i) / (NU - 1), pv = static_cast<double>(j) / (NV - 1), pu1 = 1 - pu, pv1 = 1 - pv;
        const V3 b1 = cc1.poles[i], b3 = cc3.poles[i], b2 = cc2.poles[j], b4 = cc4.poles[j];
        const double w1 = cc1.weights[i], w3 = cc3.weights[i], w2 = cc2.weights[j], w4 = cc4.weights[j];
        if (style == "stretched") {
          P[i][j] = lin({{pv1, b1}, {pv, b3}, {pu, b2}, {pu1, b4}, {-pu1 * pv1, cc1.poles[0]}, {-pu * pv1, cc2.poles[0]}, {-pu * pv, cc3.poles[NU - 1]}, {-pu1 * pv, cc4.poles[NV - 1]}});
          W[i][j] = 0.5 * (pv1 * w1 + pv * w3 + pu * w2 + pu1 * w4);
        } else if (style == "curved") {
          P[i][j] = lin({{pv1 / 2, b1}, {pv / 2, b3}, {pu / 2, b2}, {pu1 / 2, b4}});
          W[i][j] = (pv1 * w1 + pv * w3 + pu * w2 + pu1 * w4) / 2;
        } else {
          const double fu = hu.first[i], gu = hu.second[i], fv = hv.first[j], gv = hv.second[j];
          P[i][j] = lin({{fv, b1}, {gv, b3}, {fu, b4}, {gu, b2}, {-fu * fv, p00}, {-fu * gv, p0n}, {-gu * fv, pn0}, {-gu * gv, pnn}});
          W[i][j] = pv1 * w1 + pv * w3 + pu * w2 + pu1 * w4 - (pu1 * pv1 * cc1.weights[0] + pu * pv1 * cc2.weights[0] + pu * pv * cc3.weights[NU - 1] + pu1 * pv * cc4.weights[NV - 1]);
        }
      }
    bool rational = false, bad = false;
    for (const auto& r : W) for (double w : r) { if (std::fabs(w - 1) > 1e-15) rational = true; if (!(w > 0)) bad = true; }
    if (rational && bad) throw Error("Boundary surface: the curves' weights blend to zero or less inside; try another style");
    NCollection_Array2<gp_Pnt> AP(1, static_cast<int>(NU), 1, static_cast<int>(NV));
    NCollection_Array2<double> AW(1, static_cast<int>(NU), 1, static_cast<int>(NV));
    for (size_t i = 0; i < NU; i++) for (size_t j = 0; j < NV; j++) { AP.SetValue(static_cast<int>(i) + 1, static_cast<int>(j) + 1, pnt(P[i][j])); AW.SetValue(static_cast<int>(i) + 1, static_cast<int>(j) + 1, W[i][j]); }
    auto arr = [](const std::vector<double>& xs) { NCollection_Array1<double> a(1, static_cast<int>(xs.size())); for (size_t i = 0; i < xs.size(); i++) a.SetValue(static_cast<int>(i) + 1, xs[i]); return a; };
    auto arri = [](const std::vector<int>& xs) { NCollection_Array1<int> a(1, static_cast<int>(xs.size())); for (size_t i = 0; i < xs.size(); i++) a.SetValue(static_cast<int>(i) + 1, xs[i]); return a; };
    occ::handle<Geom_BSplineSurface> surf = rational
      ? new Geom_BSplineSurface(AP, AW, arr(cc1.knots), arr(cc2.knots), arri(cc1.mults), arri(cc2.mults), cc1.degree, cc2.degree, false, false)
      : new Geom_BSplineSurface(AP, arr(cc1.knots), arr(cc2.knots), arri(cc1.mults), arri(cc2.mults), cc1.degree, cc2.degree, false, false);
    BRepBuilderAPI_MakeFace mf(surf, cc1.knots.front(), cc1.knots.back(), cc2.knots.front(), cc2.knots.back(), 1e-7);
    if (!mf.IsDone()) throw Error("Boundary surface: face unable to be constructed");
    return mf.Face();
  }

  /** Knit (Niulang D0181): the surfaces sewn (BRepBuilderAPI_Sewing), into a solid (ShapeFix_Solid) or one sheet. */
  struct Knit {
    TopoDS_Shape shape;
    Names names;
    bool solid;
    std::string lines;  // failedEdges' lines JSON when it doesn't close
  };
  Knit knit(const qjson::Value& st, const Sheets& sheets) {
    std::vector<const Sheet*> used;
    if (const qjson::Value* sv = st.get("surfaces"))
      for (const auto& x : sv->a) {
        const Sheet* sh = sheets.get(x.s);
        if (!sh) throw Error("Knit: " + x.s + " isn't an open surface of this body here (not made yet, or knitted already)");
        used.push_back(sh);
      }
    BRepBuilderAPI_Sewing sew(num(st, "tolerance", 1e-7), true, true, true, false);
    for (const auto* x : used) sew.Add(x->shape);
    sew.Perform(Message_ProgressRange());
    const TopoDS_Shape sewed = sew.SewedShape();
    if (sewed.IsNull()) throw Error("Knit: resulting shape is null");
    Names follow;
    for (const auto* x : used)
      for (const auto& [ref, v] : x->names.v) {
        Shapes fs;
        for (const auto& f : v.faces) fs.push_back(sew.IsModifiedSubShape(f) ? sew.ModifiedSubShape(f) : sew.IsModified(f) ? sew.Modified(f) : f);
        follow.set(ref, Name{v.feature, fs});
      }
    const qjson::Value* so = st.get("solid");
    const bool solid = !(so && so->kind == qjson::Value::Bool && !so->b);
    if (!solid) return {sewed, remap(nullptr, follow, sewed), false, ""};
    const int nFree = sew.NbFreeEdges();
    if (nFree > 0) {
      Shapes free;
      for (int i = 1; i <= nFree; i++) free.push_back(sew.FreeEdge(i));
      Knit k{TopoDS_Shape(), {}, true, failedEdgesJson("", free)};
      k.lines = k.lines.substr(k.lines.find("\"lines\":") + 8);
      k.lines.pop_back();
      throw std::make_pair(k.lines, "Knit: the surfaces don't close: " + std::to_string(nFree) + " open edge" + (nFree == 1 ? "" : "s") + " left (shown dashed red). Fill the gaps, trim what sticks out, or knit as a surface (solid off).");
    }
    const Shapes shells = unique(sewed, TopAbs_SHELL);
    if (shells.size() != 1) throw Error("Knit: the surfaces sew into " + std::to_string(shells.size()) + " separate shells, not one closed shell");
    ShapeFix_Solid fix;
    const TopoDS_Solid made = fix.SolidFromShell(TopoDS::Shell(shells[0]));
    return {made, remap(nullptr, follow, made), true, ""};
  }


  // ── direct edits (occt-worker.ts `toolOf`, `without`, `pushPull`, `direct`; Niulang D0049) ──
  struct ToolOf {
    TopoDS_Shape tool;
    bool empty;
    std::function<TopoDS_Shape(const TopoDS_Shape&)> faceIn;
  };
  ToolOf toolOfFaces(const TopoDS_Shape& body, const Shapes& picked, const std::string& what) {
    std::vector<std::pair<TopoDS_Shape, int>> cnt;
    for (const auto& f : picked)
      for (TopExp_Explorer ex(f, TopAbs_EDGE, TopAbs_SHAPE); ex.More(); ex.Next()) {
        const TopoDS_Shape& c = ex.Current();
        auto k = std::find_if(cnt.begin(), cnt.end(), [&](const auto& x) { return x.first.IsSame(c); });
        if (k != cnt.end()) k->second++;
        else cnt.emplace_back(c, 1);
      }
    Shapes open;
    for (const auto& [e, n] : cnt) if (n == 1) open.push_back(e);
    if (open.empty()) throw Error(what + " close on themselves (no edge to heal across); delete the whole body instead");
    auto verts = [&](const TopoDS_Shape& e) { return unique(e, TopAbs_VERTEX); };
    std::vector<Shapes> loops;
    Shapes left = open;
    while (!left.empty()) {
      Shapes loop = {left.front()};
      left.erase(left.begin());
      bool grew = true;
      while (grew) {
        grew = false;
        for (size_t i = 0; i < left.size(); i++) {
          const Shapes vs = verts(left[i]);
          bool touch = false;
          for (const auto& e : loop) {
            for (const auto& v : verts(e)) { for (const auto& w : vs) if (w.IsSame(v)) { touch = true; break; } if (touch) break; }
            if (touch) break;
          }
          if (touch) { loop.push_back(left[i]); left.erase(left.begin() + static_cast<long>(i)); grew = true; i--; }
        }
      }
      loops.push_back(loop);
    }
    occ::handle<BRepBuilderAPI_Sewing> sew = new BRepBuilderAPI_Sewing(1e-6, true, true, true, false);
    for (const auto& f : picked) sew->Add(f);
    for (const auto& loop : loops) {
      BRepBuilderAPI_MakeWire mw;
      Shapes todo = loop;
      mw.Add(TopoDS::Edge(todo.front()));
      todo.erase(todo.begin());
      for (int guard = 0; !todo.empty() && guard < 1000; guard++) {
        std::vector<V3> haveP;
        for (const auto& v : uniqueNow(mw.Wire(), TopAbs_VERTEX)) haveP.push_back(xyz(BRep_Tool::Pnt(TopoDS::Vertex(v))));
        long i = -1;
        for (size_t k = 0; k < todo.size() && i < 0; k++)
          for (const auto& v : verts(todo[k])) {
            const V3 p = xyz(BRep_Tool::Pnt(TopoDS::Vertex(v)));
            bool hit = false;
            for (const auto& q : haveP) if (jshypot({p[0] - q[0], p[1] - q[1], p[2] - q[2]}) < 1e-5) { hit = true; break; }
            if (hit) { i = static_cast<long>(k); break; }
          }
        if (i < 0) break;
        mw.Add(TopoDS::Edge(todo[static_cast<size_t>(i)]));
        todo.erase(todo.begin() + i);
      }
      if (!todo.empty() || !mw.IsDone()) throw Error("the edges around " + what + " don't make closed loops, so the hole can't be healed");
      BRepBuilderAPI_MakeFace mf(mw.Wire(), true);
      if (!mf.IsDone()) throw Error("the hole " + what + " would leave isn't flat (a loop of its edges isn't in one plane); healing that needs OCCT's defeaturing, which isn't in this engine yet (D0049)");
      sew->Add(mf.Face());
    }
    sew->Perform(Message_ProgressRange());
    const Shapes shells = unique(sew->SewedShape(), TopAbs_SHELL);
    if (shells.size() != 1 || sew->NbFreeEdges() > 0) throw Error(what + " and the caps over their edges don't close into one solid (" + std::to_string(sew->NbFreeEdges()) + " edges left open)");
    TopoDS_Shape tool = ShapeFix_Solid().SolidFromShell(TopoDS::Shell(shells[0]));
    const double v = gprops(tool, 'v');
    if (v < 0) tool = tool.Reversed();
    const double size = std::fabs(v);
    if (size < 1e-9) throw Error(what + " bound no volume");
    const double held = gprops(BRepAlgoAPI_Common(body, tool, Message_ProgressRange()).Shape(), 'v') / size;
    if (held > 0.01 && held < 0.99) {
      const double x = held * 100;
      double r = std::floor(x);
      if (x - r >= 0.5) r += 1;
      throw Error(what + " bound a volume that is partly material and partly empty (" + jsNum(r) + "% material); pick the faces of one boss, hole or slot");
    }
    const Shapes toolFaces = unique(tool, TopAbs_FACE);
    return {tool, held <= 0.01, [toolFaces, sew](const TopoDS_Shape& f) -> TopoDS_Shape {
              const TopoDS_Shape m = sew->IsModified(f) ? sew->Modified(f) : f;
              for (const auto& x : toolFaces) if (x.IsSame(m)) return x;
              return TopoDS_Shape();
            }};
  }
  static std::pair<Names, std::vector<std::string>> without(const Names& names, const Shapes& picked) {
    Names out;
    std::vector<std::string> gone;
    for (const auto& [n, v] : names.v) {
      Shapes faces;
      for (const auto& f : v.faces) {
        bool hit = false;
        for (const auto& p : picked) if (p.IsSame(f)) { hit = true; break; }
        if (!hit) faces.push_back(f);
      }
      if (faces.empty() && !v.faces.empty()) gone.push_back(n);
      out.set(n, Name{v.feature, faces});
    }
    return {out, gone};
  }
  std::pair<TopoDS_Shape, Names> booleanNamed(bool fuse, const TopoDS_Shape& a, const TopoDS_Shape& b, const Names& names, const std::string& words) {
    std::unique_ptr<BRepAlgoAPI_BooleanOperation> op;
    if (fuse) op = std::make_unique<BRepAlgoAPI_Fuse>(a, b, Message_ProgressRange());
    else op = std::make_unique<BRepAlgoAPI_Cut>(a, b, Message_ProgressRange());
    if (!op->IsDone()) throw Error(words);
    const TopoDS_Shape s = op->Shape();
    return {s, remap(op.get(), names, s)};
  }
  std::pair<TopoDS_Shape, Names> pushPull(const TopoDS_Shape& cur, const Names& names, const TopoDS_Shape& face, const std::vector<std::string>& refs, double distance) {
    if (surfaceOf(face) != GeomAbs_Plane) throw Error("push/pull works on flat faces for now; for a cylinder or another curved face, use move");
    const V3 n = describe(face).normal;
    BRepPrimAPI_MakePrism prism(TopoDS::Face(face), gp_Vec(n[0] * distance, n[1] * distance, n[2] * distance), false, true);
    prism.Build(Message_ProgressRange());
    if (!prism.IsDone()) throw Error("push/pull: the face couldn't be extruded");
    TopoDS_Shape solid = prism.Shape();
    if (gprops(solid, 'v') < 0) solid = solid.Reversed();
    TopoDS_Shape cap;
    for (const auto& x : unique(solid, TopAbs_FACE)) if (x.IsSame(prism.LastShape())) { cap = x; break; }
    const Names base = without(names, {face}).first;
    Names own = base;
    for (const auto& r : refs) {
      Shapes fs = base.get(r)->faces;
      fs.push_back(cap);
      own.set(r, Name{names.get(r)->feature, fs});
    }
    auto b = booleanNamed(distance > 0, cur, solid, own, distance > 0 ? "push/pull: fusing the extruded face failed" : "push/pull: cutting the face in failed");
    return unify(b.first, b.second);
  }
  struct DirectOut {
    TopoDS_Shape shape;
    Names names;
    std::vector<std::string> removed;
    std::optional<gp_Trsf> moved = std::nullopt;  // the whole body moved (Niulang 0240)
  };
  DirectOut direct(const qjson::Value& st, const TopoDS_Shape& cur, Names& names, const std::string& owner) {
    if (has(st, "checkError")) throw Error(strOf(st, "checkError"));
    const qjson::Value* p = st.get("checked");
    if (!p || p->kind != qjson::Value::Object) throw Error("the native worker needs the direct edit checked by the host");
    const std::string pop = strOf(*p, "op");
    seedNames(names, p->get("seed"), cur, owner);
    std::vector<std::string> refs;
    if (const qjson::Value* fv = st.get("faces")) for (const auto& x : fv->a) refs.push_back(x.s);
    if (isBodyOp(pop)) {
      if (!refs.empty()) throw Error(pop + " takes the whole body, not faces (to move some faces, use " + (pop == "rotate-body" ? "rotate" : "move") + ")");
      const gp_Trsf tr = bodyMove(*p, names, cur);
      const Moved m = movedWith(cur, tr);
      return {oneSolid(m.shape), m.to(names), {}, tr};
    }
    const Shapes picked = faceLinks(refs, names);
    std::vector<std::string> refsOn;
    for (const auto& [r, v] : names.v) {
      bool on = false;
      for (const auto& f : v.faces) { for (const auto& x : picked) if (x.IsSame(f)) { on = true; break; } if (on) break; }
      if (on) refsOn.push_back(r);
    }
    std::string joined;
    for (size_t i = 0; i < refs.size(); i++) joined += (i ? ", " : "") + refs[i];
    const std::string what = refs.size() == 1 ? "the faces of " + refs[0] : "the faces of " + joined;
    const bool flat = picked.size() == 1 && surfaceOf(picked[0]) == GeomAbs_Plane;
    if (pop == "push-pull") {
      if (picked.size() != 1) throw Error("push/pull moves one flat face; " + joined + " " + (refs.size() == 1 ? "is" : "are") + " " + std::to_string(picked.size()) + " faces (use move for several)");
      auto r = pushPull(cur, names, picked[0], refsOn, num(*p, "distance"));
      return {r.first, r.second, {}};
    }
    if (pop == "move" && flat) {
      const V3 n = describe(picked[0]).normal;
      const V3 b = v3(p->get("by"));
      const double along = b[0] * n[0] + b[1] * n[1] + b[2] * n[2];
      const double off = jshypot({b[0] - along * n[0], b[1] - along * n[1], b[2] - along * n[2]});
      if (off > 1e-6) throw Error("one flat face can only move along its normal (that's a push/pull); to slide a feature sideways, pick all its faces (a boss's side and top, a hole's wall)");
      auto r = pushPull(cur, names, picked[0], refsOn, along);
      return {r.first, r.second, {}};
    }
    if (pop == "rotate" && flat) throw Error("tilting one flat face is a draft, which isn't a direct edit yet; to turn a feature, pick all its faces");
    const ToolOf t = toolOfFaces(cur, picked, what);
    const auto rest = without(names, picked);
    auto healed = booleanNamed(t.empty, cur, t.tool, rest.first, "healing where " + what + " were failed");
    auto u = unify(healed.first, healed.second);
    if (pop == "delete-faces") return {oneSolid(u.first), u.second, rest.second};
    gp_Trsf tr;
    if (pop == "move") { const V3 b = v3(p->get("by")); tr.SetTranslation(gp_Vec(b[0], b[1], b[2])); }
    else {
      const qjson::Value* axis = p->get("axis");
      tr.SetRotation(gp_Ax1(pnt(v3(axis->get("origin"))), dir(v3(axis->get("dir")))), (num(*p, "angle") * M_PI) / 180);
    }
    BRepBuilderAPI_Transform mt(t.tool, tr, true, false);
    const TopoDS_Shape moved = mt.Shape();
    const Shapes movedFaces = unique(moved, TopAbs_FACE);
    Names all = u.second;
    for (const auto& r : refsOn) {
      Shapes fs;
      for (const auto& f : names.get(r)->faces) {
        bool inPicked = false;
        for (const auto& x : picked) if (x.IsSame(f)) { inPicked = true; break; }
        if (!inPicked) continue;
        const TopoDS_Shape g = t.faceIn(f);
        if (g.IsNull()) continue;
        const TopoDS_Shape m = mt.ModifiedShape(g);
        for (const auto& x : movedFaces) if (x.IsSame(m)) { fs.push_back(x); break; }
      }
      Shapes faces;
      if (const Name* un = u.second.get(r)) faces = un->faces;
      faces.insert(faces.end(), fs.begin(), fs.end());
      all.set(r, Name{names.get(r)->feature, faces});
    }
    auto placed = booleanNamed(!t.empty, u.first, moved, all, "putting " + what + " back " + (pop == "move" ? "moved" : "turned") + " failed");
    u = unify(placed.first, placed.second);
    return {oneSolid(u.first), u.second, {}};
  }

  /** Pad (occt-worker.ts `pad`): one prism, one solid. */
  void pad(std::string& o, const qjson::Value& params) {
    const PSketch sk = readSketch(params.get("sketch"));
    sk.parsed();
    const double length = num(params, "length");
    PrismOut p = prism(sk, optNum(params, "length2"), strOf(params, "sideType", "one-side"), boolOf(params, "reversed"), 1, length);
    const TopoDS_Shape solid = p.regions > 1 ? oneSolid(p.solid) : p.solid;
    o += "{\"shape\":";
    qjson::str(o, keep(solid));
    o += ",\"props\":";
    props(o, solid);
    o += ",\"faces\":[";
    for (size_t i = 0; i < p.faces.size(); i++) {
      if (i) o += ',';
      o += "{\"role\":";
      qjson::str(o, p.faces[i].role);
      if (!p.faces[i].element.empty()) { o += ",\"element\":"; qjson::str(o, p.faces[i].element); }
      o += ",\"fingerprint\":";
      writeFingerprint(o, p.faces[i].d);
      o += ",\"geometry\":";
      writeGeometry(o, p.faces[i].d);
      o += '}';
    }
    o += "],\"direction\":";
    vec(o, p.direction);
    o += ",\"extent\":[";
    qjson::num(o, p.a);
    o += ',';
    qjson::num(o, p.b);
    o += "]}";
  }

  // ── build (occt-worker.ts `build`) ──
  size_t prefixCap = [] {
    const char* e = std::getenv("NIULANG_ENGINE_CACHE");
    return e && *e ? static_cast<size_t>(std::strtod(e, nullptr)) : 400;
  }();
  std::list<std::pair<std::string, Snapshot>> prefixOrder;  // oldest first
  std::unordered_map<std::string, std::list<std::pair<std::string, Snapshot>>::iterator> prefix;
  void remember(const std::string& k, Snapshot s) {
    if (auto it = prefix.find(k); it != prefix.end()) { prefixOrder.erase(it->second); prefix.erase(it); }
    prefixOrder.emplace_back(k, std::move(s));
    prefix[k] = std::prev(prefixOrder.end());
    while (prefix.size() > prefixCap) {
      prefix.erase(prefixOrder.front().first);
      prefixOrder.pop_front();
    }
  }
  std::optional<Snapshot> recall(const std::string& k) {
    auto it = prefix.find(k);
    if (it == prefix.end()) return std::nullopt;
    Snapshot s = it->second->second;
    remember(k, s);  // newest again
    return s;
  }
  int forget() {
    const int n = static_cast<int>(prefix.size());
    prefix.clear();
    prefixOrder.clear();
    return n;
  }

  static std::string stepOk(const std::string& f, double volume, int faces, double delta) {
    std::string o = "{\"feature\":";
    qjson::str(o, f);
    o += ",\"status\":\"ok\",\"volume\":";
    qjson::num(o, r9(volume));
    o += ",\"faces\":";
    qjson::num(o, faces);
    o += ",\"delta\":";
    qjson::num(o, r9(delta));
    o += '}';
    return o;
  }
  static std::string stepStatus(const std::string& f, const std::string& status, const std::string& error = "") {
    std::string o = "{\"feature\":";
    qjson::str(o, f);
    o += ",\"status\":";
    qjson::str(o, status);
    if (!error.empty()) { o += ",\"error\":"; qjson::str(o, error); }
    o += '}';
    return o;
  }

  Names ownOf(const std::string& id, const std::vector<Named>& named) {
    Names own;
    for (const auto& n : named) own.set(featureRef(id, n.role, n.element), Name{id, n.faces});
    return own;
  }
  Tool toolOf(const std::string& id, const TopoDS_Shape& solid, bool cut, const std::vector<Named>& named) {
    Tool t{solid, cut, {}};
    for (const auto& n : named) t.named.emplace_back(featureRef(id, n.role, n.element), n.faces);
    return t;
  }
  /**
   * A tool joined to (or cut from) the body, or starting it (`cur` null: a pad's or even a pocket's prism is the first
   * solid, as in occt-worker.ts), with the names followed. `noBase`: the error when there is no body (a groove's).
   */
  std::pair<TopoDS_Shape, Names> joinTool(const TopoDS_Shape& cur, const Names& names, const TopoDS_Shape& tool, const Names& own, bool cut,
                                           const char* noBase = nullptr) {
    if (cur.IsNull()) {
      if (noBase) throw Error(noBase);
      TopoDS_Shape next = oneSolid(tool);
      return {next, remap(nullptr, own, next)};
    }
    std::unique_ptr<BRepAlgoAPI_BooleanOperation> op;
    if (cut) op = std::make_unique<BRepAlgoAPI_Cut>(cur, tool, Message_ProgressRange());
    else op = std::make_unique<BRepAlgoAPI_Fuse>(cur, tool, Message_ProgressRange());
    if (!op->IsDone()) throw Error(cut ? "Cut out of base feature failed" : "Fusion with base feature failed");
    TopoDS_Shape next = oneSolid(op->Shape(), [&] { return remap(op.get(), names.with(own), op->Shape()); });
    return {next, remap(op.get(), names.with(own), next)};
  }

  void build(std::string& o, const qjson::Value& params) {
    using clock = std::chrono::steady_clock;
    const auto t0 = clock::now();
    auto msSince = [](clock::time_point a) { return std::round(std::chrono::duration<double, std::milli>(clock::now() - a).count() * 10) / 10; };
    const qjson::Value* stepsV = params.get("steps");
    const qjson::Value* keysV = params.get("keys");
    if (!stepsV || stepsV->kind != qjson::Value::Array || !keysV || keysV->a.size() != stepsV->a.size()) throw Error("build: steps and their keys");
    const auto& steps = stepsV->a;
    TopoDS_Shape cur;
    Names names;
    std::vector<std::pair<std::string, std::string>> results;
    std::optional<std::string> failed, importedBy;
    std::string failedEdges;
    std::optional<double> curVolume;
    std::vector<std::string> timingFeatures;
    std::unordered_map<std::string, Tool> tools;
    Sheets sheets;  // open surfaces (Niulang D0179)
    std::vector<Removed> removed;  // refs a direct edit took away on purpose (D0049)
    size_t from = 0;
    // A pattern needs its features' own solids (D0146), kept only while building: start no later than the first.
    std::set<std::string> patterned;
    for (const auto& s : steps)
      if (strOf(s, "op") == "pattern")
        if (const qjson::Value* fs = s.get("features")) for (const auto& f : fs->a) patterned.insert(f.s);
    long patternAt = -1;
    for (size_t i = 0; i < steps.size(); i++) if (patterned.count(strOf(steps[i], "id"))) { patternAt = static_cast<long>(i); break; }
    for (long i = static_cast<long>(steps.size()) - 1; i >= 0; i--) {
      if (patternAt >= 0 && i + 1 > patternAt) continue;
      auto c = recall(keysV->a[static_cast<size_t>(i)].s);
      if (!c) continue;
      cur = c->cur;
      failed = c->failed;
      failedEdges = c->failedEdges;
      importedBy = c->importedBy;
      curVolume = c->curVolume;
      names = c->names;
      sheets = c->sheets;
      removed = c->removed;
      results = c->steps;
      for (const auto& [f, _] : c->steps) {
        std::string t = "{\"feature\":";
        qjson::str(t, f);
        t += ",\"ms\":0,\"cached\":true}";
        timingFeatures.push_back(t);
      }
      from = static_cast<size_t>(i) + 1;
      break;
    }
    const size_t nSteps = steps.size();
    for (size_t i = from; i < steps.size(); i++) {
      const qjson::Value& st = steps[i];
      const std::string id = strOf(st, "id"), op = strOf(st, "op");
      const std::string title = strOf(st, "title");
      if (progress) progress("building " + (title.empty() ? id : title) + " (feature " + std::to_string(i + 1) + " of " + std::to_string(nSteps) + ")", static_cast<double>(i) / nSteps);
      std::map<std::string, double> stages;
      bool timed = false;
      const auto f0 = clock::now();
      if (has(st, "skip")) results.emplace_back(id, stepStatus(id, strOf(st, "skip")));
      else if (failed) results.emplace_back(id, stepStatus(id, "waiting", "not built: waits for " + *failed + ", which failed"));
      else {
        timed = true;
        auto t = [&](const char* stage, auto f) {
          const auto a = clock::now();
          struct Add {
            std::map<std::string, double>& m;
            const char* s;
            clock::time_point a;
            ~Add() { m[s] += std::chrono::duration<double, std::milli>(clock::now() - a).count(); }
          } add{stages, stage, a};
          return f();
        };
        if (!curVolume) curVolume = t("measure", [&] { return vol(cur); });
        const double before = *curVolume;
        try {
          TopoDS_Shape nextS;
          Names nextNames;
          bool sheetOnly = false;  // a surface step: the solid stays as it was
          if (op == "surface-extrude" || op == "surface-revolve" || op == "fill" || op == "ruled" || op == "boundary" || op == "trim") {
            Sheet sh = t("op", [&] { return surfaceStep(op == "surface-revolve" ? withAxis(st, names, cur) : st, id, op, sheets, cur); });
            const int nf = count(sh.shape, TopAbs_FACE);
            sheets.set(op == "trim" ? strOf(st, "surface", "undefined") : id, std::move(sh));
            results.emplace_back(id, stepOk(id, before, nf, 0));
            sheetOnly = true;
          } else if (op == "knit") {
            Knit k;
            try {
              k = t("op", [&] { return knit(st, sheets); });
            } catch (const std::pair<std::string, std::string>& e) {
              failedEdges = "{\"feature\":";
              qjson::str(failedEdges, id);
              failedEdges += ",\"lines\":" + e.first + "}";
              throw Error(e.second);
            }
            Sheets nextSheets = sheets;
            if (const qjson::Value* sv = st.get("surfaces")) for (const auto& x : sv->a) nextSheets.erase(x.s);
            if (!k.solid) {
              const int nf = count(k.shape, TopAbs_FACE);
              nextSheets.set(id, Sheet{k.shape, k.names});
              sheets = nextSheets;
              results.emplace_back(id, stepOk(id, before, nf, 0));
              sheetOnly = true;
            } else {
              const bool cutK = strOf(st, "operation") == "cut";
              if (cur.IsNull()) {
                if (cutK) throw Error("Base feature's shape is not defined (a knit that cuts needs a solid to cut from)");
                nextS = t("check", [&] { return oneSolid(k.shape); });
                nextNames = t("names", [&] { return remap(nullptr, k.names, nextS); });
              } else {
                std::unique_ptr<BRepAlgoAPI_BooleanOperation> bo;
                t("op", [&] {
                  if (cutK) bo = std::make_unique<BRepAlgoAPI_Cut>(cur, k.shape, Message_ProgressRange());
                  else bo = std::make_unique<BRepAlgoAPI_Fuse>(cur, k.shape, Message_ProgressRange());
                  return 0;
                });
                if (!bo->IsDone()) throw Error(cutK ? "Cut out of base feature failed" : "Fusion with base feature failed");
                nextS = t("check", [&] { return oneSolid(bo->Shape()); });
                nextNames = t("names", [&] { return remap(bo.get(), names.with(k.names), nextS); });
              }
              sheets = nextSheets;
            }
          } else if (op == "pad" || op == "pocket") {
            const PSketch sk = readSketch(st.get("sketch"));
            sk.parsed();
            const int sign = op == "pad" ? 1 : -1;
            double length = num(st, "length");
            std::optional<double> length2 = optNum(st, "length2");
            const std::string side = strOf(st, "sideType", "one-side");
            if (op == "pocket" && strOf(st, "type") == "through-all") {
              if (cur.IsNull()) throw Error("Base feature's shape is not defined");
              // ProfileBased::getThroughAllLength: one box around the base and the profile face, no gap, 2.02 × its diagonal.
              PrismOut probe = t("op", [&] { return prism(sk, std::nullopt, "one-side", false, -1, 1, "x"); });
              Bnd_Box box;
              BRepBndLib::Add(cur, box, false);
              BRepBndLib::Add(probe.face, box, false);
              box.SetGap(0);
              length = 2.02 * std::sqrt(box.SquareExtent());
              if (side == "two-sides") length2 = length;
              if (num(st, "taper", 0) != 0 || num(st, "taper2", 0) != 0) {
                // Tapered, only as far as the body goes (occt-worker.ts, batch 43 rn2).
                Bnd_Box own;
                BRepBndLib::Add(cur, own, false);
                own.SetGap(0);
                double lo[3], hi[3];
                own.Get(lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]);
                double down = 0, up = 0;
                for (int i = 0; i < 8; i++) {
                  double x = 0;
                  for (int k = 0; k < 3; k++) x += ((i >> k & 1 ? hi[k] : lo[k]) - sk.origin[static_cast<size_t>(k)]) * sk.n[static_cast<size_t>(k)];
                  down = std::max(down, -x);
                  up = std::max(up, x);
                }
                const double one = boolOf(st, "reversed") ? up : down, two = boolOf(st, "reversed") ? down : up;
                auto far = [](double x) { return x > 1e-6 ? 1.001 * x : x; };
                if (side == "two-sides") { length = far(one); length2 = far(two); }
                else if (side == "symmetric") length = 2 * far(std::max(one, two));
                else if (one > 1e-6) length = far(one);
              }
            }
            const std::string end = strOf(st, "type");
            Made pr = t("op", [&] {
              return has(st, "onto") ? wrapped(sk, st, sign, names, cur)
                     : end == "to-next" || end == "up-to-face" ? padUpTo(sk, st, sign, cur, names)
                                                              : padSolid(sk, st, length, length2, sign, op == "pocket" ? "Cannot create a pocket with a total length of zero." : "");
            });
            tools[id] = toolOf(id, pr.solid, op == "pocket", pr.named);
            const Names own = ownOf(id, pr.named);
            std::tie(nextS, nextNames) = t("op", [&] { return joinTool(cur, names, pr.solid, own, op == "pocket"); });
            // Laid on a curved face it must change the body: OCCT can drop a tool that only touches one (Niulang 0241).
            if (has(st, "onto") && std::fabs(vol(nextS) - before) < 1e-6 * std::fabs(gprops(pr.solid, 'v')))
              throw Error("the " + op + " on " + strOf(st, "onto") + " didn't change the body: the engine couldn't join it there; make it a little longer or move it a little");
          } else if (op == "fillet" || op == "chamfer") {
            if (cur.IsNull()) throw Error("Base feature's shape is not defined");
            const TopoDS_Shape base = cur;
            std::vector<Picked> picks;
            t("edges", [&] {
              if (const qjson::Value* es = st.get("edges")) for (const auto& p : es->a) picks.push_back(edgesOf(p, names, base));
              return 0;
            });
            Shapes all;
            for (const auto& p : picks) all.insert(all.end(), p.edges.begin(), p.edges.end());
            const double radius = num(st, "radius"), size = num(st, "size");
            const std::optional<double> radius2 = optNum(st, "radius2");
            const std::string ctype = strOf(st, "chamferType");
            const double size2 = num(st, "size2", 1), angle = num(st, "angle", 45);
            if (op == "fillet") {
              if (all.empty()) throw Error("Fillet not possible on selected shapes");
              if (!(radius > 0)) throw Error("Fillet radius must be greater than zero");
              if (has(st, "radius2") && !(radius2.value_or(NAN) > 0)) throw Error("Fillet radius must be greater than zero (the second radius too)");
            } else {
              if (all.empty()) throw Error("No edges specified");
              if (!(size > 0)) throw Error("Size must be greater than zero");
              if (ctype == "two-distances" && !(size2 > 0)) throw Error("Size2 must be greater than zero");
              if (ctype == "distance-angle" && !(angle > 0 && angle < 180)) throw Error("Angle must be greater than 0 and less than 180");
            }
            struct Item { TopoDS_Shape e; const Picked* pick; };
            std::vector<Item> items;
            for (const auto& p : picks) for (const auto& e : p.edges) items.push_back({e, &p});
            auto make = [&](const std::vector<Item>& on, double k) {
              std::unique_ptr<BRepFilletAPI_LocalOperation> m;
              if (op == "fillet") {
                auto f = std::make_unique<BRepFilletAPI_MakeFillet>(base, ChFi3d_Rational);
                const qjson::Value* fromV = st.get("from");
                for (const auto& it : on) {
                  const TopoDS_Edge edge = TopoDS::Edge(it.e);
                  if (!radius2) f->Add(k * radius, edge);
                  else {
                    // Variable radius (Niulang D0169): `radius` at the end nearer `from` (else the edge's start).
                    double r1 = k * radius, r2 = k * *radius2;
                    if (fromV && fromV->kind == qjson::Value::Array) {
                      BRepAdaptor_Curve c(edge);
                      const V3 p0 = xyz(c.Value(c.FirstParameter())), p1 = xyz(c.Value(c.LastParameter()));
                      const V3 fr = v3(fromV);
                      if (jshypot({p1[0] - fr[0], p1[1] - fr[1], p1[2] - fr[2]}) < jshypot({p0[0] - fr[0], p0[1] - fr[1], p0[2] - fr[2]})) std::swap(r1, r2);
                    }
                    f->Add(r1, r2, edge);
                  }
                }
                m = std::move(f);
              } else {
                auto c = std::make_unique<BRepFilletAPI_MakeChamfer>(base);
                const bool flip = boolOf(st, "flip");
                for (const auto& it : on) {
                  const TopoDS_Shape fs = it.pick->faceOf(it.e, flip);
                  if (fs.IsNull()) throw Error("the chamfer's edge has no face");
                  const TopoDS_Face face = TopoDS::Face(fs);
                  const TopoDS_Edge edge = TopoDS::Edge(it.e);
                  if (ctype == "distance-angle") c->AddDA(k * size, (angle * M_PI) / 180, edge, face);
                  else c->Add(k * size, k * (ctype == "two-distances" ? size2 : size), edge, face);
                }
                m = std::move(c);
              }
              m->Build(Message_ProgressRange());
              if (!m->IsDone()) throw Error("not done");
              return m;
            };
            std::unique_ptr<BRepFilletAPI_LocalOperation> mk;
            try {
              mk = t("op", [&] { return make(items, 1); });
              nextS = t("check", [&] { return oneSolid(mk->Shape()); });
            } catch (...) {
              // Which edge, and what size would do (Niulang 0240).
              const auto c = t("why", [&] {
                return culprits<Item>(items, op == "fillet" ? radius : size, [&](const std::vector<Item>& on, double k) {
                  try { oneSolid(make(on, k)->Shape()); return true; } catch (...) { return false; }
                });
              });
              Shapes bad;
              std::vector<std::string> words;
              for (const auto& x : c.bad) { bad.push_back(x.e); words.push_back(edgeLabel(x.e, names, base)); }
              failedEdges = failedEdgesJson(id, bad);
              auto sized = [&](double k) {
                if (op == "fillet") return radius2 ? r3(k * radius) + " → " + r3(k * *radius2) + " mm" : r3(k * radius) + " mm";
                return ctype == "two-distances" ? r3(k * size) + " × " + r3(k * size2) + " mm" : r3(k * size) + " mm";
              };
              const std::string on = these(words);
              throw Error(std::string(op == "fillet" ? "Fillet operation failed" : "Failed to create chamfer") + ": " +
                          (c.alone || items.size() > 24 ? sized(1) + " doesn't fit on " + on : "each edge takes " + sized(1) + " alone, but not together; it breaks at " + on) + ". " + fitsText(c.fits, c.fails, sized, items.size()));
            }
            nextNames = t("names", [&] {
              Names nn = remap(mk.get(), names, nextS);
              const ShapeSet& faces = index(nextS, TopAbs_FACE);
              for (size_t k = 0; k < picks.size(); k++) {
                ShapeSet made;
                for (const auto& e : picks[k].edges)
                  for (const auto& g : list(mk->Generated(e)))
                    if (const TopoDS_Shape* x = faces.get(g)) made.add(*x);
                nn.set(featureRef(id, "edge", "e" + std::to_string(k + 1)), Name{id, made.list()});
              }
              return nn;
            });
          } else if (op == "revolve" || op == "groove") {
            const PSketch sk = readSketch(st.get("sketch"));
            sk.parsed();
            RevolveOut rv = t("op", [&] { return revolve(sk, withAxis(st, names, cur)); });
            tools[id] = toolOf(id, rv.solid, op == "groove", rv.named);
            const Names own = ownOf(id, rv.named);
            std::tie(nextS, nextNames) = t("op", [&] { return joinTool(cur, names, rv.solid, own, op == "groove", op == "groove" ? "Base feature's shape is not defined" : nullptr); });
          } else if (op == "hole") {
            // Niulang D0150 (occt-worker.ts `build`, hole): per point a cylinder (through all: 2.02 × the box diagonal) with a
            // counterbore cylinder or a countersink cone (a right trapezoid turned a full turn), all cut at once.
            if (cur.IsNull()) throw Error("Base feature's shape is not defined");
            const TopoDS_Shape base = cur;
            Bnd_Box bx;
            BRepBndLib::Add(base, bx, false);
            const double through = 2.02 * std::sqrt(bx.SquareExtent());
            const double depth = num(st, "depth", through);
            const double diameter = num(st, "diameter");
            if (!(diameter > 0)) throw Error("Hole diameter too small");
            const V3 d = v3(st.get("dir"));
            const qjson::Value* cb = st.get("counterbore");
            const qjson::Value* cs = st.get("countersink");
            if (cb && cb->kind != qjson::Value::Object) cb = nullptr;
            if (cs && cs->kind != qjson::Value::Object) cs = nullptr;
            TopoDS_Shape tool;
            auto add = [&](const TopoDS_Shape& x) { tool = tool.IsNull() ? x : BRepAlgoAPI_Fuse(tool, x, Message_ProgressRange()).Shape(); };
            std::vector<V3> pts;
            if (const qjson::Value* at = st.get("at")) for (const auto& q : at->a) pts.push_back(v3(&q));
            for (const auto& p : pts) {
              const gp_Ax2 ax(pnt(p), dir(d));
              add(BRepPrimAPI_MakeCylinder(ax, diameter / 2, depth, 2 * M_PI).Shape());
              if (cb) add(BRepPrimAPI_MakeCylinder(ax, num(*cb, "diameter") / 2, num(*cb, "depth"), 2 * M_PI).Shape());
              if (cs) {
                const double r = num(*cs, "diameter") / 2, h = (r - diameter / 2) / std::tan((num(*cs, "angle", 90) * M_PI) / 360);
                if (h > 0) {
                  const V3 a0 = std::fabs(d[0]) < 0.9 ? V3{1, 0, 0} : V3{0, 1, 0};
                  const double dot = a0[0] * d[0] + a0[1] * d[1] + a0[2] * d[2];
                  const V3 u0 = {a0[0] - dot * d[0], a0[1] - dot * d[1], a0[2] - dot * d[2]};
                  const double ul = jshypot({u0[0], u0[1], u0[2]});
                  const V3 u = {u0[0] / ul, u0[1] / ul, u0[2] / ul};
                  auto atp = [&](double rad, double z) { return V3{p[0] + u[0] * rad + d[0] * z, p[1] + u[1] * rad + d[1] * z, p[2] + u[2] * rad + d[2] * z}; };
                  const V3 q[4] = {atp(0, 0), atp(r, 0), atp(diameter / 2, h), atp(0, h)};
                  BRepBuilderAPI_MakeWire mw;
                  for (int i = 0; i < 4; i++) mw.Add(BRepBuilderAPI_MakeEdge(pnt(q[i]), pnt(q[(i + 1) % 4])).Edge());
                  const V3 nn = {u[1] * d[2] - u[2] * d[1], u[2] * d[0] - u[0] * d[2], u[0] * d[1] - u[1] * d[0]};
                  const TopoDS_Face face = BRepBuilderAPI_MakeFace(gp_Pln(gp_Ax3(pnt(p), dir(nn), dir(u))), mw.Wire(), true).Face();
                  add(BRepPrimAPI_MakeRevol(face, gp_Ax1(pnt(p), dir(d)), 2 * M_PI, true).Shape());
                }
              }
            }
            if (tool.IsNull()) throw Error("Hole: no points");
            // Each hole's wall named (D0150): `ref-<hole>-<k>-wall` and `-cbore`, the cylinders of that radius about that point's axis.
            std::vector<std::pair<std::string, Shapes>> holeNames;
            for (const auto& f : unique(tool, TopAbs_FACE)) {
              const Desc g = describe(f);
              if (g.gtype != "axis") continue;
              int k = -1;
              for (size_t j = 0; j < pts.size(); j++) {
                const V3& p = pts[j];
                const V3 dd = {g.gorigin[0] - p[0], g.gorigin[1] - p[1], g.gorigin[2] - p[2]};
                const double along = dd[0] * d[0] + dd[1] * d[1] + dd[2] * d[2];
                if (jshypot({dd[0] - along * d[0], dd[1] - along * d[1], dd[2] - along * d[2]}) < 1e-6) { k = static_cast<int>(j); break; }
              }
              if (k < 0) continue;
              const double rad = g.radius;
              const char* kind = std::fabs(rad - diameter / 2) < 1e-6 ? "wall" : (cb && std::fabs(rad - num(*cb, "diameter") / 2) < 1e-6) ? "cbore" : nullptr;
              if (!kind) continue;
              const std::string ref = "ref-" + id + "-" + std::to_string(k + 1) + "-" + kind;
              auto had = std::find_if(holeNames.begin(), holeNames.end(), [&](const auto& x) { return x.first == ref; });
              if (had != holeNames.end()) had->second.push_back(f);
              else holeNames.emplace_back(ref, Shapes{f});
            }
            tools[id] = Tool{tool, true, holeNames};
            BRepAlgoAPI_Cut opc = t("op", [&] { return BRepAlgoAPI_Cut(base, tool, Message_ProgressRange()); });
            if (!opc.IsDone()) throw Error("Cut out of base feature failed");
            nextS = t("check", [&] { return oneSolid(opc.Shape()); });
            Names own;
            for (const auto& [r, fs] : holeNames) own.set(r, Name{id, fs});
            nextNames = t("names", [&] { return remap(&opc, names.with(own), nextS); });
          } else if (op == "split") {
            // Batch 20 item A (Niulang D0155): the body in common with a box on the kept side of the plane (FITTED box).
            const bool hasBase = has(st, "base");
            if (cur.IsNull() && !hasBase) throw Error("Base feature's shape is not defined");
            if (!cur.IsNull() && hasBase) throw Error("Split: the other side of another body's split must be its body's first feature");
            const TopoDS_Shape base = hasBase ? t("op", [&] { return importStep(strOf(st, "base")); }) : cur;
            const double vIn = hasBase ? vol(base) : before;
            const qjson::Value* plane = st.get("plane");
            if (!plane || plane->kind != qjson::Value::Object) throw Error("Cannot read properties of undefined (reading 'normal')");
            const V3 pn = v3(plane->get("normal"));
            const double nl = jshypot({pn[0], pn[1], pn[2]});
            if (!(nl > 1e-12)) throw Error("Split: the plane's normal has no length");
            const double sgn = strOf(st, "keep") == "back" ? -1 : 1;
            const V3 n = {(pn[0] / nl) * sgn, (pn[1] / nl) * sgn, (pn[2] / nl) * sgn};
            const auto [lo, hi] = box(base);
            const V3 ctr = {(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2};
            const V3 po = v3(plane->get("origin"));
            const double off = (ctr[0] - po[0]) * n[0] + (ctr[1] - po[1]) * n[1] + (ctr[2] - po[2]) * n[2];
            const double size = 4 * (jshypot({hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]}) + std::fabs(off) + jshypot({ctr[0] - po[0], ctr[1] - po[1], ctr[2] - po[2]}) + 1);
            const V3 c = {ctr[0] - off * n[0], ctr[1] - off * n[1], ctr[2] - off * n[2]};
            const V3 a0 = std::fabs(n[0]) < 0.9 ? V3{1, 0, 0} : V3{0, 1, 0};
            const double dd = a0[0] * n[0] + a0[1] * n[1] + a0[2] * n[2];
            const V3 u0 = {a0[0] - dd * n[0], a0[1] - dd * n[1], a0[2] - dd * n[2]};
            const double ul = jshypot({u0[0], u0[1], u0[2]});
            const V3 u = {u0[0] / ul, u0[1] / ul, u0[2] / ul};
            const V3 v = {n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]};
            const double h = size / 2;
            auto corner = [&](double a, double b) { return V3{c[0] + a * h * u[0] + b * h * v[0], c[1] + a * h * u[1] + b * h * v[1], c[2] + a * h * u[2] + b * h * v[2]}; };
            const V3 q[4] = {corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)};
            BRepBuilderAPI_MakeWire mw;
            for (int k = 0; k < 4; k++) mw.Add(BRepBuilderAPI_MakeEdge(pnt(q[k]), pnt(q[(k + 1) % 4])).Edge());
            const TopoDS_Face face = BRepBuilderAPI_MakeFace(mw.Wire(), true).Face();
            BRepPrimAPI_MakePrism pr(face, gp_Vec(n[0] * size, n[1] * size, n[2] * size), false, true);
            const TopoDS_Shape half = pr.Shape();
            const TopoDS_Shape cutFace = pr.FirstShape();
            BRepAlgoAPI_Common opc = t("op", [&] { return BRepAlgoAPI_Common(base, half, Message_ProgressRange()); });
            if (!opc.IsDone()) throw Error("Split: cutting the body by the plane failed");
            const TopoDS_Shape outS = opc.Shape();
            const double vOut = vol(outS);
            if (vOut < 1e-9) throw Error("Split: nothing of the body is on the kept side (" + strOf(st, "keep", "undefined") + ") of the plane");
            if (vOut > vIn - 1e-6 * std::max(1.0, vIn)) throw Error("Split: the plane doesn't cut the body (all of it is on the kept side)");
            nextS = t("check", [&] { return oneSolid(outS); });
            Names own;
            own.set("ref-" + id + "-cut", Name{id, {cutFace}});
            nextNames = t("names", [&] { return remap(&opc, names.with(own), nextS); });
          } else if (op == "boolean") {
            // Niulang D0149: Fuse / Cut / Common with each body's STEP.
            // A join with nothing before it starts the body as a copy of the other, its refs found on it (Niulang 0240).
            const std::string operation = strOf(st, "operation");
            const qjson::Value* tl = st.get("tools");
            const bool starts = cur.IsNull();
            if (starts && (operation != "join" || !tl || tl->a.empty())) throw Error("Cannot do boolean operation with invalid base shape");
            TopoDS_Shape s0 = starts ? t("op", [&] { return importStep(tl->a[0].s); }) : cur;
            Names nm = names;
            if (starts) {
              nm = Names();
              qjson::Value seed;
              seed.kind = qjson::Value::Object;
              if (const qjson::Value* nv = st.get("names"); nv && nv->kind == qjson::Value::Object)
                for (const auto& r : nv->keys) put(seed, "ref-" + id + "-" + (r.rfind("ref-", 0) == 0 ? r.substr(4) : r), nv->o.at(r));
              seedNames(nm, &seed, s0, id);
            }
            if (tl)
              for (size_t ti = starts ? 1 : 0; ti < tl->a.size(); ti++) {
                const qjson::Value& text = tl->a[ti];
                const TopoDS_Shape tool = t("op", [&] { return importStep(text.s); });
                std::unique_ptr<BRepAlgoAPI_BooleanOperation> bo;
                t("op", [&] {
                  if (operation == "join") bo = std::make_unique<BRepAlgoAPI_Fuse>(s0, tool, Message_ProgressRange());
                  else if (operation == "subtract") bo = std::make_unique<BRepAlgoAPI_Cut>(s0, tool, Message_ProgressRange());
                  else bo = std::make_unique<BRepAlgoAPI_Common>(s0, tool, Message_ProgressRange());
                  return 0;
                });
                if (!bo->IsDone()) throw Error("Boolean operation failed (" + operation + ")");
                const TopoDS_Shape outS = bo->Shape();
                nm = t("names", [&] { return remap(bo.get(), nm, outS); });
                s0 = outS;
              }
            if (gprops(s0, 'v') < 1e-9) throw Error(operation == "intersect" ? "Boolean: the bodies don't overlap, so their intersection is empty" : "Boolean: nothing is left of the body");
            nextS = t("check", [&] { return oneSolid(s0); });
            nextNames = t("names", [&] { return remap(nullptr, nm, nextS); });
          } else if (op == "draft") {
            // Niulang D0148: BRepOffsetAPI_DraftAngle, each face Add(face, pull, angle, neutral plane).
            if (cur.IsNull()) throw Error("Base feature's shape is not defined");
            const TopoDS_Shape base = cur;
            const double angle = num(st, "angle");
            if (!(std::fabs(angle) > 0 && std::fabs(angle) < 90)) throw Error("Draft angle must be between 0 and 90 degrees");
            const Shapes faces = facesOfRefs(st, "faces", names);
            const qjson::Value* neutral = st.get("neutral");
            if (!neutral || neutral->kind != qjson::Value::Object) throw Error("Cannot read properties of undefined (reading 'origin')");
            const gp_Pln pln(pnt(v3(neutral->get("origin"))), dir(v3(neutral->get("normal"))));
            const gp_Dir pull = dir(v3(st.get("pull")));
            auto tilt = [&](const Shapes& fs, double k) {
              auto m = std::make_unique<BRepOffsetAPI_DraftAngle>(base);
              for (const auto& f : fs) {
                m->Add(TopoDS::Face(f), pull, (k * angle * M_PI) / 180, pln, true);
                if (!m->AddDone()) {
                  failedEdges = failedEdgesJson(id, outline({f}));
                  throw Error("Draft: " + faceLabel(f, names) + " can't be tilted from this neutral plane (is it a flat or ruled face that the plane crosses?)");
                }
              }
              m->Build(Message_ProgressRange());
              if (!m->IsDone()) throw Error("not done");
              return m;
            };
            std::unique_ptr<BRepOffsetAPI_DraftAngle> mk;
            bool drafted = false;
            try {
              mk = t("op", [&] { return tilt(faces, 1); });
              nextS = t("check", [&] { return oneSolid(mk->Shape()); });
              drafted = true;
            } catch (const Error& e) {
              if (std::string(e.what()).rfind("Draft:", 0) == 0) throw;
            } catch (...) {
            }
            if (!drafted) {
              // Which face, and what angle would do (Niulang 0240).
              const auto c = t("why", [&] {
                return culprits<TopoDS_Shape>(faces, angle, [&](const Shapes& fs, double k) {
                  try { oneSolid(tilt(fs, k)->Shape()); return true; } catch (...) { return false; }
                });
              });
              failedEdges = failedEdgesJson(id, outline(c.bad));
              std::vector<std::string> words;
              for (const auto& f : c.bad) words.push_back(faceLabel(f, names));
              throw Error("Draft: the tilted faces don't close into a solid: " + r3(angle) + "° doesn't fit on " + these(words) + (c.alone ? "" : std::string(" with the other") + (faces.size() > 2 ? "s" : "")) + ". " +
                          fitsText(c.fits, c.fails, [&](double k) { return r3(k * angle) + "°"; }));
            }
            nextNames = t("names", [&] { return remap(mk.get(), names, nextS); });
          } else if (op == "shell") {
            // Niulang D0144: BRepOffsetAPI_MakeThickSolid::MakeThickSolidByJoin, Skin mode, Arc join; inward unless outward.
            if (cur.IsNull()) throw Error("Base feature's shape is not defined");
            const TopoDS_Shape base = cur;
            const double thickness = num(st, "thickness");
            const bool outward = boolOf(st, "outward");
            if (!(thickness > 0)) throw Error("Wall thickness must be greater than zero");
            const Shapes open = facesOfRefs(st, "faces", names);
            NCollection_List<TopoDS_Shape> lst;
            for (const auto& f : open) lst.Append(f);
            const double solidV = gp(base, 'v').Mass();
            auto hollow = [&](double k) {
              auto m = std::make_unique<BRepOffsetAPI_MakeThickSolid>();
              m->MakeThickSolidByJoin(base, lst, (outward ? 1 : -1) * k * thickness, 1e-3, BRepOffset_Skin, false, false, GeomAbs_Arc, false, Message_ProgressRange());
              if (!m->IsDone()) throw Error("not done");
              // Too thick, OCCT can give the body back as it was and call it done (occt-worker.ts).
              if (std::fabs(gp(m->Shape(), 'v').Mass() - solidV) <= 1e-9 * std::fabs(solidV)) throw Error("not done");
              return m;
            };
            std::unique_ptr<BRepOffsetAPI_MakeThickSolid> mk;
            try {
              mk = t("op", [&] { return hollow(1); });
              nextS = t("check", [&] { return oneSolid(mk->Shape()); });
            } catch (...) {
              // The round faces the wall can't follow, and what wall would do (Niulang 0240).
              Shapes tight;
              std::vector<std::string> words;
              t("why", [&] {
                for (const auto& f : unique(base, TopAbs_FACE)) {
                  bool opened = false;
                  for (const auto& o1 : open) if (o1.IsSame(f)) { opened = true; break; }
                  if (opened) continue;
                  const Desc g = describe(f);
                  if (g.gtype != "axis" || !g.radius || g.radius > thickness + 1e-9) continue;
                  const V3 p = interior(f);
                  const double h = std::min(0.01, g.radius / 10);
                  const V3 v = {g.gorigin[0] - p[0], g.gorigin[1] - p[1], g.gorigin[2] - p[2]};
                  const double al = v[0] * g.gdir[0] + v[1] * g.gdir[1] + v[2] * g.gdir[2];
                  V3 q;
                  for (size_t x = 0; x < 3; x++) q[x] = p[x] + (h * (v[x] - al * g.gdir[x])) / g.radius;  // a little towards the axis
                  if (inside(q, base, h / 4) == outward) continue;
                  tight.push_back(f);
                  words.push_back(faceLabel(f, names) + " is round (R " + r3(g.radius) + " mm)");
                }
                return 0;
              });
              const auto c = t("why", [&] {
                return culprits<int>({0}, thickness, [&](const std::vector<int>&, double k) {
                  try { oneSolid(hollow(k)->Shape()); return true; } catch (...) { return false; }
                });
              });
              if (!tight.empty()) failedEdges = failedEdgesJson(id, outline(tight));
              throw Error("Shell failed: a " + jsNum(thickness) + " mm wall doesn't fit this body" + (outward ? "" : " from the inside") + ". " + (tight.empty() ? "" : "It is thicker than " + these(words) + ". ") +
                          fitsText(c.fits, c.fails, [&](double k) { return "a " + r3(k * thickness) + " mm wall"; }));
            }
            Names kept = t("names", [&] { return remap(mk.get(), names, nextS); });
            // The inside faces (D0144): what the shell generated from each named face, `ref-<shell>-in-<that ref>`.
            const ShapeSet& inFaces = index(nextS, TopAbs_FACE);
            for (const auto& [ref, n] : names.v) {
              Shapes gen;
              for (const auto& f : n.faces)
                for (const auto& x : list(mk->Generated(f)))
                  if (const TopoDS_Shape* g = inFaces.get(x)) gen.push_back(*g);
              if (!gen.empty()) kept.set("ref-" + id + "-in-" + (ref.rfind("ref-", 0) == 0 ? ref.substr(4) : ref), Name{id, gen});
            }
            nextNames = std::move(kept);
          } else if (op == "pattern") {
            if (cur.IsNull()) throw Error("Base feature's shape is not defined");
            qjson::Value at = st;
            if (strOf(st, "pattern") == "polar") if (const auto ax = pickedAxis(st, names, cur)) put(at, "axis", frameValue(*ax, "dir"));
            if (has(st, "planeRef")) put(at, "plane", frameValue(pickedPlane(strOf(st, "planeRef"), names), "normal"));
            const std::vector<gp_Trsf> trs = t("op", [&] { return patternPlaces(at); });
            const bool isWhole = boolOf(st, "whole");  // the body so far (Niulang 0240)
            Tool whole{cur, false, {}};
            if (isWhole) for (const auto& [ref, v] : names.v) whole.named.emplace_back(ref, v.faces);
            TopoDS_Shape s0 = cur;
            Names nm = names;
            std::vector<std::string> feats;
            if (isWhole) feats.push_back("");
            else if (const qjson::Value* fs = st.get("features")) for (const auto& f : fs->a) feats.push_back(f.s);
            if (feats.empty()) throw Error("a pattern needs features to repeat, or the whole body");
            const size_t copies = feats.size() * trs.size();
            size_t made = 0;
            for (const auto& fid : feats) {
              const auto found = tools.find(fid);
              if (!isWhole && found == tools.end()) throw Error(fid + " can't be patterned: only pads, pockets, revolves, grooves and lofts can, and it must come before the pattern");
              const Tool& tl = isWhole ? whole : found->second;
              for (size_t k = 0; k < trs.size(); k++) {
                ++made;
                if (progress) progress("building " + (title.empty() ? id : title) + " (feature " + std::to_string(i + 1) + " of " + std::to_string(nSteps) + "): copy " + std::to_string(made) + " of " + std::to_string(copies), (i + static_cast<double>(made) / copies) / nSteps);
                BRepBuilderAPI_Transform mt(tl.solid, trs[k], true, false);
                const TopoDS_Shape moved = mt.Shape();
                // Each copy's faces named after the original's (D0146): `ref-<pattern>-<n>-<the original ref without "ref-">`.
                Names copyNames;
                for (const auto& [ref, fs] : tl.named) {
                  Shapes mf;
                  for (const auto& f : fs) mf.push_back(mt.ModifiedShape(f));
                  copyNames.set("ref-" + id + "-" + std::to_string(k + 2) + "-" + (ref.rfind("ref-", 0) == 0 ? ref.substr(4) : ref), Name{id, mf});
                }
                std::unique_ptr<BRepAlgoAPI_BooleanOperation> bo;
                t("op", [&] {
                  if (tl.cut) bo = std::make_unique<BRepAlgoAPI_Cut>(s0, moved, Message_ProgressRange());
                  else bo = std::make_unique<BRepAlgoAPI_Fuse>(s0, moved, Message_ProgressRange());
                  return 0;
                });
                if (!bo->IsDone()) throw Error("Transformed: the copy of " + (fid.empty() ? std::string("the body") : fid) + " couldn't be " + (tl.cut ? "cut from" : "joined to") + " the body");
                const TopoDS_Shape outS = bo->Shape();
                nm = t("names", [&] { return remap(bo.get(), nm.with(copyNames), outS); });
                s0 = outS;
              }
            }
            nextS = t("check", [&] { return oneSolid(s0, [&] { return nm; }); });
            nextNames = t("names", [&] { return remap(nullptr, nm, nextS); });
          } else if (op == "imported") {
            // The STEP's solid starts the body (D0049); a STEP after other features is fused onto them.
            const TopoDS_Shape solid = t("op", [&] { return importStep(strOf(st, "step")); });
            Names own;
            seedNames(own, st.get("names"), solid, id);
            if (cur.IsNull()) {
              nextS = solid;
              nextNames = own;
            } else {
              BRepAlgoAPI_Fuse bo(cur, solid, Message_ProgressRange());
              if (!bo.IsDone()) throw Error("Fusion with base feature failed");
              const Names bn = remap(&bo, names.with(own), bo.Shape());
              auto [us, un] = unify(bo.Shape(), bn);
              nextS = oneSolid(us);
              nextNames = un;
            }
            if (!importedBy) importedBy = id;
          } else if (op == "thicken" && (has(st, "surface") || strOf(st, "result") == "surface")) {
            // A loose surface, or an offset copy as one (Niulang 0241).
            const double thick = num(st, "thickness");
            if (!(thick > 0)) throw Error("Thickness must be greater than zero");
            const std::string sid = strOf(st, "surface"), side = strOf(st, "side");
            const Sheet* from = has(st, "surface") ? sheets.get(sid) : nullptr;
            if (has(st, "surface") && !from) throw Error("Thicken: " + sid + " isn't an open surface of this body here (not made yet, or knitted or thickened already)");
            const TopoDS_Shape sheet = t("op", [&] { return oneSheet(from ? unique(from->shape, TopAbs_FACE) : facesOfRefs(st, "faces", names), from ? sid : "what is picked"); });
            Sheets nextSheets = sheets;
            if (strOf(st, "result") == "surface") {
              if (side == "both") throw Error("Thicken: an offset surface goes one way: out or in");
              const TopoDS_Shape off = t("op", [&] { return offsetSheet(sheet, side == "in" ? -thick : thick); });
              const Shapes fs = unique(off, TopAbs_FACE);
              Sheet made{off, {}};
              made.names.set(featureRef(id, "end"), Name{id, fs});
              nextSheets.set(id, made);
              sheets = nextSheets;
              results.emplace_back(id, stepOk(id, before, static_cast<int>(fs.size()), 0));
              sheetOnly = true;
            } else {
              if (from) nextSheets.erase(sid);
              const Layer th = t("op", [&] { return side == "both" ? sheetLayer(offsetSheet(sheet, -thick / 2), thick) : sheetLayer(sheet, side == "in" ? -thick : thick); });
              Names own;
              own.set(featureRef(id, "start"), Name{id, th.near});
              own.set(featureRef(id, "end"), Name{id, th.far});
              for (size_t k = 0; k < th.walls.size(); k++) own.set(featureRef(id, "side", "e" + std::to_string(k + 1)), Name{id, {th.walls[k]}});
              Tool tl{th.solid, false, {}};
              for (const auto& [k, v] : own.v) tl.named.emplace_back(k, v.faces);
              tools[id] = tl;
              std::tie(nextS, nextNames) = t("op", [&] { return joinTool(cur, names, th.solid, own, false); });
              sheets = nextSheets;
            }
          } else if (op == "thicken") {
            if (cur.IsNull()) throw Error("Base feature's shape is not defined");
            const TopoDS_Shape base = cur;
            const Shapes faces = facesOfRefs(st, "faces", names);
            const std::string side = strOf(st, "side");
            if (side == "both") throw Error("Thicken: a face of the body goes out or in; both ways is for a loose surface");
            auto th = t("op", [&] { return thicken(faces, num(st, "thickness"), side); });
            Names own;
            own.set("ref-" + id + "-end", Name{id, th.second});
            tools[id] = Tool{th.first, side == "in", {{"ref-" + id + "-end", th.second}}};
            std::tie(nextS, nextNames) = t("op", [&] { return joinTool(cur, names, th.first, own, side != "out"); });
          } else if (op == "face-fillet") {
            // Niulang D0169: faces that share edges are filleted along them; two flat faces that don't, by the ball between
            // their planes (planeFillet). The round's faces are named `ref-<id>-e1`.
            if (cur.IsNull()) throw Error("Base feature's shape is not defined");
            const TopoDS_Shape base = cur;
            const double radius = num(st, "radius");
            if (!(radius > 0)) throw Error("Fillet radius must be greater than zero");
            const qjson::Value* fv = st.get("faces");
            const std::string r0 = fv->a.at(0).s, r1 = fv->a.at(1).s;
            auto facesOf = [&](const std::string& r) -> Shapes {
              const Name* n = names.get(r);
              if (!n || n->faces.empty()) throw Error("the face " + r + " isn't on the body any more");
              return n->faces;
            };
            const Shapes A = facesOf(r0), B = facesOf(r1);
            std::optional<Picked> meeting;
            try {
              qjson::Value pick;
              pick.kind = qjson::Value::Object;
              pick.o["between"] = *fv;
              pick.keys.push_back("between");
              meeting = edgesOf(pick, names, base);
            } catch (...) {
              meeting.reset();
            }
            if (meeting && !meeting->edges.empty()) {
              BRepFilletAPI_MakeFillet mk(base, ChFi3d_Rational);
              for (const auto& e : meeting->edges) mk.Add(radius, TopoDS::Edge(e));
              try {
                t("op", [&] { mk.Build(Message_ProgressRange()); return 0; });
                if (!mk.IsDone()) throw Error("not done");
              } catch (...) {
                failedEdges = failedEdgesJson(id, meeting->edges);
                throw Error("Fillet operation failed. The faces' edges may not take this radius: try a smaller one.");
              }
              nextS = t("check", [&] { return oneSolid(mk.Shape()); });
              nextNames = t("names", [&] {
                Names nn = remap(&mk, names, nextS);
                const ShapeSet& fs = index(nextS, TopAbs_FACE);
                ShapeSet made;
                for (const auto& e : meeting->edges) for (const auto& g : list(mk.Generated(e))) if (const TopoDS_Shape* x = fs.get(g)) made.add(*x);
                nn.set(featureRef(id, "edge", "e1"), Name{id, made.list()});
                return nn;
              });
            } else {
              const PlaneFillet pf = t("op", [&] { return planeFillet(A, B, radius, base); });
              std::unique_ptr<BRepAlgoAPI_BooleanOperation> bo;
              t("op", [&] {
                if (pf.cut) bo = std::make_unique<BRepAlgoAPI_Cut>(base, pf.tool, Message_ProgressRange());
                else bo = std::make_unique<BRepAlgoAPI_Fuse>(base, pf.tool, Message_ProgressRange());
                return 0;
              });
              if (!bo->IsDone()) throw Error("Face fillet: couldn't join the round to the body");
              auto u = t("op", [&] { return unify(bo->Shape(), remap(bo.get(), names, bo->Shape())); });
              nextS = t("check", [&] { return oneSolid(u.first); });
              nextNames = t("names", [&] {
                Names nn = remap(nullptr, u.second, nextS);
                Shapes round;
                for (const auto& f : unique(nextS, TopAbs_FACE)) {
                  const Desc g = describe(f);
                  if (g.gtype != "axis" || std::fabs(g.radius - radius) > 1e-6) continue;
                  const V3 d = {g.gorigin[0] - pf.at[0], g.gorigin[1] - pf.at[1], g.gorigin[2] - pf.at[2]};
                  const double along = d[0] * pf.dir[0] + d[1] * pf.dir[1] + d[2] * pf.dir[2];
                  if (jshypot({d[0] - along * pf.dir[0], d[1] - along * pf.dir[1], d[2] - along * pf.dir[2]}) < 1e-6) round.push_back(f);
                }
                if (round.empty()) throw Error("Face fillet: the round's face wasn't found on the result (the faces may not take this radius)");
                nn.set(featureRef(id, "edge", "e1"), Name{id, round});
                return nn;
              });
            }
          } else if (op == "sheet") {
            // Sheet metal (Niulang D0185): panels and bends joined into one tool, joined to the body (or starting it),
            // reliefs cut; the seams merged (UnifySameDomain), names following by where faces are.
            if (has(st, "error")) throw Error(strOf(st, "error"));
            Names own;
            auto ownName = [&](const std::string& name, const Shapes& faces) {
              const std::string ref = featureRef(id, "side", name);
              if (Name* x = own.get(ref)) x->faces.insert(x->faces.end(), faces.begin(), faces.end());
              else own.set(ref, Name{id, faces});
            };
            TopoDS_Shape tool;
            std::vector<TopoDS_Shape> cuts;
            Names cutNames;
            std::vector<std::pair<TopoDS_Shape, Names>> firstCuts;
            auto mineOf = [&](const SheetNamed& named) {
              Names m;
              for (const auto& [n, fs] : named) m.set(featureRef(id, "side", n), Name{id, fs});
              return m;
            };
            t("op", [&] {
              if (const qjson::Value* pieces = st.get("pieces"))
                for (const auto& p : pieces->a) {
                  const std::string kind = strOf(p, "kind");
                  if (kind == "cut") {
                    const std::string pname = strOf(p, "name");
                    auto c = sheetPrism(frameOf(p), loopOf(p.get("loop")), num(p, "from"), num(p, "to"), "", "", [&](const E2&) { return pname; });
                    if (boolOf(p, "before")) { firstCuts.emplace_back(c.first, mineOf(c.second)); continue; }
                    // The cutters joined into one tool (cut once below), their names followed through the join.
                    const Names mine = mineOf(c.second);
                    if (cuts.empty()) { cuts.push_back(c.first); for (const auto& [k, v] : mine.v) cutNames.set(k, v); continue; }
                    BRepAlgoAPI_Fuse jo(cuts[0], c.first, Message_ProgressRange());
                    if (!jo.IsDone()) throw Error("the reliefs couldn't be joined");
                    Names before = cutNames;
                    for (const auto& [k, v] : mine.v) before.set(k + "#" + std::to_string(before.size()), v);
                    const Names r = remap(&jo, before, jo.Shape());
                    cutNames = Names();
                    for (const auto& [k, v] : r.v) {
                      std::string ref = k;
                      if (auto h = ref.rfind('#'); h != std::string::npos && h + 1 < ref.size() && ref.find_first_not_of("0123456789", h + 1) == std::string::npos) ref = ref.substr(0, h);
                      Shapes fs;
                      if (const Name* x = cutNames.get(ref)) fs = x->faces;
                      fs.insert(fs.end(), v.faces.begin(), v.faces.end());
                      cutNames.set(ref, Name{id, fs});
                    }
                    cuts[0] = jo.Shape();
                    continue;
                  }
                  std::pair<TopoDS_Shape, SheetNamed> made;
                  if (kind == "plate") made = sheetPrism(frameOf(p), loopOf(p.get("loop")), 0, num(p, "thickness"), strOf(p, "a"), strOf(p, "b"), [](const E2& e) { return e.name; });
                  else made = sheetBend(p);
                  // A mitred wall (Niulang D0209): its own trims cut from it alone, names followed.
                  if (const qjson::Value* trims = p.get("trims"); kind == "plate" && trims && trims->kind == qjson::Value::Array && !trims->a.empty()) {
                    Names nm;
                    for (const auto& [n, fs] : made.second) nm.set(n, Name{id, fs});
                    for (const auto& tr : trims->a) {
                      const std::string tname = strOf(tr, "name");
                      auto c = sheetPrism(frameOf(tr), loopOf(tr.get("loop")), num(tr, "from"), num(tr, "to"), "", "", [&](const E2&) { return tname; });
                      for (const auto& [n, fs] : c.second) {
                        if (Name* x = nm.get(n)) x->faces.insert(x->faces.end(), fs.begin(), fs.end());
                        else nm.set(n, Name{id, fs});
                      }
                      BRepAlgoAPI_Cut mc(made.first, c.first, Message_ProgressRange());
                      if (!mc.IsDone()) throw Error("a mitre couldn't be cut");
                      made.first = mc.Shape();
                      nm = remap(&mc, nm, made.first);
                    }
                    made.second.clear();
                    for (const auto& [n, v] : nm.v) made.second.emplace_back(n, v.faces);
                  }
                  for (const auto& [n, fs] : made.second) ownName(n, fs);
                  if (tool.IsNull()) { tool = made.first; continue; }
                  BRepAlgoAPI_Fuse jo(tool, made.first, Message_ProgressRange());
                  if (!jo.IsDone()) throw Error("the sheet's pieces couldn't be joined");
                  own = remap(&jo, own, jo.Shape());
                  tool = jo.Shape();
                }
              return 0;
            });
            // The body before this step, trimmed first where a bend is set into it.
            TopoDS_Shape sc = cur;
            Names sn = names;
            for (const auto& [csolid, cnames] : firstCuts) {
              if (sc.IsNull()) throw Error("a bend set into the sheet needs a sheet to cut");
              BRepAlgoAPI_Cut fc = t("op", [&] { return BRepAlgoAPI_Cut(sc, csolid, Message_ProgressRange()); });
              if (!fc.IsDone()) throw Error("the sheet couldn't be trimmed for the bend");
              const TopoDS_Shape after = fc.Shape();
              sn = t("names", [&] { return remap(&fc, sn.with(cnames), after); });
              sc = after;
            }
            TopoDS_Shape shp;
            Names nn;
            if (tool.IsNull()) { if (sc.IsNull()) throw Error("Base feature's shape is not defined"); shp = sc; nn = sn; }
            else if (sc.IsNull()) { shp = tool; nn = own; }
            else {
              BRepAlgoAPI_Fuse jo = t("op", [&] { return BRepAlgoAPI_Fuse(sc, tool, Message_ProgressRange()); });
              if (!jo.IsDone()) throw Error("Fusion with base feature failed");
              shp = jo.Shape();
              nn = t("names", [&] { return remap(&jo, sn.with(own), shp); });
            }
            for (const auto& c : cuts) {
              BRepAlgoAPI_Cut rc = t("op", [&] { return BRepAlgoAPI_Cut(shp, c, Message_ProgressRange()); });
              if (!rc.IsDone()) throw Error("a relief couldn't be cut");
              shp = rc.Shape();
              nn = t("names", [&] { return remap(&rc, nn.with(cutNames), shp); });
            }
            auto u = t("op", [&] { return unify(shp, nn); });
            nextS = t("check", [&] { return oneSolid(u.first); });
            nextNames = t("names", [&] { return remap(nullptr, u.second, nextS); });
          } else if (op == "rib") {
            if (cur.IsNull()) throw Error("Base feature's shape is not defined (a rib grows to a body: pad something first)");
            const TopoDS_Shape base = cur;
            const PSketch sk = readSketch(st.get("sketch"));
            sk.parsed();
            auto rb = t("op", [&] { return rib(sk, st, base); });
            tools[id] = toolOf(id, rb.first, false, rb.second);
            const Names own = ownOf(id, rb.second);
            std::tie(nextS, nextNames) = t("op", [&] { return joinTool(cur, names, rb.first, own, false); });
          } else if (op == "sweep" || op == "loft") {
            std::pair<TopoDS_Shape, std::vector<Named>> sw;
            if (op == "sweep") {
              const PSketch prof = readSketch(st.get("profile"));
              prof.parsed();
              sw = t("op", [&] { return sweep(prof, st); });
            } else {
              std::vector<PSketch> sks;
              if (const qjson::Value* secs = st.get("sections")) for (const auto& x : secs->a) { sks.push_back(readSketch(&x)); sks.back().parsed(); }
              sw = t("op", [&] { return loft(sks, st); });
            }
            const bool sub = boolOf(st, "subtractive");
            tools[id] = toolOf(id, sw.first, sub, sw.second);
            const Names own = ownOf(id, sw.second);
            std::tie(nextS, nextNames) = t("op", [&] { return joinTool(cur, names, sw.first, own, sub, sub ? "Base feature's shape is not defined" : nullptr); });
          } else if (op == "direct") {
            if (cur.IsNull()) throw Error("Base feature's shape is not defined (a direct edit needs a solid to work on: import a STEP or pad a sketch first)");
            const TopoDS_Shape base = cur;
            DirectOut d = t("op", [&] { return direct(st, base, names, importedBy ? *importedBy : id); });
            nextS = oneSolid(d.shape);
            nextNames = d.names;
            if (d.moved) {
              // The whole body moved (Niulang 0240): its open surfaces and the solids a later pattern repeats go with it.
              for (auto& [k, x] : sheets.v) { const Moved m = movedWith(x.shape, *d.moved); x = Sheet{m.shape, m.to(x.names)}; }
              for (auto& [k, x] : tools)
                if (patterned.count(k)) {
                  const Moved m = movedWith(x.solid, *d.moved);
                  x.solid = m.shape;
                  for (auto& [r, fs] : x.named) fs = m.to(fs);
                }
            }
            for (const auto& ref : d.removed) {
              const Name* n = names.get(ref);
              removed.push_back({ref, id, n ? n->feature : id});
            }
          } else {
            throw Error("the native engine doesn't build " + op + " yet");
          }
          if (sheetOnly) throw SheetDone();
          cur = nextS;
          names = std::move(nextNames);
          const double after = t("measure", [&] { return vol(nextS); });
          curVolume = after;
          const int nFaces = t("measure", [&] { return count(nextS, TopAbs_FACE); });
          results.emplace_back(id, stepOk(id, after, nFaces, after - before));
        } catch (const SheetDone&) {
          // a surface step: its result is in, the solid as it was
        } catch (const Standard_Failure& e) {
          const char* w = e.what();
          results.emplace_back(id, stepStatus(id, "failed", std::string("OCCT error") + (w && *w ? std::string(" (") + w + ")" : "")));
          failed = id;
        } catch (const LoosePieces& e) {
          const std::string operation = strOf(st, "operation");
          results.emplace_back(id, stepStatus(id, "failed", std::string(e.what()) + " " + looseHint(boolOf(st, "subtractive") ? "cut" : op == "boolean" && operation != "join" ? "cut" : op)));
          if (failedEdges.empty()) {
            Shapes es;
            for (const auto& x : e.pieces) for (const auto& ed : unique(x, TopAbs_EDGE)) if (es.size() < 200) es.push_back(ed);
            failedEdges = failedEdgesJson(id, es);
          }
          failed = id;
        } catch (const std::exception& e) {
          results.emplace_back(id, stepStatus(id, "failed", e.what()));
          failed = id;
        }
      }
      if (timed) {
        std::string t = "{\"feature\":";
        qjson::str(t, id);
        t += ",\"ms\":";
        qjson::num(t, msSince(f0));
        t += ",\"stages\":{";
        bool first = true;
        for (const auto& [k, v] : stages) {
          if (!first) t += ',';
          first = false;
          qjson::str(t, k);
          t += ':';
          qjson::num(t, std::round(v * 10) / 10);
        }
        t += "}}";
        timingFeatures.push_back(t);
      }
      // What the build is after this step, for the next build with the same steps up to here (D0113).
      remember(keysV->a[i].s, Snapshot{sheets, removed, cur, names, results, failed, failedEdges, importedBy, curVolume});
    }
    // Open surfaces left (Niulang D0179): shown and kept with the solid, as one compound; their names with the solid's.
    const std::optional<double> solidVolume = cur.IsNull() ? std::optional<double>(0) : curVolume;
    std::string surfacesJson;
    if (!sheets.v.empty()) {
      surfacesJson = ",\"surfaces\":[";
      for (size_t i = 0; i < sheets.v.size(); i++) {
        if (i) surfacesJson += ',';
        surfacesJson += "{\"feature\":";
        qjson::str(surfacesJson, sheets.v[i].first);
        surfacesJson += ",\"faces\":";
        qjson::num(surfacesJson, count(sheets.v[i].second.shape, TopAbs_FACE));
        surfacesJson += ",\"area\":";
        qjson::num(surfacesJson, r9(gprops(sheets.v[i].second.shape, 'a')));
        surfacesJson += '}';
      }
      surfacesJson += ']';
      TopoDS_Compound comp;
      BRep_Builder bb;
      bb.MakeCompound(comp);
      if (!cur.IsNull()) bb.Add(comp, cur);
      for (const auto& [_, x] : sheets.v) bb.Add(comp, x.shape);
      cur = comp;
      for (const auto& [_, x] : sheets.v) names = names.with(x.names);
    }
    // The answer.
    o += "{\"steps\":[";
    for (size_t i = 0; i < results.size(); i++) { if (i) o += ','; o += results[i].second; }
    o += ']';
    if (!failedEdges.empty()) { o += ",\"failedEdges\":"; o += failedEdges; }
    double namesMs = 0, propsMs = 0;
    if (cur.IsNull()) o += ",\"names\":[],\"unnamed\":0";
    else {
      const auto n0 = clock::now();
      const ShapeSet& index_ = index(cur, TopAbs_FACE);
      // Which refs name each face of the result (by its index among the result's faces).
      std::unordered_map<int, std::vector<std::string>> owners;
      for (const auto& [ref, v] : names.v)
        for (const auto& f : v.faces) { const int i = index_.indexOf(f); if (i >= 0) owners[i].push_back(ref); }
      o += ",\"names\":[";
      bool first = true;
      for (const auto& [ref, v] : names.v) {
        if (v.faces.empty()) continue;
        auto [fps, g] = geometryOfFaces(v.faces);
        std::set<std::string> shared;
        for (const auto& f : v.faces) {
          auto it = owners.find(index_.indexOf(f));
          if (it != owners.end()) for (const auto& r : it->second) if (r != ref) shared.insert(r);
        }
        if (!first) o += ',';
        first = false;
        o += "{\"ref\":";
        qjson::str(o, ref);
        o += ",\"feature\":";
        qjson::str(o, v.feature);
        o += ",\"faces\":[";
        for (size_t k = 0; k < fps.size(); k++) { if (k) o += ','; writeFingerprint(o, fps[k]); }
        o += "],\"geometry\":";
        writeGeometry(o, g);
        if (!shared.empty()) {
          o += ",\"sharedWith\":[";
          bool f2 = true;
          for (const auto& r : shared) { if (!f2) o += ','; f2 = false; qjson::str(o, r); }
          o += ']';
        }
        o += '}';
      }
      o += "]";
      std::string goneJson;
      for (const auto& x : removed) {
        const Name* n = names.get(x.ref);
        if (n && !n->faces.empty()) continue;
        goneJson += goneJson.empty() ? "" : ",";
        goneJson += "{\"ref\":";
        qjson::str(goneJson, x.ref);
        goneJson += ",\"feature\":";
        qjson::str(goneJson, x.feature);
        goneJson += ",\"owner\":";
        qjson::str(goneJson, x.owner);
        goneJson += '}';
      }
      if (!goneJson.empty()) o += ",\"removed\":[" + goneJson + "]";
      o += ",\"unnamed\":";
      int unnamed = 0;
      for (int i = 0; i < index_.size(); i++) if (!owners.count(i)) unnamed++;
      qjson::num(o, unnamed);
      namesMs = msSince(n0);
      const auto p0 = clock::now();
      o += ",\"props\":";
      props(o, cur, solidVolume);
      propsMs = msSince(p0);
      o += ",\"shape\":";
      qjson::str(o, keep(cur));
      o += surfacesJson;
    }
    o += ",\"timings\":{\"total\":";
    qjson::num(o, msSince(t0));
    o += ",\"features\":[";
    for (size_t i = 0; i < timingFeatures.size(); i++) { if (i) o += ','; o += timingFeatures[i]; }
    o += "],\"names\":";
    qjson::num(o, namesMs);
    o += ",\"props\":";
    qjson::num(o, propsMs);
    o += "}}";
  }

  /** One request's answer, as JSON (the `result` of the protocol's result message). */
  void handle(std::string& o, const std::string& method, const qjson::Value& params) {
    auto strParam = [&](const char* k) -> std::string {
      const qjson::Value* v = params.get(k);
      if (!v) return "undefined";
      if (v->isString()) return v->s;
      if (v->isNumber()) { std::string t; qjson::num(t, v->n); return t; }
      return "undefined";
    };
    auto numParam = [&](const char* k, double dflt) {
      const qjson::Value* v = params.get(k);
      return v && v->isNumber() ? v->n : dflt;
    };
    if (method == "info") return info(o);
    if (method == "load") return load(o, strParam("step"));
    if (method == "props") return props(o, shape(strParam("shape")));
    if (method == "mass") return mass(o, shape(strParam("shape")));
    if (method == "tessellate") {
      const qjson::Value* nv = params.get("normals");
      return tessellate(o, shape(strParam("shape")), numParam("linearDeflection", 0.1), numParam("angularDeflection", 0.5), nv && nv->kind == qjson::Value::Bool && nv->b);
    }
    if (method == "pad") return pad(o, params);
    if (method == "exportStep") return exportStep(o, params);
    if (method == "overlap") return overlap(o, params);
    if (method == "faceOutline") return faceOutline(o, params);
    if (method == "flatPattern") return flatPattern(o, params);
    if (method == "hlr") return hlr(o, params);
    if (method == "routeSweep") return routeSweep(o, params);
    if (method == "build") return build(o, params);
    if (method == "release") {
      o += "{\"released\":";
      qjson::num(o, release(params.get("shapes")));
      o += '}';
      return;
    }
    if (method == "shapes") {
      o += "{\"count\":";
      qjson::num(o, shapes.size());
      o += '}';
      return;
    }
    if (method == "forget") { o += "{\"forgotten\":"; qjson::num(o, forget()); o += '}'; return; }
    throw Error("the native engine has no method \"" + method + "\"");
  }
};

}  // namespace nw
