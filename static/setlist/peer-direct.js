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
  const HANDSHAKE_TIMEOUT_MS = 5_000;
  const PING_INTERVAL_MS = 2_000;
  const SILENCE_LIMIT_MS = 6_000;
  const FALLBACK_TTL_MS = 1_000;
  const FALLBACK_ACK_WAIT_MS = 1_500;
  // A Stop waiting for a slave that is down goes out only this long after it was pressed.
  const QUEUED_STOP_MAX_MS = 30_000;
  // A slave on another link protocol is tried again this rarely, until it is updated.
  const MISMATCH_RETRY_MS = 60_000;
  const MAX_REMEMBERED = 512;
  const FALLBACK_TYPES = new Set(['play', 'stop']);
  const CONFIRMED_RESULTS = new Set(['confirmed', 'late_confirmed']);
  // The link protocol this page speaks; a slave on another one gets nothing straight.
  const LINK_PROTOCOL = 2;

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

  /**
   * The badge of the page: like `summarizePaths`, and `dual` also needs the
   * master's own link to every following slave to be up.
   */
  function pathSummary(ctx, masterOpen, masterLinksUp = true) {
    const following = Math.max(ctx.followingCount, ctx.entries.size);
    return summarizePaths(following, syncedCount(ctx), masterOpen && masterLinksUp);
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
    entry.lastSeen = ctx.now();
    socket.onopen = () => {
      socket.send(JSON.stringify({ type: 'handshake', clientId: ctx.clientId }));
    };
    socket.onmessage = (event) => onSocketMessage(ctx, entry, socket, event);
    socket.onclose = () => onSocketClosed(ctx, entry, socket);
    socket.onerror = () => {};
    ensureTicker(ctx);
  }

  function onHandshakeAck(ctx, entry, socket, msg) {
    if (msg.linkProtocol !== LINK_PROTOCOL) {
      entry.protocolMismatch = true;
      dropStale(ctx, entry);
      return;
    }
    entry.protocolMismatch = false;
    const queued = entry.queuedStop;
    const fresh = queued && ctx.now() - queued.at <= QUEUED_STOP_MAX_MS;
    try {
      socket.send(JSON.stringify({ type: 'sync_confirm', stateVersion: msg.stateVersion }));
      if (fresh) socket.send(JSON.stringify(queued.frame));
    } catch {
      // The Stop stays queued; the close handler reconnects.
      return;
    }
    entry.queuedStop = null;
    entry.synced = true;
    entry.attempts = 0;
    ctx.onStatusChange();
  }

  function onSocketMessage(ctx, entry, socket, event) {
    if (entry.socket !== socket) return;
    // Any frame proves the slave is alive, an error to a ping from an older slave included.
    entry.lastSeen = ctx.now();
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!msg) return;
    if (msg.type === 'handshake_ack') onHandshakeAck(ctx, entry, socket, msg);
    else if (msg.type === 'direct_ack' && typeof msg.commandId === 'string') {
      onDirectAck(ctx, entry.target, msg);
    }
  }

  function markClosed(ctx, entry) {
    const wasSynced = entry.synced;
    entry.socket = null;
    entry.synced = false;
    if (wasSynced) ctx.onStatusChange();
    if (ctx.entries.get(entry.target.key) === entry) scheduleReconnect(ctx, entry);
  }

  function onSocketClosed(ctx, entry, socket) {
    if (entry.socket !== socket) return;
    markClosed(ctx, entry);
  }

  function scheduleReconnect(ctx, entry) {
    if (entry.retryTimer) return;
    const delay = entry.protocolMismatch
      ? MISMATCH_RETRY_MS
      : Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** entry.attempts);
    entry.attempts = Math.min(entry.attempts + 1, 4);
    entry.retryTimer = ctx.setTimer(() => {
      entry.retryTimer = null;
      if (ctx.entries.get(entry.target.key) === entry) openSocket(ctx, entry);
    }, delay);
  }

  /** Drops a socket that never finished its handshake or went silent. */
  function dropStale(ctx, entry) {
    const socket = entry.socket;
    try {
      socket?.close(4000, 'direct link silent');
    } catch {
      // already closing
    }
    markClosed(ctx, entry);
  }

  function checkEntry(ctx, entry, now) {
    if (!entry.socket) return;
    const limit = entry.synced ? SILENCE_LIMIT_MS : HANDSHAKE_TIMEOUT_MS;
    if (now - entry.lastSeen > limit) {
      dropStale(ctx, entry);
      return;
    }
    if (!entry.synced) return;
    try {
      entry.socket.send(JSON.stringify({ type: 'rtt_ping', t0: now }));
    } catch {
      // the close handler takes it from here
    }
  }

  /** One timer for every socket: pings the synced ones and drops the silent ones. */
  function ensureTicker(ctx) {
    if (ctx.ticker || ctx.entries.size === 0) return;
    ctx.ticker = ctx.setTimer(() => {
      ctx.ticker = null;
      const now = ctx.now();
      for (const entry of [...ctx.entries.values()]) checkEntry(ctx, entry, now);
      ensureTicker(ctx);
    }, PING_INTERVAL_MS);
  }

  function clearFallbacksFor(ctx, peerKey) {
    for (const [key, fallback] of [...ctx.fallbacks]) {
      if (!key.endsWith(`::${peerKey}`)) continue;
      ctx.clearTimer(fallback.timer);
      ctx.fallbacks.delete(key);
    }
  }

  function closeEntry(ctx, entry) {
    if (entry.retryTimer) ctx.clearTimer(entry.retryTimer);
    entry.retryTimer = null;
    clearFallbacksFor(ctx, entry.target.key);
    const socket = entry.socket;
    entry.socket = null;
    entry.synced = false;
    try {
      socket?.close(1000, 'target removed');
    } catch {
      // already closing
    }
  }

  /** What a direct answer to a command the master never saw means for the health bar. */
  function fallbackStatus(fallback, msg) {
    if (CONFIRMED_RESULTS.has(msg.result)) return msg.result;
    // A slave in Independent refuses on purpose; that is not a stop that failed.
    if (msg.reason === 'independent') return null;
    return fallback.commandType === 'stop' ? 'stop_unacked' : msg.result;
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
    const commandType = ctx.commandTypes.get(msg.commandId) || 'command';
    // Through the master the master reports the outcome; a direct answer only
    // adds a confirmation. Without the master the direct answer is all there is.
    if (!fallback) {
      if (confirmed) ctx.onCommandStatus(peerEvent(target, msg.commandId, commandType, msg.result));
      return;
    }
    const status = fallbackStatus(fallback, msg);
    if (status)
      ctx.onCommandStatus(peerEvent(target, msg.commandId, commandType, status, msg.reason));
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
      const status = commandType === 'stop' ? 'stop_unacked' : 'expired';
      ctx.onCommandStatus(peerEvent(target, commandId, commandType, status, 'timeout'));
    }, FALLBACK_ACK_WAIT_MS);
    ctx.fallbacks.set(key, { timer, commandType });
  }

  /**
   * Forgets the Stops waiting for a slave to answer again. A newer Play, or a
   * master that took the show back, makes them stale: sent later they would
   * stop a slave that is playing on purpose.
   */
  function clearQueuedStops(ctx) {
    for (const entry of ctx.entries.values()) entry.queuedStop = null;
  }

  function setTargets(ctx, rawTargets, followingCount) {
    const next = new Map(readTargets(rawTargets).map((t) => [t.key, t]));
    ctx.followingCount =
      Number.isInteger(followingCount) && followingCount >= 0 ? followingCount : 0;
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
      const entry = {
        target,
        socket: null,
        synced: false,
        attempts: 0,
        retryTimer: null,
        lastSeen: 0,
        queuedStop: null,
        protocolMismatch: false,
      };
      ctx.entries.set(key, entry);
      openSocket(ctx, entry);
    }
    ctx.onStatusChange();
  }

  /** Records when the phone sent a command, so its ack can say how much time is left. */
  function noteSent(ctx, commandId) {
    if (typeof commandId === 'string' && commandId !== '')
      remember(ctx.sentAt, commandId, ctx.now());
  }

  /** The time a relayed command has left once the phone's own wait is taken off. */
  function remainingTtl(ctx, ack) {
    if (typeof ack.deadlineMs !== 'number') return null;
    const sentAt = ctx.sentAt.get(ack.commandId);
    if (sentAt === undefined) return ack.deadlineMs;
    return Math.round(ack.deadlineMs - Math.max(0, ctx.now() - sentAt));
  }

  function forwardAck(ctx, ack) {
    if (!ack || typeof ack.commandId !== 'string' || !ack.wireCommand) return 0;
    const wireType = ack.wireCommand.type;
    if (typeof wireType !== 'string') return 0;
    remember(ctx.commandTypes, ack.commandId, commandTypeOf(wireType));
    clearQueuedStops(ctx);
    const ttlMs = remainingTtl(ctx, ack);
    // Never hand a slave a command whose time ran out on the way back.
    if (ttlMs !== null && ttlMs <= 0) return 0;
    const frame = buildDirectFrame(ack.wireCommand, ack.commandId, ttlMs, ack.transportSeq);
    return sendToSynced(ctx, frame).length;
  }

  function sendFallback(ctx, type) {
    if (!FALLBACK_TYPES.has(type)) return null;
    ctx.seq += 1;
    const commandId = `direct-${ctx.clientId}-${ctx.now()}-${ctx.seq}`;
    remember(ctx.commandTypes, commandId, type);
    const ttlMs = type === 'stop' ? null : FALLBACK_TTL_MS;
    const frame = buildDirectFrame({ type }, commandId, ttlMs, null);
    if (type === 'play') clearQueuedStops(ctx);
    const reached = sendToSynced(ctx, frame);
    const watched = [...reached];
    if (type === 'stop') {
      // A slave this Stop did not reach gets it as soon as it answers again,
      // and alarms if it does not answer in time.
      const reachedKeys = new Set(reached.map((t) => t.key));
      for (const entry of ctx.entries.values()) {
        if (reachedKeys.has(entry.target.key)) continue;
        entry.queuedStop = { frame, at: ctx.now() };
        watched.push(entry.target);
      }
    }
    for (const target of watched) {
      // A newer command for this slave replaces the alarm of the older one.
      clearFallbacksFor(ctx, target.key);
      ctx.onCommandStatus(peerEvent(target, commandId, type, 'pending'));
      armFallbackTimeout(ctx, target, commandId, type);
    }
    return { commandId, reached: reached.length, watched: watched.length };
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

  function createContext(options) {
    return {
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
      sentAt: new Map(),
      fallbacks: new Map(),
      followingCount: 0,
      ticker: null,
      seq: 0,
      idSeq: 0,
    };
  }

  /**
   * Creates the direct path of one controller page.
   *
   * `onStatusChange` runs when a slave socket opens or drops; `onCommandStatus`
   * receives `peer_command_status`-shaped events for the health bar.
   */
  function createPeerDirect(options) {
    const ctx = createContext(options);
    return Object.freeze({
      setTargets: (targets, followingCount) => setTargets(ctx, targets, followingCount),
      clearTargets: () => setTargets(ctx, [], 0),
      newCommandId: () => {
        ctx.idSeq += 1;
        return `stage-${ctx.clientId}-${ctx.now()}-${ctx.idSeq}`;
      },
      noteSent: (commandId) => noteSent(ctx, commandId),
      forwardAck: (ack) => forwardAck(ctx, ack),
      clearQueuedStops: () => clearQueuedStops(ctx),
      sendFallback: (type) => sendFallback(ctx, type),
      hasOpenDirectSocket: () => syncedCount(ctx) > 0,
      targetCount: () => ctx.entries.size,
      pathSummary: (masterOpen, masterLinksUp) => pathSummary(ctx, masterOpen, masterLinksUp),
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
