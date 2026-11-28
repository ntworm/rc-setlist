// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The rate limit of the doors a second computer knocks on to be paired.
//
// The code and the click share one budget: an address may knock five times
// in a minute, and everybody together twenty times. A client that keeps
// knocking on a closed door runs into the limit like one that keeps
// guessing a code.

/** Attempts one address may spend in a minute. */
const MAX_ATTEMPTS_PER_IP = 5;
/** Attempts everybody may spend in a minute. */
const MAX_ATTEMPTS_TOTAL = 20;
/** The rate-limit window. */
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
/** How many addresses are remembered for the rate limit. */
const MAX_TRACKED_IPS = 256;

interface AttemptWindow {
  count: number;
  windowStart: number;
}

const attemptsByIp = new Map<string, AttemptWindow>();
let totalAttempts: AttemptWindow = { count: 0, windowStart: 0 };

function windowExpired(window: AttemptWindow, now: number): boolean {
  return now - window.windowStart > RATE_LIMIT_WINDOW_MS;
}

function isRateLimited(ip: string, now: number): boolean {
  const ipWindow = attemptsByIp.get(ip);
  if (ipWindow && !windowExpired(ipWindow, now) && ipWindow.count >= MAX_ATTEMPTS_PER_IP) {
    return true;
  }
  if (!windowExpired(totalAttempts, now) && totalAttempts.count >= MAX_ATTEMPTS_TOTAL) {
    return true;
  }
  return false;
}

function pruneAttemptWindows(now: number): void {
  if (attemptsByIp.size <= MAX_TRACKED_IPS) return;
  for (const [ip, window] of attemptsByIp) {
    if (windowExpired(window, now)) attemptsByIp.delete(ip);
    if (attemptsByIp.size <= MAX_TRACKED_IPS) return;
  }
}

function recordAttempt(ip: string, now: number): void {
  const ipWindow = attemptsByIp.get(ip);
  if (!ipWindow || windowExpired(ipWindow, now)) {
    attemptsByIp.set(ip, { count: 1, windowStart: now });
  } else {
    ipWindow.count += 1;
  }
  if (windowExpired(totalAttempts, now)) {
    totalAttempts = { count: 1, windowStart: now };
  } else {
    totalAttempts.count += 1;
  }
  pruneAttemptWindows(now);
}

/**
 * Spends one attempt of an address, or reports that the limit was reached.
 *
 * The limit is checked before anything else is looked at, so an attempt
 * that is refused for the limit costs nothing and tells nothing.
 */
export function spendPairingAttempt(ip: string, now: number): boolean {
  if (isRateLimited(ip, now)) return false;
  recordAttempt(ip, now);
  return true;
}

/**
 * Forgets every attempt counter.
 */
export function resetPairingAttempts(): void {
  attemptsByIp.clear();
  totalAttempts = { count: 0, windowStart: 0 };
}
