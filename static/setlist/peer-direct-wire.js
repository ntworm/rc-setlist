// Copyright (c) 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// Pure helpers of the phone's direct path (peer-direct.js): the targets the
// master hands out, the frames a slave receives straight and the badge rule.

(function peerDirectWireModule(globalScope) {
  'use strict';

  const MAX_REMEMBERED = 512;

  /** Brackets an IPv6 literal so it can sit before a port in a URL. */
  function formatWsHost(host) {
    const text = String(host || '');
    return text.includes(':') && !text.startsWith('[') ? `[${text}]` : text;
  }

  /** The identity of a target: a change in any part means a new socket. */
  function targetSignature(target) {
    return `${target.key}|${target.host}|${target.port}|${target.directToken}`;
  }

  function isValidTarget(t) {
    return Boolean(
      t &&
      typeof t.key === 'string' &&
      t.key !== '' &&
      typeof t.host === 'string' &&
      t.host !== '' &&
      Number.isInteger(t.port) &&
      t.port > 0 &&
      t.port <= 65535 &&
      typeof t.directToken === 'string' &&
      t.directToken !== '',
    );
  }

  /** Keeps only well-formed targets from a `direct_targets` frame. */
  function readTargets(raw) {
    return Array.isArray(raw) ? raw.filter(isValidTarget) : [];
  }

  /** The command name the health bar shows for a wire command type. */
  function commandTypeOf(wireType) {
    return wireType === 'jump_time' ? 'jump' : wireType;
  }

  /** Remembers a value in a Map that never grows past `MAX_REMEMBERED` entries. */
  function remember(map, key, value) {
    map.delete(key);
    map.set(key, value);
    while (map.size > MAX_REMEMBERED) map.delete(map.keys().next().value);
  }

  /**
   * Builds the frame a slave receives straight from the phone. The fields the
   * slave refuses when empty are left out instead of sent as null.
   */
  function buildDirectFrame(wireCommand, commandId, ttlMs, transportSeq) {
    const frame = { ...wireCommand, commandId };
    delete frame.ttlMs;
    delete frame.transportSeq;
    if (typeof ttlMs === 'number' && ttlMs > 0) frame.ttlMs = ttlMs;
    if (Number.isInteger(transportSeq) && transportSeq > 0) frame.transportSeq = transportSeq;
    return frame;
  }

  /**
   * Says how many paths a controller phone has to the slaves: `dual` when the
   * master and every following slave answer straight, `single` when one of them
   * does not, `none` when there is no following slave. A following slave that
   * has no direct target (paired before 1.3.0) counts as one that does not answer.
   */
  function summarizePaths(followingCount, syncedCount, masterOpen) {
    if (followingCount === 0) return 'none';
    return masterOpen && syncedCount >= followingCount ? 'dual' : 'single';
  }

  function peerEvent(target, commandId, commandType, status, reason) {
    return {
      type: 'peer_command_status',
      peerKey: target.key,
      host: target.host,
      port: target.port,
      commandId,
      commandType,
      status,
      ...(reason ? { reason } : {}),
    };
  }

  globalScope.RcPeerDirectWire = Object.freeze({
    buildDirectFrame,
    commandTypeOf,
    formatWsHost,
    peerEvent,
    readTargets,
    remember,
    summarizePaths,
    targetSignature,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
