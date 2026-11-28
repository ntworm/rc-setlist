import { expect, test } from '@playwright/test';

// The card of the other computers: this computer chooses its own role, and
// a master makes a computer that waits in Slave mode its slave with a click.
const PEER = {
  statusText: 'Not paired with a second computer',
  paired: false,
  host: '',
  port: 4444,
  localIp: '192.168.1.50',
  code: null,
  canGenerateCode: true,
  codeHint: '',
  ownRole: 'master',
  discovered: [
    { host: '192.168.1.77', name: 'Studio', port: 4444, claimable: true },
    { host: '192.168.1.78', name: 'Backline', port: 4444 },
  ],
};

const panelInit = ({ peer, locale }) => {
  window.INITIAL_IS_RUNNING = true;
  window.INITIAL_PORT = 4444;
  window.INITIAL_TLS = true;
  window.INITIAL_PRIMARY_IP = '192.168.1.50';
  window.INITIAL_TOKEN = 'fixture-token';
  window.INITIAL_LOCALE = locale;
  window.INITIAL_STORAGE_INITIALIZED = true;
  window.INITIAL_PEER = peer;
  window.__messages = [];
  const post = (message) => window.__messages.push(message);
  window.webkit = { messageHandlers: { live: { postMessage: post } } };
};

async function openCard(page, peer = PEER, locale = 'en') {
  await page.setViewportSize({ width: 760, height: 600 });
  await page.addInitScript(panelInit, { peer, locale });
  await page.goto('/panel/index.html');
  await page.locator('#tabNetwork').click();
}

async function sentActions(page) {
  return page.evaluate(() =>
    (window.__messages || []).map((message) => JSON.parse(message.params[0]).action),
  );
}

test('the card shows the role of this computer and sends the other one', async ({ page }) => {
  await openCard(page);
  const master = page.locator('[data-own-role="master"]');
  const slave = page.locator('[data-own-role="slave"]');
  await expect(master).toHaveAttribute('aria-pressed', 'true');
  await expect(slave).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#peerOwnRoleHint')).toBeHidden();
  // The role already chosen sends nothing.
  await master.click();
  expect(await sentActions(page)).toEqual([]);
  await slave.click();
  expect(await sentActions(page)).toEqual(['peer-role:slave']);
});

test('a master makes a waiting computer its slave with one click', async ({ page }) => {
  await openCard(page);
  await page.locator('#btnPeerToggle').click();
  const claims = page.locator('#peerFoundList .peer-claim');
  // Only the computer that waits in Slave mode has the button.
  await expect(claims).toHaveCount(1);
  await expect(claims).toHaveText('Make slave');
  await claims.click();
  expect(await sentActions(page)).toEqual(['peer-claim:192.168.1.77:4444']);
});

test('a computer in Slave mode waits and offers no Make slave', async ({ page }) => {
  await openCard(page, { ...PEER, ownRole: 'slave' }, 'pt-BR');
  await expect(page.locator('[data-own-role="slave"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#peerOwnRoleHint')).toBeVisible();
  await expect(page.locator('#peerOwnRoleHint')).toContainText('Esperando um master');
  await page.locator('#btnPeerToggle').click();
  await expect(page.locator('#peerFoundList .peer-claim')).toHaveCount(0);
  await expect(page.locator('#peerFoundList button')).toHaveCount(2);
});
