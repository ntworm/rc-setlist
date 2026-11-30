/**
 * The panel of Live, served while it is open so that it can follow the
 * status of the link and of the OSC side by itself.
 *
 * One listener lives for one opening of the modal: plain HTTP, bound to
 * 127.0.0.1 on a port the system picks, behind a path that only this
 * opening knows. It serves the page the panel builds and the status the
 * page asks for every two seconds, and nothing else. When it cannot start,
 * the panel opens as the picture it always was.
 *
 * The host of the extension is a strict VM: no URL, no URLSearchParams.
 * The address of a request is split by hand.
 */

import * as http from 'node:http';
import { randomBytes } from 'node:crypto';
import type { AddressInfo, Socket } from 'node:net';

import { log } from '../util/log.js';

/** The host the listener answers on, and the only one it believes. */
const LIVE_HOST = '127.0.0.1';

/** How often the page asks for the status. */
export const PANEL_LIVE_INTERVAL_MS = 2000;

/** What the page repaints by itself. */
export interface PanelLiveStatus {
  peer: unknown;
  osc: unknown;
  running: boolean;
  serverNow: number;
}

/** Reads the status at the moment the page asks for it. */
export type PanelLiveStatusReader = () => PanelLiveStatus | Promise<PanelLiveStatus>;

/** One listener, for one opening of the modal. */
export interface PanelLiveListener {
  address: string;
  port: number;
  nonce: string;
  url: string;
  statusPath: string;
  stop(): Promise<void>;
}

type LiveRoute = 'page' | 'status' | null;

const LOOPBACK = new Set(['127.0.0.1', '::ffff:127.0.0.1', '::1']);

/**
 * Puts the address of the status into the page, right after `<body>`.
 */
export function injectLiveGlobal(html: string, statusPath: string): string {
  const config = JSON.stringify({ statusPath, intervalMs: PANEL_LIVE_INTERVAL_MS });
  const script = `<script>window.RC_PANEL_LIVE = ${config};</script>`;
  return html.replace('<body>', () => `<body>${script}`);
}

/**
 * Which of the two routes a path is, for this nonce.
 */
function routeOf(rawUrl: string | undefined, nonce: string): LiveRoute {
  const pathname = (rawUrl || '').split('?')[0] ?? '';
  if (pathname === `/panel/${nonce}`) return 'page';
  if (pathname === `/panel/${nonce}/status`) return 'status';
  return null;
}

/**
 * Ends a request with a status code and an optional body.
 */
function send(res: http.ServerResponse, code: number, body = '', type = 'text/plain'): void {
  res.writeHead(code, {
    'Content-Type': `${type}; charset=utf-8`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

/**
 * The status code a request is refused with, or 0 when it may go on.
 */
function refusal(req: http.IncomingMessage, port: number, route: LiveRoute): number {
  if (!LOOPBACK.has(req.socket.remoteAddress || '')) return 403;
  if (req.headers.host !== `${LIVE_HOST}:${port}`) return 403;
  if (req.method !== 'GET') return 405;
  if (!route) return 404;
  return 0;
}

/**
 * Answers one request of the page.
 */
async function answer(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  page: { port: number; nonce: string; html: string; readStatus: PanelLiveStatusReader },
): Promise<void> {
  const route = routeOf(req.url, page.nonce);
  const refused = refusal(req, page.port, route);
  if (refused) {
    send(res, refused);
    return;
  }
  if (route === 'page') {
    send(res, 200, page.html, 'text/html');
    return;
  }
  try {
    send(res, 200, JSON.stringify(await page.readStatus()), 'application/json');
  } catch {
    send(res, 500);
  }
}

/**
 * Starts the listener of one opening: it serves the page and its status.
 */
export async function startPanelLive(
  html: string,
  readStatus: PanelLiveStatusReader,
): Promise<PanelLiveListener> {
  const nonce = randomBytes(16).toString('hex');
  const statusPath = `/panel/${nonce}/status`;
  const page = { port: 0, nonce, html: injectLiveGlobal(html, statusPath), readStatus };
  const sockets = new Set<Socket>();
  const server = http.createServer((req, res) => {
    // Nothing may escape into the host of the extensions, not even a reply
    // to a socket that closed first.
    answer(req, res, page).catch(() => {
      if (!res.headersSent) res.destroy();
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, LIVE_HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });
  // A loose error would take down the host of every extension of Live.
  server.on('error', (err) => {
    log.warn('panel', 'live panel listener error', { error: err.message });
  });
  const bound = server.address() as AddressInfo;
  page.port = bound.port;
  const stop = (): Promise<void> =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      for (const socket of sockets) socket.destroy();
    });
  const url = `http://${LIVE_HOST}:${page.port}/panel/${nonce}`;
  return { address: bound.address, port: page.port, nonce, url, statusPath, stop };
}

/**
 * Starts the listener, or says why it could not and returns nothing.
 */
export async function tryStartPanelLive(
  html: string,
  readStatus: PanelLiveStatusReader,
  start: typeof startPanelLive = startPanelLive,
): Promise<PanelLiveListener | null> {
  try {
    return await start(html, readStatus);
  } catch (err) {
    log.warn('panel', 'live panel listener failed, opening the snapshot', {
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * The address the modal opens: the listener when there is one, the
 * picture of the page otherwise.
 */
export function panelModalUrl(live: PanelLiveListener | null, html: string): string {
  return live ? live.url : `data:text/html,${encodeURIComponent(html)}`;
}

/** The part of the UI of Live the panel opens its modal with. */
export interface PanelModalHost {
  showModalDialog(url: string, width: number, height: number): Promise<string>;
}

/**
 * Opens the modal of the panel: served live when there is a status to
 * read, as the picture of today otherwise. The listener always stops when
 * the modal returns or throws; its answer is handed back untouched.
 */
export async function openPanelModal(
  ui: PanelModalHost,
  html: string,
  readStatus: PanelLiveStatusReader | null,
): Promise<string> {
  const live = readStatus ? await tryStartPanelLive(html, readStatus) : null;
  try {
    return await ui.showModalDialog(panelModalUrl(live, html), 880, 780);
  } finally {
    if (live) await live.stop();
  }
}
