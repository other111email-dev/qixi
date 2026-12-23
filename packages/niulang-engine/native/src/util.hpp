// Small helpers shared by the native worker's messages (batch 41 o2, Niulang 0239): vectors, JavaScript's number
// formatting and Math.hypot, shape sets with IsSame lookups, ordered names, JSON params.
#pragma once

#include <TopTools_ShapeMapHasher.hxx>
#include <NCollection_IndexedMap.hxx>
#include <TopoDS_Shape.hxx>
#include <gp_Dir.hxx>
#include <gp_Pnt.hxx>
#include <gp_Vec.hxx>

#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <initializer_list>
#include <optional>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

#include "json.hpp"

namespace nw {

struct Error : std::runtime_error {
  using std::runtime_error::runtime_error;
};

using V3 = std::array<double, 3>;

/**
 * What printf must be given to round as JavaScript's toFixed: an exact tie (20.3125 to 3 places) goes away from zero there,
 * to the even digit in printf. A tie is an odd multiple of 2^-(d+1), so it can be told exactly.
 */
inline double tieAway(double x, int d) {
  const double k = std::ldexp(x, d + 1);
  if (std::fabs(k) >= 9007199254740992.0 || k != std::trunc(k) || std::fmod(k, 2) == 0) return x;
  return std::nextafter(x, x < 0 ? -HUGE_VAL : HUGE_VAL);
}
/** `+n.toFixed(d)`: rounded to d decimals (exact decimal rounding, as JavaScript's toFixed). */
inline double fixed(double x, int d) {
  char buf[400];
  std::snprintf(buf, sizeof buf, "%.*f", d, tieAway(x, d));
  return std::strtod(buf, nullptr);
}
inline double r9(double x) { return fixed(x, 9); }
/** A number as JavaScript writes it in a template string (`${x}`). */
inline std::string jsNum(double x) {
  std::string o;
  qjson::num(o, x);
  return o;
}
/** `n.toFixed(d)` as text (for error messages). */
inline std::string fixedText(double x, int d) {
  char buf[400];
  std::snprintf(buf, sizeof buf, "%.*f", d, tieAway(x, d));
  std::string s(buf);
  if (s.size() > 1 && s[0] == '-' && s.find_first_not_of("-0.") == std::string::npos) s = s.substr(1);  // (-0).toFixed → "0"
  return s;
}

/**
 * JavaScript's Math.hypot as V8 computes it (src/builtins/math.tq `MathHypot`: the largest magnitude scaled out, the
 * squares summed with Kahan's compensation), so a distance the WebAssembly worker compares comes out the same here.
 */
inline double jshypot(std::initializer_list<double> xs) {
  double mx = 0;
  bool nan = false;
  for (double x : xs) {
    double a = std::fabs(x);
    if (std::isinf(a)) return INFINITY;
    if (std::isnan(a)) nan = true;
    else if (a > mx) mx = a;
  }
  if (nan) return NAN;
  if (mx == 0) return 0;
  double sum = 0, comp = 0;
  for (double x : xs) {
    double n = std::fabs(x) / mx;
    double summand = n * n - comp;
    double prelim = sum + summand;
    comp = (prelim - sum) - summand;
    sum = prelim;
  }
  return std::sqrt(sum) * mx;
}

inline gp_Pnt pnt(const V3& p) { return gp_Pnt(p[0], p[1], p[2]); }
inline gp_Dir dir(const V3& v) { return gp_Dir(v[0], v[1], v[2]); }
inline V3 xyz(const gp_Pnt& p) { return {p.X(), p.Y(), p.Z()}; }
inline V3 xyz(const gp_Dir& p) { return {p.X(), p.Y(), p.Z()}; }
inline V3 rv(const V3& v) { return {r9(v[0]), r9(v[1]), r9(v[2])}; }

// ── JSON params ──
inline V3 v3(const qjson::Value* v) {
  if (!v || v->kind != qjson::Value::Array || v->a.size() < 3) throw Error("expected a point [x, y, z]");
  return {v->a[0].n, v->a[1].n, v->a[2].n};
}
inline std::optional<double> optNum(const qjson::Value& o, const char* k) {
  const qjson::Value* v = o.get(k);
  if (v && v->isNumber()) return v->n;
  return std::nullopt;
}
inline double num(const qjson::Value& o, const char* k, double dflt = NAN) {
  const qjson::Value* v = o.get(k);
  if (!v) return dflt;
  if (v->isNumber()) return v->n;
  return NAN;  // a JavaScript number from anything else: NaN, which the checks below refuse as the TypeScript does
}
inline std::string strOf(const qjson::Value& o, const char* k, const std::string& dflt = "") {
  const qjson::Value* v = o.get(k);
  return v && v->isString() ? v->s : dflt;
}
inline bool boolOf(const qjson::Value& o, const char* k) {
  const qjson::Value* v = o.get(k);
  return v && v->kind == qjson::Value::Bool && v->b;
}
inline bool has(const qjson::Value& o, const char* k) {
  const qjson::Value* v = o.get(k);
  return v && v->kind != qjson::Value::Null;
}

// ── JSON output ──
inline void key(std::string& o, const char* k, bool first = false) {
  if (!first) o += ',';
  o += '"';
  o += k;
  o += "\":";
}
inline void vec(std::string& o, const V3& v) {
  o += '[';
  qjson::num(o, v[0]);
  o += ',';
  qjson::num(o, v[1]);
  o += ',';
  qjson::num(o, v[2]);
  o += ']';
}

// ── shapes ──
using ShapeMap = NCollection_IndexedMap<TopoDS_Shape, TopTools_ShapeMapHasher>;
using Shapes = std::vector<TopoDS_Shape>;

/**
 * Shapes with IsSame lookups, first-seen order (occt-worker.ts `Shapes`: TopTools_ShapeMapHasher, as TopExp::MapShapes
 * uses, so the same TShape and Location are one entry whatever their orientation, and the first one is kept).
 */
struct ShapeSet {
  ShapeMap m;
  int indexOf(const TopoDS_Shape& s) const { return m.FindIndex(s) - 1; }
  bool has(const TopoDS_Shape& s) const { return m.Contains(s); }
  const TopoDS_Shape* get(const TopoDS_Shape& s) const {
    const int i = m.FindIndex(s);
    return i ? &m.FindKey(i) : nullptr;
  }
  bool add(const TopoDS_Shape& s) {
    const int n = m.Extent();
    m.Add(s);
    return m.Extent() > n;
  }
  int size() const { return m.Extent(); }
  const TopoDS_Shape& at(int i) const { return m.FindKey(i + 1); }
  Shapes list() const {
    Shapes out;
    out.reserve(m.Extent());
    for (int i = 1; i <= m.Extent(); i++) out.push_back(m.FindKey(i));
    return out;
  }
};

/** A name (ref id): the feature that made it and the faces it stands for now (D0032). */
struct Name {
  std::string feature;
  Shapes faces;
};

/** Names in insertion order, as a JavaScript Map keeps them (setting a name again keeps its place). */
struct Names {
  std::vector<std::pair<std::string, Name>> v;
  std::unordered_map<std::string, size_t> at;
  const Name* get(const std::string& k) const {
    auto it = at.find(k);
    return it == at.end() ? nullptr : &v[it->second].second;
  }
  Name* get(const std::string& k) {
    auto it = at.find(k);
    return it == at.end() ? nullptr : &v[it->second].second;
  }
  void set(const std::string& k, Name n) {
    auto it = at.find(k);
    if (it != at.end()) v[it->second].second = std::move(n);
    else {
      at[k] = v.size();
      v.emplace_back(k, std::move(n));
    }
  }
  /** `new Map([...this, ...o])`. */
  Names with(const Names& o) const {
    Names r = *this;
    for (const auto& [k, n] : o.v) r.set(k, n);
    return r;
  }
  void erase(const std::string& k) {
    auto it = at.find(k);
    if (it == at.end()) return;
    v.erase(v.begin() + static_cast<long>(it->second));
    at.clear();
    for (size_t i = 0; i < v.size(); i++) at[v[i].first] = i;
  }
  size_t size() const { return v.size(); }
};

/** @niulang/core featureRefId. */
inline std::string featureRef(const std::string& feature, const std::string& role, const std::string& element = "") {
  std::string r = "ref-" + feature + "-" + (role == "edge" ? (element.empty() ? std::string("undefined") : element) : role);
  if (role == "side" && !element.empty()) r += "-" + element;
  return r;
}

}  // namespace nw
