// The native engine worker (batch 41 o1 and o2, Niulang 0239 amending D0023): OCCT 8.0.1, dynamically linked
// (conda-forge's `occt` novtk build, LGPL-2.1 as a separate library), in its own process, speaking the Qixi worker
// line protocol (Zhinü D0252, `qixi-worker/1`, packages/core/src/jobs.ts) with Niulang's engine messages
// (@niulang/core engine.ts) exactly as the WebAssembly worker does (packages/niulang-engine/src/occt-worker.ts).
//
// It answers only some messages so far; its `ready` line and its `info` answer list them (`methods`, and for `build`
// the steps it builds, `buildOps`), and the engine host (packages/niulang-engine/src/index.ts) sends every other
// message to the WebAssembly worker. Each method is a port of the WebAssembly worker's method of the same name, call
// for call (engine.hpp; the comments name it), so the two give the same shapes: the same OCCT version
// (replicad-opencascadejs 1.2.1 is built from OCCT V8_0_1) and the same calls in the same order. What doesn't touch
// OCCT (sketch profiles, plane frames, the prefix cache's keys) the host works out in TypeScript and sends along
// (src/native-prep.ts), so that logic exists once.
//
// Shape ids are "n1", "n2", … (the WebAssembly worker's are "s1", …), so the host can tell whose a shape is.
#include <chrono>
#include <cstdio>
#include <iostream>
#include <string>
#include <unistd.h>

#include "engine.hpp"

namespace {

constexpr const char* PROTOCOL = "qixi-worker/1";  // @zhinu/core WORKER_PROTOCOL

/** The protocol's stream: the process's stdout as it started (fd 1 itself goes to stderr, see main). */
FILE* proto = nullptr;

void send(const std::string& line) {
  std::fwrite(line.data(), 1, line.size(), proto);
  std::fputc('\n', proto);
  std::fflush(proto);
}

}  // namespace

int main() {
  const auto t0 = std::chrono::steady_clock::now();
  std::ios::sync_with_stdio(false);
  // Anything a library prints (OCCT's STEP reader writes statistics to stdout) goes to stderr, which the job runner
  // keeps for its error reports; the protocol keeps the real stdout to itself.
  proto = fdopen(dup(1), "w");
  if (!proto) return 1;
  dup2(2, 1);
  nw::Engine engine;
  {
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    std::string m = "{\"type\":\"ready\",\"protocol\":\"";
    m += PROTOCOL;
    m += "\",\"title\":";
    qjson::str(m, nw::BUILD + ", OCCT " + OCC_VERSION_COMPLETE);
    std::string methods;
    for (const auto& x : nw::METHODS) methods += (methods.empty() ? "" : " ") + x;
    m += ",\"lines\":[";
    qjson::str(m, "engine: occt-native");
    m += ',';
    qjson::str(m, "build: " + nw::BUILD);
    m += ',';
    qjson::str(m, std::string("OCCT ") + OCC_VERSION_COMPLETE);
    m += ',';
    qjson::str(m, "engine protocol " + std::to_string(nw::ENGINE_PROTOCOL));
    m += ',';
    qjson::str(m, "methods: " + methods);
    m += ',';
    qjson::str(m, "loaded in " + std::to_string(ms) + " ms");
    m += "]}";
    send(m);
  }
  std::string line;
  while (std::getline(std::cin, line)) {
    qjson::Value msg;
    try {
      msg = qjson::parse(line);
    } catch (...) {
      continue;  // not a message
    }
    const qjson::Value* type = msg.get("type");
    if (!type || !type->isString()) continue;
    if (type->s == "stop") return 0;
    const qjson::Value* id = msg.get("id");
    if (type->s != "request" || !id || !id->isString() || id->s.empty()) continue;  // "cancel": requests run to the end
    const qjson::Value* method = msg.get("method");
    static const qjson::Value empty = [] { qjson::Value v; v.kind = qjson::Value::Object; return v; }();
    const qjson::Value* params = msg.get("params");
    if (!params || params->kind != qjson::Value::Object) params = &empty;
    // What a long request is doing, at most every 250 ms (as occt-worker.ts's `progress`).
    auto last = std::chrono::steady_clock::now() - std::chrono::seconds(1);
    const std::string rid = id->s;
    nw::progress = [&last, rid](const std::string& text, double fraction) {
      const auto now = std::chrono::steady_clock::now();
      if (now - last < std::chrono::milliseconds(250)) return;
      last = now;
      std::string p = "{\"type\":\"progress\",\"id\":";
      qjson::str(p, rid);
      p += ",\"text\":";
      qjson::str(p, text);
      p += ",\"fraction\":";
      qjson::num(p, fraction);
      p += '}';
      send(p);
    };
    std::string out = "{\"type\":\"result\",\"id\":";
    qjson::str(out, id->s);
    out += ",\"result\":";
    try {
      engine.handle(out, method && method->isString() ? method->s : "undefined", *params);
      out += '}';
      send(out);
    } catch (const Standard_Failure& e) {
      std::string err = "{\"type\":\"error\",\"id\":";
      qjson::str(err, id->s);
      err += ",\"message\":";
      const char* w = e.what();
      qjson::str(err, std::string("OCCT error") + (w && *w ? std::string(" (") + w + ")" : ""));
      err += '}';
      send(err);
    } catch (const std::exception& e) {
      std::string err = "{\"type\":\"error\",\"id\":";
      qjson::str(err, id->s);
      err += ",\"message\":";
      qjson::str(err, e.what());
      err += '}';
      send(err);
    }
    nw::progress = nullptr;
    engine.endRequest();
  }
  return 0;
}
