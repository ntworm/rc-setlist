/**
 * The live mode of the panel: the status of the link and of the OSC side,
 * read again every few seconds while the modal is open.
 *
 * It only runs when the extension served the page from its loopback
 * listener and said so with window.RC_PANEL_LIVE. The page of the kit and
 * the picture of the modal never define it, and then this does nothing.
 *
 * Each reading is asked for after the previous one settled, never on top
 * of it. After two readings in a row fail, the badge says the page is a
 * picture again; it keeps asking, and says Live on the next answer.
 */
(function () {
  'use strict';

  const config = window.RC_PANEL_LIVE;
  const Panel = window.RcPanel;
  if (!config || !Panel || typeof config.statusPath !== 'string') return;

  const shell = Panel.shell;
  const TIMEOUT_MS = 1500;
  const FAILURES_FOR_SNAPSHOT = 2;
  const intervalMs = Number(config.intervalMs) > 0 ? Number(config.intervalMs) : 2000;
  let failures = 0;

  /**
   * The badge next to the status of the second computer.
   */
  function renderBadge() {
    const badge = shell.el('panelLiveBadge');
    if (!badge) return;
    const live = failures < FAILURES_FOR_SNAPSHOT;
    const key = live ? 'live.on' : 'live.snapshot';
    badge.setAttribute('data-rc-text', key);
    badge.textContent = shell.text(key);
    badge.classList.toggle('is-snapshot', !live);
    badge.hidden = false;
  }

  /**
   * One reading of the status, given up after the timeout.
   */
  async function readStatus() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(config.statusPath, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`status ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Puts a reading into the page and repaints the parts that follow it.
   */
  function apply(status) {
    if (!status || typeof status !== 'object') throw new Error('empty status');
    if (status.peer) window.INITIAL_PEER = status.peer;
    if (status.osc) window.INITIAL_OSC_DIAGNOSTICS = status.osc;
    if (typeof Panel.repaintLive === 'function') Panel.repaintLive();
  }

  /**
   * Reads, repaints, and asks again once this reading settled.
   */
  async function poll() {
    try {
      apply(await readStatus());
      failures = 0;
    } catch {
      failures += 1;
    }
    renderBadge();
    setTimeout(poll, intervalMs);
  }

  renderBadge();
  setTimeout(poll, intervalMs);
})();
