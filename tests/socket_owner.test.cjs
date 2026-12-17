"use strict";
// Socket owner lookup for Home mode changes. Tables follow the Linux /proc/net/tcp format.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { loadTypeScript } = require("./helpers/load_typescript.cjs");
const { serviceFactory } = require("./helpers/load_service.cjs");

const { decodeAddress, findSocketOwner, parseProcNetTcp } = loadTypeScript("launcher/src/service/procNetTcp.ts");
const createCallerCheck = serviceFactory("caller-check", "launcher/src/service/createCallerCheck.ts");

const HEADER = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n";
const HEADER6 =
  "  sl  local_address                         remote_address                        st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n";
const SERVER = { address: "127.0.0.1", port: 47790 };
const row = (sl, local, remote, state, uid) =>
  `  ${sl}: ${local} ${remote} ${state} 00000000:00000000 00:00000000 00000000  ${uid}        0 ${1000 + sl} 1 00000000 20 4 30 10 -1\n`;
const LISTEN = row(0, "0100007F:BAAE", "00000000:0000", "0A", 5001);

test("addresses decode from little-endian words, including IPv4-mapped IPv6", () => {
  assert.equal(decodeAddress("0100007F"), "127.0.0.1");
  assert.equal(decodeAddress("0101A8C0"), "192.168.1.1");
  assert.equal(decodeAddress("0000000000000000FFFF00000100007F"), "127.0.0.1");
  assert.equal(decodeAddress("00000000000000000000000001000000"), "00000000000000000000000000000001");
  assert.equal(decodeAddress("0100007"), null);
  assert.equal(decodeAddress("ZZ00007F"), null);
});

test("rows keep both endpoints, state and uid; malformed lines are skipped", () => {
  const rows = parseProcNetTcp(
    HEADER +
      LISTEN +
      row(1, "0100007F:A3F2", "0100007F:BAAE", "01", 901) +
      "  2: garbage\n" +
      row(3, "0100007F:XYZW", "0100007F:BAAE", "01", 901) +
      row(4, "0100007F:A3F3", "0100007F:BAAE", "01", "-1") +
      "\n",
  );
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [
    { local: { address: "127.0.0.1", port: 47790 }, remote: { address: "0.0.0.0", port: 0 }, state: 10, uid: 5001 },
    { local: { address: "127.0.0.1", port: 41970 }, remote: SERVER, state: 1, uid: 901 },
  ]);
  assert.deepEqual(parseProcNetTcp(""), []);
  assert.deepEqual(parseProcNetTcp(HEADER), []);
});

test("the client's row is matched by both endpoints, not by the server's accepted socket", () => {
  const table =
    HEADER +
    LISTEN +
    row(1, "0100007F:BAAE", "0100007F:A3F2", "01", 5001) +
    row(2, "0100007F:A3F2", "0100007F:BAAE", "01", 901) +
    row(3, "0100007F:A3F3", "0100007F:BAAE", "01", 5001) +
    row(4, "0100007F:A3F2", "0100007F:1F49", "01", 0);
  assert.deepEqual(findSocketOwner([table], { address: "127.0.0.1", port: 41970 }, SERVER), { found: true, uid: 901 });
  assert.deepEqual(findSocketOwner([table], { address: "127.0.0.1", port: 41971 }, SERVER), {
    found: true,
    uid: 5001,
  });
  assert.deepEqual(findSocketOwner([table], { address: "127.0.0.1", port: 41972 }, SERVER), {
    found: false,
    reason: "socket_owner_not_found",
  });
});

test("IPv4-mapped tcp6 rows are found; TIME_WAIT rows and conflicting owners are not trusted", () => {
  const tcp6 =
    HEADER6 +
    row(0, "0000000000000000FFFF00000100007F:A3F2", "0000000000000000FFFF00000100007F:BAAE", "01", 901) +
    row(1, "0000000000000000FFFF00000100007F:A3F3", "0000000000000000FFFF00000100007F:BAAE", "06", 0);
  assert.deepEqual(findSocketOwner([HEADER, tcp6], { address: "127.0.0.1", port: 41970 }, SERVER), {
    found: true,
    uid: 901,
  });
  assert.equal(findSocketOwner([tcp6], { address: "127.0.0.1", port: 41971 }, SERVER).found, false);
  const conflict = HEADER + row(0, "0100007F:A3F2", "0100007F:BAAE", "01", 5001);
  assert.deepEqual(findSocketOwner([conflict, tcp6], { address: "127.0.0.1", port: 41970 }, SERVER), {
    found: false,
    reason: "socket_owner_ambiguous",
  });
  const duplicate = HEADER + row(0, "0100007F:A3F2", "0100007F:BAAE", "01", 901);
  assert.equal(findSocketOwner([duplicate, tcp6], { address: "127.0.0.1", port: 41970 }, SERVER).uid, 901);
});

test("the caller check allows only the helper uid and fails closed", () => {
  const tables = {
    "/proc/net/tcp":
      HEADER +
      LISTEN +
      row(1, "0100007F:A3F2", "0100007F:BAAE", "01", 901) +
      row(2, "0100007F:A3F3", "0100007F:BAAE", "01", 5001),
  };
  const reads = [];
  const read = (path) => {
    reads.push(path);
    if (!(path in tables)) throw Object.assign(new Error("missing"), { code: "ENOENT" });
    return tables[path];
  };
  const check = createCallerCheck({ read });
  assert.deepEqual(check(41970), { allowed: true, uid: 901 });
  assert.deepEqual(reads, ["/proc/net/tcp", "/proc/net/tcp6"]);
  assert.deepEqual(check(41971), { allowed: false, reason: "caller_not_helper", uid: 5001, unverified: false });
  assert.deepEqual(check(41972), { allowed: false, reason: "socket_owner_not_found", unverified: true });
  for (const port of [undefined, null, 0, -1, 1.5, 65536, "41970"]) {
    assert.deepEqual(check(port), { allowed: false, reason: "socket_port_unknown", unverified: true }, String(port));
  }
  const unreadable = createCallerCheck({
    read() {
      throw new Error("denied");
    },
  });
  assert.deepEqual(unreadable(41970), { allowed: false, reason: "socket_owner_unreadable", unverified: true });
  assert.equal(createCallerCheck({ read, helperUid: 5001 })(41971).allowed, true, "the allowed uid is injectable");
  assert.equal(createCallerCheck({ read, helperUid: 5001 })(41970).allowed, false);
});

test(
  "the default reader reads this host's socket table without throwing",
  { skip: process.platform !== "linux" },
  () => {
    const verdict = createCallerCheck()(1);
    assert.equal(verdict.allowed, false);
  },
);
