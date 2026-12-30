// Loaded before a test's own server (node --import): names under example.test are this computer, so that an AI there is "somebody else's" to Qixi and no question leaves.
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";

const real = dns.lookup;
dns.lookup = (host, ...rest) => real(/(^|\.)example\.test$/.test(host) ? "127.0.0.1" : host, ...rest);
syncBuiltinESMExports();
