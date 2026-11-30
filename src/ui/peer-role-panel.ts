// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The role this computer chose for itself, and the click that pairs a slave.
//
// Each computer chooses only its own role: Master, the default, or Slave.
// A master sees the computers that wait in Slave mode and makes one its
// slave with one click. Nothing here changes the role of another computer:
// the click asks, and the other computer says yes only because its own
// operator chose Slave on it.

import {
  getOwnPeerRole,
  readPeerConfigs,
  setOwnPeerRole,
  type OwnPeerRole,
  type UiLocale,
} from '../preferences.js';
import { claim, DEFAULT_PEER_PORT } from '../runtime/pairing.js';
import { forgetSlaveRole } from '../runtime/peer-credentials.js';
import { startPeerLinks } from '../runtime/peer-link.js';
import { readHostPortInput } from './peer-host-input.js';
import {
  pairFailureText,
  roleNotStoredText,
  slaveModeRefusalText,
  unpairSlavesFirstText,
} from './peer-pair-text.js';

/** The prefix of the action that chooses the role of this computer. */
const ROLE_PREFIX = 'peer-role:';

/** The prefix of the action that makes a waiting computer the slave of this one. */
const CLAIM_PREFIX = 'peer-claim:';

/** The role and claim actions the panel may send. */
export type PeerRoleAction =
  { kind: 'role'; role: OwnPeerRole } | { kind: 'claim'; host: string; port: number };

/** The outcome of a role or claim action, as the panel reports it. */
export interface PeerRoleActionResult {
  ok: boolean;
  message?: string;
}

/**
 * Reads a role or claim action, or null when the string is neither. The
 * address of a claim is checked like the address of a pairing. The operator
 * may type the address of the slave with its port or without it: an address
 * alone names the port every RC Setlist serves on by default.
 */
export function parsePeerRoleAction(action: string): PeerRoleAction | null {
  if (action === `${ROLE_PREFIX}master` || action === `${ROLE_PREFIX}slave`) {
    return { kind: 'role', role: action.slice(ROLE_PREFIX.length) as OwnPeerRole };
  }
  if (!action.startsWith(CLAIM_PREFIX)) return null;
  const rest = readClaimAddress(action);
  const read = readHostPortInput(rest.includes(':') ? rest : `${rest}:${DEFAULT_PEER_PORT}`);
  return read ? { kind: 'claim', host: read.host, port: read.port } : null;
}

/**
 * The address of a claim as the operator meant it: a link with its scheme,
 * a trailing slash, a colon with no port after it, spaces around it or
 * digits from another keyboard layout all name the same computer.
 */
export function readClaimAddress(action: string): string {
  return action
    .slice(CLAIM_PREFIX.length)
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .replace(/:$/, '')
    .trim();
}

/**
 * Whether an action is a claim, whatever its address.
 */
export function isClaimAction(action: string): boolean {
  return action.startsWith(CLAIM_PREFIX);
}

/**
 * The name of a role or claim action for the log, without the address.
 */
export function sanitizePeerRoleAction(action: string): string | null {
  if (action.startsWith(CLAIM_PREFIX)) return 'peer-claim';
  if (action.startsWith(ROLE_PREFIX)) return 'peer-role';
  return null;
}

/**
 * The refusal a computer in Slave mode gives when it is asked to pair or
 * claim another, or null when this computer is a master.
 */
export function refuseWhileSlave(locale: UiLocale): PeerRoleActionResult | null {
  if (getOwnPeerRole() !== 'slave') return null;
  return { ok: false, message: slaveModeRefusalText(locale) };
}

/**
 * Makes the computer at the given address the slave of this one, and opens
 * the link to every computer this one is paired with.
 */
async function claimAndLink(
  host: string,
  port: number,
  locale: UiLocale,
): Promise<PeerRoleActionResult> {
  const refusal = refuseWhileSlave(locale);
  if (refusal) return refusal;
  const result = await claim(host, port);
  if (!result.ok || !result.config) {
    return { ok: false, message: pairFailureText(host, result.error ?? '', locale) };
  }
  startPeerLinks(readPeerConfigs());
  return { ok: true };
}

/**
 * Turns this computer into a slave. A master that still has slaves of its
 * own keeps its role: the operator unpairs them first.
 */
function becomeSlave(locale: UiLocale): PeerRoleActionResult {
  if (readPeerConfigs().length > 0) return { ok: false, message: unpairSlavesFirstText(locale) };
  if (!setOwnPeerRole('slave')) return { ok: false, message: roleNotStoredText(locale) };
  return { ok: true };
}

/**
 * Turns this computer into a master. A computer that is the slave of a
 * master stops being it, as when the pairing is undone on the slave: its
 * credentials are replaced, so the old master is shut out.
 */
function becomeMaster(locale: UiLocale): PeerRoleActionResult {
  if (!forgetSlaveRole()) return { ok: false, message: roleNotStoredText(locale) };
  if (!setOwnPeerRole('master')) return { ok: false, message: roleNotStoredText(locale) };
  return { ok: true };
}

/**
 * Runs a role or claim action.
 */
export async function runPeerRoleAction(
  parsed: PeerRoleAction,
  locale: UiLocale,
): Promise<PeerRoleActionResult> {
  if (parsed.kind === 'claim') return await claimAndLink(parsed.host, parsed.port, locale);
  if (parsed.role === getOwnPeerRole()) return { ok: true };
  return parsed.role === 'slave' ? becomeSlave(locale) : becomeMaster(locale);
}
