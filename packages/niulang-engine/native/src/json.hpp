// A small JSON reader and writer for the worker's line protocol (batch 41 o1, Niulang 0239).
//
// Written here instead of taking a JSON library: the worker reads one small object per line ({type, id, method,
// params}) whose only large value is a STEP file's text, and writes numbers, arrays and short strings. Numbers are
// written as JavaScript's JSON.stringify writes them (the shortest text that reads back as the same double, -0 as 0,
// NaN and infinities as null), so the answers parse to the same values as the WebAssembly worker's.
#pragma once

#include <cctype>
#include <charconv>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace qjson {

struct Value {
  enum Kind { Null, Bool, Number, String, Array, Object } kind = Null;
  bool b = false;
  double n = 0;
  std::string s;
  std::vector<Value> a;
  std::map<std::string, Value> o;
  /** An object's keys in the order they came (a JavaScript object's order, for keys that aren't array indexes). */
  std::vector<std::string> keys;

  const Value* get(const std::string& k) const {
    if (kind != Object) return nullptr;
    auto it = o.find(k);
    return it == o.end() ? nullptr : &it->second;
  }
  bool isString() const { return kind == String; }
  bool isNumber() const { return kind == Number; }
};

class Reader {
 public:
  explicit Reader(const std::string& t) : t_(t) {}
  Value parse() {
    Value v = value();
    ws();
    if (i_ != t_.size()) fail("trailing text");
    return v;
  }

 private:
  const std::string& t_;
  size_t i_ = 0;
  [[noreturn]] void fail(const char* why) { throw std::runtime_error(std::string("bad JSON: ") + why); }
  void ws() {
    while (i_ < t_.size() && (t_[i_] == ' ' || t_[i_] == '\t' || t_[i_] == '\n' || t_[i_] == '\r')) i_++;
  }
  bool lit(const char* w) {
    size_t n = std::char_traits<char>::length(w);
    if (t_.compare(i_, n, w) == 0) {
      i_ += n;
      return true;
    }
    return false;
  }
  Value value() {
    ws();
    if (i_ >= t_.size()) fail("unexpected end");
    char c = t_[i_];
    Value v;
    if (c == '{') {
      v.kind = Value::Object;
      i_++;
      ws();
      if (i_ < t_.size() && t_[i_] == '}') {
        i_++;
        return v;
      }
      for (;;) {
        ws();
        if (i_ >= t_.size() || t_[i_] != '"') fail("expected a key");
        std::string k = str();
        ws();
        if (i_ >= t_.size() || t_[i_] != ':') fail("expected ':'");
        i_++;
        if (!v.o.count(k)) v.keys.push_back(k);
        v.o[k] = value();
        ws();
        if (i_ < t_.size() && t_[i_] == ',') { i_++; continue; }
        if (i_ < t_.size() && t_[i_] == '}') { i_++; return v; }
        fail("expected ',' or '}'");
      }
    }
    if (c == '[') {
      v.kind = Value::Array;
      i_++;
      ws();
      if (i_ < t_.size() && t_[i_] == ']') {
        i_++;
        return v;
      }
      for (;;) {
        v.a.push_back(value());
        ws();
        if (i_ < t_.size() && t_[i_] == ',') { i_++; continue; }
        if (i_ < t_.size() && t_[i_] == ']') { i_++; return v; }
        fail("expected ',' or ']'");
      }
    }
    if (c == '"') {
      v.kind = Value::String;
      v.s = str();
      return v;
    }
    if (lit("true")) { v.kind = Value::Bool; v.b = true; return v; }
    if (lit("false")) { v.kind = Value::Bool; v.b = false; return v; }
    if (lit("null")) return v;
    size_t start = i_;
    while (i_ < t_.size() && (std::isdigit(static_cast<unsigned char>(t_[i_])) || t_[i_] == '-' || t_[i_] == '+' || t_[i_] == '.' || t_[i_] == 'e' || t_[i_] == 'E')) i_++;
    if (start == i_) fail("unexpected character");
    v.kind = Value::Number;
    auto r = std::from_chars(t_.data() + start, t_.data() + i_, v.n);
    if (r.ec != std::errc()) fail("bad number");
    return v;
  }
  static void utf8(std::string& out, uint32_t cp) {
    if (cp < 0x80) out += static_cast<char>(cp);
    else if (cp < 0x800) { out += static_cast<char>(0xC0 | (cp >> 6)); out += static_cast<char>(0x80 | (cp & 0x3F)); }
    else if (cp < 0x10000) { out += static_cast<char>(0xE0 | (cp >> 12)); out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F)); out += static_cast<char>(0x80 | (cp & 0x3F)); }
    else { out += static_cast<char>(0xF0 | (cp >> 18)); out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F)); out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F)); out += static_cast<char>(0x80 | (cp & 0x3F)); }
  }
  uint32_t hex4() {
    if (i_ + 4 > t_.size()) fail("short \\u escape");
    uint32_t x = 0;
    for (int k = 0; k < 4; k++) {
      char h = t_[i_++];
      x <<= 4;
      if (h >= '0' && h <= '9') x |= h - '0';
      else if (h >= 'a' && h <= 'f') x |= h - 'a' + 10;
      else if (h >= 'A' && h <= 'F') x |= h - 'A' + 10;
      else fail("bad \\u escape");
    }
    return x;
  }
  std::string str() {
    i_++;  // the opening quote
    std::string out;
    for (;;) {
      size_t j = i_;
      while (j < t_.size() && t_[j] != '"' && t_[j] != '\\') j++;
      out.append(t_, i_, j - i_);
      i_ = j;
      if (i_ >= t_.size()) fail("unterminated string");
      if (t_[i_] == '"') { i_++; return out; }
      i_++;  // the backslash
      if (i_ >= t_.size()) fail("unterminated escape");
      char e = t_[i_++];
      switch (e) {
        case '"': out += '"'; break;
        case '\\': out += '\\'; break;
        case '/': out += '/'; break;
        case 'b': out += '\b'; break;
        case 'f': out += '\f'; break;
        case 'n': out += '\n'; break;
        case 'r': out += '\r'; break;
        case 't': out += '\t'; break;
        case 'u': {
          uint32_t cp = hex4();
          if (cp >= 0xD800 && cp < 0xDC00 && i_ + 1 < t_.size() && t_[i_] == '\\' && t_[i_ + 1] == 'u') {
            i_ += 2;
            uint32_t lo = hex4();
            if (lo >= 0xDC00 && lo < 0xE000) cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
            else { utf8(out, 0xFFFD); cp = lo; }
          }
          if (cp >= 0xD800 && cp < 0xE000) cp = 0xFFFD;  // a lone surrogate: as TextEncoder writes it
          utf8(out, cp);
          break;
        }
        default: fail("bad escape");
      }
    }
  }
};

inline Value parse(const std::string& t) { return Reader(t).parse(); }

// ── writing ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A number as JSON.stringify writes it: shortest round trip; -0 → 0; NaN, ±∞ → null. */
inline void num(std::string& out, double x) {
  if (!std::isfinite(x)) { out += "null"; return; }
  if (x == 0) { out += '0'; return; }
  char buf[40];
  // Integers below 2^53 as integers (JavaScript writes 12 for 12.0, and so does to_chars; this is only the fast path).
  if (std::fabs(x) < 9007199254740992.0 && x == std::floor(x)) {
    auto r = std::to_chars(buf, buf + sizeof buf, static_cast<long long>(x));
    out.append(buf, r.ptr);
    return;
  }
  auto r = std::to_chars(buf, buf + sizeof buf, x);
  // JavaScript writes exponents as e-7 / e+21; to_chars writes e-07 / e+21. The value reads back the same either way;
  // written like JavaScript so the text is the same too.
  std::string t(buf, r.ptr);
  size_t e = t.find('e');
  if (e != std::string::npos) {
    std::string mant = t.substr(0, e), ex = t.substr(e + 1);
    char sign = '+';
    if (!ex.empty() && (ex[0] == '-' || ex[0] == '+')) { sign = ex[0]; ex = ex.substr(1); }
    while (ex.size() > 1 && ex[0] == '0') ex = ex.substr(1);
    t = mant + "e" + sign + ex;
  }
  // JavaScript writes plain decimals from 1e-7 up to 1e21 (e.g. 0.000001, 123456789012345680000); to_chars picks the
  // shorter form. Both read back to the same double; the text differs only for such extreme values (not in meshes).
  out += t;
}

inline void str(std::string& out, const std::string& s) {
  out += '"';
  for (unsigned char c : s) {
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      case '\b': out += "\\b"; break;
      case '\f': out += "\\f"; break;
      default:
        if (c < 0x20) {
          char b[8];
          snprintf(b, sizeof b, "\\u%04x", c);
          out += b;
        } else out += static_cast<char>(c);
    }
  }
  out += '"';
}

}  // namespace qjson
