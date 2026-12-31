// Pure parsing for Linux /proc/net/tcp and /proc/net/tcp6. Addresses are printed as
// 32-bit words in host byte order (little-endian on the TV); ports are big-endian hex.

export interface SocketEndpoint {
  readonly address: string;
  readonly port: number;
}

export interface SocketRow {
  readonly local: SocketEndpoint;
  readonly remote: SocketEndpoint;
  readonly state: number;
  readonly uid: number;
}

const IPV4_HEX = /^[0-9A-Fa-f]{8}$/;
const IPV6_HEX = /^[0-9A-Fa-f]{32}$/;
const PORT_HEX = /^[0-9A-Fa-f]{4}$/;
const DECIMAL = /^[0-9]{1,10}$/;
const STATE_HEX = /^[0-9A-Fa-f]{2}$/;
const TCP_TIME_WAIT = 6;
const MAX_UID = 4294967295;

// One little-endian 32-bit word to its four network-order bytes.
const wordBytes = (hex: string) => [
  parseInt(hex.slice(6, 8), 16),
  parseInt(hex.slice(4, 6), 16),
  parseInt(hex.slice(2, 4), 16),
  parseInt(hex.slice(0, 2), 16),
];

// IPv4 and IPv4-mapped IPv6 become dotted quads; other IPv6 values stay as lowercase hex.
export const decodeAddress = (hex: string): string | null => {
  if (IPV4_HEX.test(hex)) {
    return wordBytes(hex).join(".");
  }
  if (!IPV6_HEX.test(hex)) {
    return null;
  }
  const bytes: number[] = [];
  for (let offset = 0; offset < 32; offset += 8) {
    bytes.push(...wordBytes(hex.slice(offset, offset + 8)));
  }
  const mapped = bytes.slice(0, 10).every((value) => value === 0) && bytes[10] === 0xff && bytes[11] === 0xff;
  if (mapped) {
    return bytes.slice(12).join(".");
  }
  return bytes.map((value) => (value < 16 ? "0" : "") + value.toString(16)).join("");
};

const endpoint = (text: string): SocketEndpoint | null => {
  const parts = text.split(":");
  if (parts.length !== 2 || !PORT_HEX.test(parts[1])) {
    return null;
  }
  const address = decodeAddress(parts[0]);
  return address === null ? null : { address, port: parseInt(parts[1], 16) };
};

// Rows that cannot be read are skipped; the caller treats "no match" as a refusal.
export const parseProcNetTcp = (text: string): SocketRow[] => {
  const rows: SocketRow[] = [];
  const lines = text.split("\n");
  for (let index = 1; index < lines.length; index += 1) {
    const fields = lines[index].trim().split(/\s+/);
    if (fields.length < 8 || !/^[0-9]+:$/.test(fields[0])) {
      continue;
    }
    const local = endpoint(fields[1]);
    const remote = endpoint(fields[2]);
    if (!local || !remote || !STATE_HEX.test(fields[3]) || !DECIMAL.test(fields[7])) {
      continue;
    }
    const uid = parseInt(fields[7], 10);
    if (uid > MAX_UID) {
      continue;
    }
    rows.push({ local, remote, state: parseInt(fields[3], 16), uid });
  }
  return rows;
};

export type OwnerLookup =
  | { readonly found: true; readonly uid: number }
  | { readonly found: false; readonly reason: "socket_owner_not_found" | "socket_owner_ambiguous" };

const same = (value: SocketEndpoint, expected: SocketEndpoint) =>
  value.port === expected.port && value.address === expected.address;

// The client's own row has the client as local end and the server as remote end.
// TIME_WAIT rows belong to closed sockets and report uid 0, so they never identify a caller.
export const findSocketOwner = (
  tables: readonly string[],
  client: SocketEndpoint,
  server: SocketEndpoint,
): OwnerLookup => {
  const owners: number[] = [];
  for (const table of tables) {
    for (const row of parseProcNetTcp(table)) {
      if (row.state !== TCP_TIME_WAIT && same(row.local, client) && same(row.remote, server)) {
        if (owners.indexOf(row.uid) < 0) {
          owners.push(row.uid);
        }
      }
    }
  }
  if (owners.length === 1) {
    return { found: true, uid: owners[0] };
  }
  return { found: false, reason: owners.length ? "socket_owner_ambiguous" : "socket_owner_not_found" };
};
