// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The addresses the panel hands to the network stack, checked first.

/**
 * Whether an address may be paired with.
 *
 * Only a plain IPv4 address or a plain host name: letters, digits, dots and
 * hyphens, with no port, no path and no shell punctuation. The address is
 * about to be handed to the network stack, and a name is all it needs to be.
 */
export function isValidPeerHost(host: string): boolean {
  if (!/^[A-Za-z0-9.-]+$/.test(host)) return false;
  if (host.length === 0 || host.length > 253) return false;
  if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return false;
  if (!hasValidLabels(host)) return false;
  // An address made only of digits and dots claims to be an IPv4 address, so
  // it has to be one: 192.168.1.256 is not a name, it is a wrong address.
  if (/^[0-9.]+$/.test(host)) return isIpv4(host);
  return true;
}

/**
 * Whether every label of a host name is a label a name may have.
 */
function hasValidLabels(host: string): boolean {
  for (const label of host.split('.')) {
    if (label.length === 0 || label.length > 63) return false;
    if (!/^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)) return false;
  }
  return true;
}

/**
 * Whether a string is an IPv4 address.
 */
function isIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => /^(0|[1-9][0-9]{0,2})$/.test(part) && Number(part) <= 255);
}

/** The address and the port of one computer: to unpair it, or to claim it. */
export function readHostPortInput(rest: string): { host: string; port: number } | null {
  const separator = rest.lastIndexOf(':');
  if (separator <= 0) return null;
  const host = rest.slice(0, separator).trim().toLowerCase();
  const portText = rest.slice(separator + 1).trim();
  if (!/^[0-9]{1,5}$/.test(portText)) return null;
  const port = Number(portText);
  if (port < 1 || port > 65535 || !isValidPeerHost(host)) return null;
  return { host, port };
}
