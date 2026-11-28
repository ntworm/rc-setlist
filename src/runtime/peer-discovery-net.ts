// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The arithmetic of IPv4 addresses the discovery needs: which address may
// be a computer of the network, which network it sits on, and where the
// broadcast of a network goes. Nothing here touches a socket.

/** One interface of this computer, as the subnet test needs it. */
export type LocalInterface = { address: string; netmask: string };

/** The four bytes of an IPv4 address, or null when it is not one. */
function ipv4Bytes(address: string): number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (!match) return null;
  const bytes = match.slice(1).map((part) => Number(part));
  if (bytes.some((byte) => byte > 255)) return null;
  return bytes;
}
/**
 * The address written the one way, when it is one another computer could be
 * reached at: not the network itself, not this machine, not a link without a
 * server, not a group nor the reserved range above it.
 */
export function usableHost(address: string): string | null {
  const bytes = ipv4Bytes(address);
  if (!bytes) return null;
  const [first = 0, second = 0] = bytes;
  if (first === 0 || first === 127 || first >= 224) return null;
  if (first === 169 && second === 254) return null;
  return bytes.join('.');
}
/** Whether an address sits on the network one interface of this computer is on. */
export function sameSubnet(address: string, local: LocalInterface): boolean {
  const host = ipv4Bytes(address);
  const other = ipv4Bytes(local.address);
  const mask = ipv4Bytes(local.netmask);
  if (!host || !other || !mask) return false;
  return host.every((byte, index) => {
    const bits = mask[index] ?? 0;
    return (byte & bits) === ((other[index] ?? 0) & bits);
  });
}
/** The broadcast address of one interface: the network with the mask turned off. */
export function broadcastAddress(address: string, netmask: string): string | null {
  const host = ipv4Bytes(address);
  const mask = ipv4Bytes(netmask);
  if (!host || !mask) return null;
  return host.map((byte, index) => byte | (~(mask[index] ?? 255) & 255)).join('.');
}
