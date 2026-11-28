// Copyright © 2026 Gabriel Worm
// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Source: https://github.com/ntworm/ableton-rc-setlist
//
// The rate limit of the doors a second computer knocks on to be paired.
//
// Each door has a budget of its own: an address may knock five times in a
// minute, and everybody together twenty times. A client that keeps knocking
// on a closed door runs into the limit like one that keeps guessing a code.
// The code and the click do not share a budget, so a flood of claims cannot
// lock the code out, and a flood of guesses cannot lock the click out.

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

/** One budget of attempts: spending an attempt, and forgetting them all. */
export interface AttemptBudget {
  /**
   * Spends one attempt of an address, or reports that the limit was reached.
   * An attempt refused for the limit costs nothing and tells nothing.
   */
  spend(ip: string, now: number): boolean;
  /** Forgets every attempt counter. */
  reset(): void;
}

function windowExpired(window: AttemptWindow, now: number): boolean {
  return now - window.windowStart > RATE_LIMIT_WINDOW_MS;
}

/** Counts one attempt in a window, opening a new window when the old one ended. */
function countIn(window: AttemptWindow | undefined, now: number): AttemptWindow {
  if (!window || windowExpired(window, now)) return { count: 1, windowStart: now };
  window.count += 1;
  return window;
}

/**
 * A budget of attempts of its own.
 */
export function createAttemptBudget(): AttemptBudget {
  const attemptsByIp = new Map<string, AttemptWindow>();
  let total: AttemptWindow = { count: 0, windowStart: 0 };

  const isLimited = (ip: string, now: number): boolean => {
    const ipWindow = attemptsByIp.get(ip);
    if (ipWindow && !windowExpired(ipWindow, now) && ipWindow.count >= MAX_ATTEMPTS_PER_IP) {
      return true;
    }
    return !windowExpired(total, now) && total.count >= MAX_ATTEMPTS_TOTAL;
  };

  const prune = (now: number): void => {
    if (attemptsByIp.size <= MAX_TRACKED_IPS) return;
    for (const [ip, window] of attemptsByIp) {
      if (windowExpired(window, now)) attemptsByIp.delete(ip);
      if (attemptsByIp.size <= MAX_TRACKED_IPS) return;
    }
  };

  return {
    spend(ip, now) {
      if (isLimited(ip, now)) return false;
      attemptsByIp.set(ip, countIn(attemptsByIp.get(ip), now));
      total = countIn(total, now);
      prune(now);
      return true;
    },
    reset() {
      attemptsByIp.clear();
      total = { count: 0, windowStart: 0 };
    },
  };
}
