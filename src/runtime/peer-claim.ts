// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The click that makes a computer the slave of a master, with no code.
//
// A computer becomes claimable when its operator chose Slave for it in the
// card of the other computers. From then on the first master that asks gets
// it: there is no code and nothing to confirm on the slave. Once it is
// paired it is locked to that master, and another master is refused until
// the slave is unpaired. The master it already has may ask again, because a
// master that lost its pairing has to be able to find its slave back.
//
// Nothing here is a secret, so nothing needs a constant-time comparison: the
// door is open to anybody on the network for as long as the operator leaves
// it open. The rate limit is the one of the code.

import { getOwnPeerRole, readSlaveRole } from '../preferences.js';
import { spendPairingAttempt } from './pairing-rate-limit.js';
import { syncInboundSlaveRole } from './peer-inbound.js';

export type PeerClaimStatus = 'accepted' | 'not_claimable' | 'claimed' | 'rate_limited';

/**
 * Whether this computer says on the network that a master may claim it:
 * it chose Slave, it serves over TLS and it is nobody's slave yet.
 */
export function isClaimable(tls: boolean): boolean {
  if (!tls || getOwnPeerRole() !== 'slave') return false;
  return readSlaveRole() === null;
}

/**
 * The address a request came from, written the IPv4 way when it is one.
 */
export function masterAddressOf(rawAddress: string): string {
  return rawAddress.startsWith('::ffff:') ? rawAddress.slice(7) : rawAddress;
}

/**
 * Spends one claim of the given address.
 *
 * The rate limit is checked first, so a client that keeps asking runs into
 * it whatever the answer would have been. A computer that did not choose
 * Slave is not claimable; one that is the slave of another master is
 * claimed. The master it already has is welcome again.
 */
export function attemptPeerClaim(
  rawAddress: string,
  tls: boolean,
  now: number = Date.now(),
): PeerClaimStatus {
  if (!spendPairingAttempt(rawAddress, now)) return 'rate_limited';
  if (!tls || getOwnPeerRole() !== 'slave') return 'not_claimable';
  const current = readSlaveRole();
  if (current && current.masterAddress !== masterAddressOf(rawAddress)) return 'claimed';
  queueMicrotask(() => {
    syncInboundSlaveRole();
  });
  return 'accepted';
}
