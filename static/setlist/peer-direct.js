// Copyright (c) 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The second path of a controller phone: one WebSocket straight to each paired
// slave, next to the master relay. The master hands the phone the slaves it may
// reach (`direct_targets`) and, for every play, stop, jump or panic the phone
// sent, the wire form the slaves receive (`command_ack`). The phone repeats that
// command to each slave with the same id, so a slave that hears it twice runs
// it once. With the master gone, Stop and Play still reach every slave.

(function peerDirectModule(globalScope) {
  'use strict';

  const RECONNECT_BASE_MS = 1_000;
  const RECONNECT_MAX_MS = 10_000;
  const FALLBACK_TTL_MS = 1_000;
  const FALLBACK_ACK_WAIT_MS = 1_500;
  const MAX_REMEMBERED = 512;
  const FALLBACK_TYPES = new Set(['play', 'stop']);
  const CONFIRMED_RESULTS = new Set(['confirmed', 'late_confirmed']);

  /** Brackets an IPv6 literal so it can sit before a port in a URL. */
  function formatWsHost(host) {
    const text = String(host || '');
    return text.includes(':') && !text.startsWith('[') ? `[${text}]` : text;
  }

  /** The identity of a target: a change in any part means a new socket. */
  function targetSignature(target) {
    return `${target.key}|${target.host}|${target.port}|${target.directToken}`;
  }

  /** Keeps only well-formed targets from a `direct_targets` frame. */
  function readTargets(raw) {
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (t) =>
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
   * master and every slave answer, `single` when one of them does not, `none`
   * when there is no slave to reach.
   */
  function summarizePaths(targetCount, syncedCount, masterOpen) {
    if (targetCount === 0) return 'none';
    return masterOpen && syncedCount === targetCount ? 'dual' : 'single';
  }

  function openSocket(ctx, entry) {
    const { target } = entry;
    const url = `${ctx.protocol}//${formatWsHost(target.host)}:${target.port}/ws?token=${encodeURIComponent(target.directToken)}`;
    let socket;
    try {
      socket = new ctx.WebSocketImpl(url);
    } catch {
      scheduleReconnect(ctx, entry);
      return;
    }
    entry.socket = socket;
    entry.synced = false;
    socket.onopen = () => {
      socket.send(JSON.stringify({ type: 'handshake', clientId: ctx.clientId }));
    };
    socket.onmessage = (event) => onSocketMessage(ctx, entry, socket, event);
    socket.onclose = () => onSocketClosed(ctx, entry, socket);
    socket.onerror = () => {};
  }

  function onSocketMessage(ctx, entry, socket, event) {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!msg || entry.socket !== socket) return;
    if (msg.type === 'handshake_ack') {
      socket.send(JSON.stringify({ type: 'sync_confirm', stateVersion: msg.stateVersion }));
      entry.synced = true;
      entry.attempts = 0;
      ctx.onStatusChange();
    } else if (msg.type === 'direct_ack' && typeof msg.commandId === 'string') {
      onDirectAck(ctx, entry.target, msg);
    }
  }

  function onSocketClosed(ctx, entry, socket) {
    if (entry.socket !== socket) return;
    const wasSynced = entry.synced;
    entry.socket = null;
    entry.synced = false;
    if (wasSynced) ctx.onStatusChange();
    if (ctx.entries.get(entry.target.key) === entry) scheduleReconnect(ctx, entry);
  }

  function scheduleReconnect(ctx, entry) {
    if (entry.retryTimer) return;
    const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** entry.attempts);
    entry.attempts = Math.min(entry.attempts + 1, 4);
    entry.retryTimer = ctx.setTimer(() => {
      entry.retryTimer = null;
      if (ctx.entries.get(entry.target.key) === entry) openSocket(ctx, entry);
    }, delay);
  }

  function closeEntry(ctx, entry) {
    if (entry.retryTimer) ctx.clearTimer(entry.retryTimer);
    entry.retryTimer = null;
    const socket = entry.socket;
    entry.socket = null;
    entry.synced = false;
    try {
      socket?.close(1000, 'target removed');
    } catch {
      // already closing
    }
  }

  function onDirectAck(ctx, target, msg) {
    const key = `${msg.commandId}::${target.key}`;
    const fallback = ctx.fallbacks.get(key);
    if (fallback) {
      ctx.clearTimer(fallback.timer);
      ctx.fallbacks.delete(key);
    }
    const confirmed = CONFIRMED_RESULTS.has(msg.result);
    if (confirmed) remember(ctx.confirmed, key, true);
    // Through the master the master reports the outcome; a direct answer only
    // adds a confirmation. Without the master the direct answer is all there is.
    if (!confirmed && !fallback) return;
    ctx.onCommandStatus({
      type: 'peer_command_status',
      peerKey: target.key,
      host: target.host,
      port: target.port,
      commandId: msg.commandId,
      commandType: ctx.commandTypes.get(msg.commandId) || 'command',
      status: msg.result,
      ...(msg.reason ? { reason: msg.reason } : {}),
    });
  }

  function sendToSynced(ctx, frame) {
    const json = JSON.stringify(frame);
    const reached = [];
    for (const entry of ctx.entries.values()) {
      if (!entry.synced || !entry.socket) continue;
      try {
        entry.socket.send(json);
        reached.push(entry.target);
      } catch {
        // the close handler takes it from here
      }
    }
    return reached;
  }

  function armFallbackTimeout(ctx, target, commandId, commandType) {
    const key = `${commandId}::${target.key}`;
    const timer = ctx.setTimer(() => {
      ctx.fallbacks.delete(key);
      ctx.onCommandStatus({
        type: 'peer_command_status',
        peerKey: target.key,
        host: target.host,
        port: target.port,
        commandId,
        commandType,
        status: commandType === 'stop' ? 'stop_unacked' : 'expired',
        reason: 'timeout',
      });
    }, FALLBACK_ACK_WAIT_MS);
    ctx.fallbacks.set(key, { timer });
  }

  function setTargets(ctx, rawTargets) {
    const next = new Map(readTargets(rawTargets).map((t) => [t.key, t]));
    for (const [key, entry] of [...ctx.entries]) {
      const wanted = next.get(key);
      if (wanted && targetSignature(wanted) === targetSignature(entry.target)) {
        next.delete(key);
        continue;
      }
      closeEntry(ctx, entry);
      ctx.entries.delete(key);
    }
    for (const [key, target] of next) {
      const entry = { target, socket: null, synced: false, attempts: 0, retryTimer: null };
      ctx.entries.set(key, entry);
      openSocket(ctx, entry);
    }
    ctx.onStatusChange();
  }

  function forwardAck(ctx, ack) {
    if (!ack || typeof ack.commandId !== 'string' || !ack.wireCommand) return 0;
    const wireType = ack.wireCommand.type;
    if (typeof wireType !== 'string') return 0;
    remember(ctx.commandTypes, ack.commandId, commandTypeOf(wireType));
    const frame = buildDirectFrame(
      ack.wireCommand,
      ack.commandId,
      ack.deadlineMs,
      ack.transportSeq,
    );
    return sendToSynced(ctx, frame).length;
  }

  function sendFallback(ctx, type) {
    if (!FALLBACK_TYPES.has(type)) return null;
    ctx.seq += 1;
    const commandId = `direct-${ctx.clientId}-${ctx.now()}-${ctx.seq}`;
    remember(ctx.commandTypes, commandId, type);
    const ttlMs = type === 'stop' ? null : FALLBACK_TTL_MS;
    const reached = sendToSynced(ctx, buildDirectFrame({ type }, commandId, ttlMs, null));
    for (const target of reached) {
      ctx.onCommandStatus({
        type: 'peer_command_status',
        peerKey: target.key,
        host: target.host,
        port: target.port,
        commandId,
        commandType: type,
        status: 'pending',
      });
      armFallbackTimeout(ctx, target, commandId, type);
    }
    return { commandId, reached: reached.length };
  }

  function filterPeerAlerts(ctx, peerAlerts) {
    if (!peerAlerts || typeof peerAlerts !== 'object') return peerAlerts;
    const kept = {};
    for (const [peerKey, alert] of Object.entries(peerAlerts)) {
      const id = alert && typeof alert.commandId === 'string' ? alert.commandId : '';
      if (!ctx.confirmed.has(`${id}::${peerKey}`)) kept[peerKey] = alert;
    }
    return kept;
  }

  function isAlertCoveredByDirect(ctx, payload) {
    if (!payload || payload.status === 'confirmed' || payload.status === 'pending') return false;
    return ctx.confirmed.has(`${payload.commandId}::${payload.peerKey}`);
  }

  function syncedCount(ctx) {
    let count = 0;
    for (const entry of ctx.entries.values()) if (entry.synced) count += 1;
    return count;
  }

  /**
   * Creates the direct path of one controller page.
   *
   * `onStatusChange` runs when a slave socket opens or drops; `onCommandStatus`
   * receives `peer_command_status`-shaped events for the health bar.
   */
  function createPeerDirect(options) {
    const ctx = {
      WebSocketImpl: options.WebSocketImpl,
      protocol: options.protocol === 'http:' ? 'ws:' : 'wss:',
      clientId: options.clientId || Math.random().toString(36).slice(2, 10),
      onStatusChange: options.onStatusChange || (() => {}),
      onCommandStatus: options.onCommandStatus || (() => {}),
      now: options.now || (() => Date.now()),
      setTimer: options.setTimer || ((fn, ms) => setTimeout(fn, ms)),
      clearTimer: options.clearTimer || ((id) => clearTimeout(id)),
      entries: new Map(),
      confirmed: new Map(),
      commandTypes: new Map(),
      fallbacks: new Map(),
      seq: 0,
    };
    return Object.freeze({
      setTargets: (targets) => setTargets(ctx, targets),
      clearTargets: () => setTargets(ctx, []),
      forwardAck: (ack) => forwardAck(ctx, ack),
      sendFallback: (type) => sendFallback(ctx, type),
      hasOpenDirectSocket: () => syncedCount(ctx) > 0,
      targetCount: () => ctx.entries.size,
      pathSummary: (masterOpen) => summarizePaths(ctx.entries.size, syncedCount(ctx), masterOpen),
      filterPeerAlerts: (peerAlerts) => filterPeerAlerts(ctx, peerAlerts),
      isAlertCoveredByDirect: (payload) => isAlertCoveredByDirect(ctx, payload),
    });
  }

  globalScope.RcPeerDirect = Object.freeze({
    createPeerDirect,
    buildDirectFrame,
    formatWsHost,
    readTargets,
    summarizePaths,
  });
})(typeof globalThis !== 'undefined' ? globalThis : this);
