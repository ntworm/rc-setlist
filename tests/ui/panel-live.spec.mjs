import { expect, test } from '@playwright/test';

// The live mode of the panel: the extension serves the page from its
// loopback listener and the page reads the status of the link by itself.
const STATUS_PATH = '/panel/0123456789abcdef0123456789abcdef/status';

const PEER = {
  statusText: 'Paired',
  paired: true,
  host: '',
  port: 4444,
  localIp: '192.168.1.50',
  code: null,
  canGenerateCode: true,
  codeHint: '',
  role: 'master',
  roleText: 'Master',
  peers: [{ host: '192.168.0.2', port: 4444, connected: true, statusText: 'Up' }],
};

const OSC = { state: 'responding', bridge: 'rcbridge', bridgeVersion: 'RC Bridge 1.2.0' };

const panelInit = ({ peer, osc, live, locale }) => {
  window.INITIAL_IS_RUNNING = true;
  window.INITIAL_PORT = 4444;
  window.INITIAL_TLS = true;
  window.INITIAL_LOCALE = locale;
  window.INITIAL_STORAGE_INITIALIZED = true;
  window.INITIAL_OSC_DIAGNOSTICS = osc;
  window.INITIAL_NETWORK = { candidates: [], primaryIp: '192.168.1.50', announcedIp: '' };
  window.INITIAL_PEER = peer;
  if (live) window.RC_PANEL_LIVE = live;
};

function statusBody(peers, osc = OSC) {
  return JSON.stringify({ peer: { ...PEER, peers }, osc, running: true, serverNow: Date.now() });
}

async function openPanel(page, live, locale = 'en') {
  await page.setViewportSize({ width: 760, height: 600 });
  await page.addInitScript(panelInit, { peer: PEER, osc: OSC, live, locale });
  await page.goto('/panel/index.html');
  await page.locator('#tabNetwork').click();
}

const LIVE = { statusPath: STATUS_PATH, intervalMs: 300 };

test('the peer list follows the status without a click', async ({ page }) => {
  let peers = PEER.peers;
  await page.route(`**${STATUS_PATH}`, (route) =>
    route.fulfill({ contentType: 'application/json', body: statusBody(peers) }),
  );
  // The interval the extension uses.
  await openPanel(page, { statusPath: STATUS_PATH, intervalMs: 2000 });
  const rows = page.locator('#peerList li');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('#panelLiveBadge')).toHaveText('Live');

  await page.locator('#btnPeerToggle').click();
  await page.locator('#peerHostInput').fill('10.0.0.9');

  peers = [
    ...PEER.peers,
    { host: '192.168.0.3', port: 4444, connected: false, statusText: 'Down' },
  ];
  await expect(rows).toHaveCount(2, { timeout: 5000 });
  await expect(rows.nth(1)).toContainText('192.168.0.3:4444');
  await expect(page.locator('#peerHostInput')).toHaveValue('10.0.0.9');
});

test('the OSC status follows the status too', async ({ page }) => {
  let osc = OSC;
  await page.route(`**${STATUS_PATH}`, (route) =>
    route.fulfill({ contentType: 'application/json', body: statusBody(PEER.peers, osc) }),
  );
  await openPanel(page, LIVE);
  await page.locator('#tabMain').click();
  await expect(page.locator('#oscStatusDot')).toHaveClass(/active/);
  osc = { state: 'no-reply' };
  await expect(page.locator('#oscStatusDot')).toHaveClass(/warning/, { timeout: 5000 });
});

test('two failed answers say the page is a snapshot, and Live comes back', async ({ page }) => {
  let failing = true;
  await page.route(`**${STATUS_PATH}`, (route) =>
    failing
      ? route.fulfill({ status: 500, body: '' })
      : route.fulfill({ contentType: 'application/json', body: statusBody(PEER.peers) }),
  );
  await openPanel(page, LIVE);
  const badge = page.locator('#panelLiveBadge');
  await expect(badge).toHaveText('Snapshot: press Refresh', { timeout: 5000 });
  await expect(badge).toHaveClass(/is-snapshot/);
  failing = false;
  await expect(badge).toHaveText('Live', { timeout: 5000 });
});

test('the snapshot text speaks Portuguese', async ({ page }) => {
  await page.route(`**${STATUS_PATH}`, (route) => route.fulfill({ status: 500, body: '' }));
  await openPanel(page, LIVE, 'pt-BR');
  await expect(page.locator('#panelLiveBadge')).toHaveText('Retrato: aperte Atualizar', {
    timeout: 5000,
  });
});

test('without the live global the page asks for nothing and hides the badge', async ({ page }) => {
  const asked = [];
  page.on('request', (request) => {
    if (request.url().includes('/status')) asked.push(request.url());
  });
  await openPanel(page, undefined);
  await page.waitForTimeout(2500);
  expect(asked).toEqual([]);
  await expect(page.locator('#panelLiveBadge')).toBeHidden();
  const defined = await page.evaluate(() => typeof window.RC_PANEL_LIVE);
  expect(defined).toBe('undefined');
});
