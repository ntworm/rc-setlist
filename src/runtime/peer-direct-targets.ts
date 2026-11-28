// Copyright (c) 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// Validation and master-side reconciliation of slave peer_direct_sync frames,
// and the direct targets and command acks the master hands to a controller phone.

import { bridgeState, broadcastState } from './bridge-state.js';
import { isIndependentTarget, type FollowModeTargetView } from './peer-follow-mode.js';
import { peerCommandId } from './peer-message.js';
import type { PeerPendingTable, PendingEntry } from './peer-pending.js';

const MAX_SYNC_CONFIRMED_IDS = 512;
const MAX_SYNC_COMMAND_ID_LEN = 256;
const MAX_SYNC_TRANSPORT_SEQ = Number.MAX_SAFE_INTEGER - 1_000_000;

/** Minimal outbound link target surface needed to reconcile `peer_direct_sync`. */
export interface DirectSyncTarget {
  readonly key: string;
  readonly pending: PeerPendingTable;
  readonly config: { readonly host: string; readonly port: number };
}

/** Minimal command reference required to broadcast a confirmed `peer_command_status`. */
export type ConfirmedRef = Pick<PendingEntry, 'originalCommandId' | 'commandId' | 'commandType'>;

function isValidSyncSeq(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_SYNC_TRANSPORT_SEQ
  );
}

function parseConfirmedIds(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_SYNC_CONFIRMED_IDS) return null;
  const confirmedIds: string[] = [];
  for (const id of raw) {
    if (typeof id !== 'string' || id.length === 0 || id.length > MAX_SYNC_COMMAND_ID_LEN) {
      return null;
    }
    confirmedIds.push(id);
  }
  return confirmedIds;
}

/** Validates a `peer_direct_sync` frame and returns a clean copy or `null` when malformed. */
export function parsePeerDirectSync(
  message: Record<string, unknown>,
): { confirmedIds: string[]; lastExecutedTransportSeq: number } | null {
  if (message.type !== 'peer_direct_sync') return null;
  const seq = message.lastExecutedTransportSeq;
  if (!isValidSyncSeq(seq)) return null;
  const confirmedIds = parseConfirmedIds(message.confirmedIds);
  if (confirmedIds === null) return null;
  return { confirmedIds, lastExecutedTransportSeq: seq };
}

function reconcileConfirmedId(
  target: DirectSyncTarget,
  id: string,
  clearAlert: (entry: PendingEntry) => void,
  broadcastConfirmed: (entry: ConfirmedRef) => void,
): void {
  const match = target.pending.onExternalConfirm(id);
  if (match) {
    if (match.kind === 'active') {
      clearAlert(match.entry);
    } else {
      const existing = bridgeState.peerAlerts[target.key];
      if (existing && existing.commandId === match.entry.originalCommandId) {
        delete bridgeState.peerAlerts[target.key];
        broadcastState();
      }
    }
    broadcastConfirmed(match.entry);
    return;
  }
  const existing = bridgeState.peerAlerts[target.key];
  if (existing && peerCommandId(existing.commandId) === id) {
    delete bridgeState.peerAlerts[target.key];
    broadcastState();
    broadcastConfirmed({
      originalCommandId: existing.commandId,
      commandId: id,
      commandType: existing.commandType,
    });
  }
}

/**
 * Reconciles confirmed direct command IDs against pending entries and alerts,
 * advancing `masterTransportSeq` without moving `masterTargetSeq`.
 */
export function applyPeerDirectSync(
  target: DirectSyncTarget,
  sync: { confirmedIds: string[]; lastExecutedTransportSeq: number },
  clearAlert: (entry: PendingEntry) => void,
  broadcastConfirmed: (entry: ConfirmedRef) => void,
): void {
  for (const id of sync.confirmedIds) {
    reconcileConfirmedId(target, id, clearAlert, broadcastConfirmed);
  }
  bridgeState.masterTransportSeq = Math.max(
    bridgeState.masterTransportSeq,
    sync.lastExecutedTransportSeq,
  );
}

/** One paired slave the phone may reach straight, without the master in between. */
export interface DirectTarget {
  key: string;
  host: string;
  port: number;
  directToken: string;
}

/** What the master hands a controller phone in a `direct_targets` frame. */
export interface DirectTargetsFrame {
  targets: DirectTarget[];
  /** Every slave that follows the master, with a direct target or not. */
  followingCount: number;
}

/** Minimal outbound link surface needed to list the direct targets of the phone. */
export interface DirectTargetSource extends FollowModeTargetView {
  readonly key: string;
  readonly stopped?: boolean;
  readonly state: FollowModeTargetView['state'] & {
    readonly fingerprintMismatch?: boolean;
    readonly versionMismatch?: boolean;
  };
  readonly config: {
    readonly host: string;
    readonly port: number;
    readonly directToken?: string;
    readonly directHost?: string;
  };
}

/**
 * Whether the master relays to this slave at all: a link stopped on a changed
 * certificate or another protocol version gets nothing, straight or relayed.
 */
function isFollowingSlave(source: DirectTargetSource): boolean {
  if (source.stopped === true || source.state.fingerprintMismatch === true) return false;
  if (source.state.versionMismatch === true) return false;
  return !isIndependentTarget(source);
}

/**
 * Lists the paired slaves a controller phone can reach straight: every
 * following slave that handed out a direct token when it was paired. A slave
 * paired before the direct token existed stays on the master path alone until
 * it is paired again; it still counts in `followingCount`, so the phone knows
 * one path is missing.
 */
export function buildDirectTargets(sources: Iterable<DirectTargetSource>): DirectTargetsFrame {
  const targets: DirectTarget[] = [];
  let followingCount = 0;
  for (const source of sources) {
    if (!isFollowingSlave(source)) continue;
    followingCount += 1;
    const token = source.config.directToken;
    if (!token) continue;
    targets.push({
      key: source.key,
      host: source.config.directHost || source.config.host,
      port: source.config.port,
      directToken: token,
    });
  }
  targets.sort((a, b) => a.key.localeCompare(b.key));
  return { targets, followingCount };
}

let lastPublishedTargets = '';

/** Sends the direct target list to every controller when it changed since the last send. */
export function publishDirectTargets(frame: DirectTargetsFrame): void {
  const server = bridgeState.wsServer;
  // Test doubles of the server may not carry every method.
  if (!server || typeof server.sendToControllers !== 'function') return;
  const json = JSON.stringify(frame);
  if (json === lastPublishedTargets) return;
  lastPublishedTargets = json;
  server.sendToControllers({ type: 'direct_targets', ...frame });
}

/** Forgets the last published list, so the next publish always sends. */
export function resetDirectTargets(): void {
  lastPublishedTargets = '';
}

/** The parts of a relayed command the phone needs to repeat it to each slave. */
export interface RelayedForAck {
  readonly wireCommand: Record<string, unknown>;
  readonly transportSeq: number | null;
  readonly deadlineAt: number | null;
  readonly createdAt: number;
}

/**
 * Builds the `command_ack` the master sends to the phone that sent a command:
 * the wire form the slaves receive (without its id, which the phone keeps),
 * the transport sequence and the time left before the command expires.
 */
export function buildCommandAck(
  originalCommandId: string,
  relayed: RelayedForAck,
): Record<string, unknown> {
  const wireCommand = { ...relayed.wireCommand };
  delete wireCommand.commandId;
  const deadlineMs =
    relayed.deadlineAt === null
      ? null
      : Math.max(1, Math.round(relayed.deadlineAt - relayed.createdAt));
  return {
    type: 'command_ack',
    commandId: originalCommandId,
    transportSeq: relayed.transportSeq,
    deadlineMs,
    wireCommand,
  };
}
