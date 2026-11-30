import { expect, test } from '@playwright/test';

// The card of the other computers: this computer chooses its own role, and
// a master makes a computer that waits in Slave mode its slave with a click.
const PEER = {
  statusText: 'Not paired with a second computer',
  paired: false,
  host: '',
  port: 4444,
  localIp: '192.168.1.50',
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
  await expect(page.locator('#peerFoundList button')).toHaveCount(0);
  await expect(page.locator('#peerFound')).toBeHidden();
});

test('a master types the slave address and makes it its slave', async ({ page }) => {
  await openCard(page);
  await page.locator('#btnPeerToggle').click();
  const field = page.locator('#peerHostInput');
  const makeSlave = page.locator('#btnPeerMakeSlave');
  await expect(page.locator('#peerAddressRow')).toBeVisible();
  await expect(page.locator('#peerAddressRow')).toContainText('Slave address');
  await expect(makeSlave).toHaveText('Make slave');
  await field.fill('192.168.1.50');
  await makeSlave.click();
  await field.fill(' 192.168.1.50:4444 ');
  await makeSlave.click();
  expect(await sentActions(page)).toEqual([
    'peer-claim:192.168.1.50',
    'peer-claim:192.168.1.50:4444',
  ]);
});

test('Make slave with an empty field focuses it and sends nothing', async ({ page }) => {
  await openCard(page);
  await page.locator('#btnPeerToggle').click();
  await page.locator('#peerHostInput').fill('   ');
  await page.locator('#btnPeerMakeSlave').click();
  expect(await sentActions(page)).toEqual([]);
  await expect(page.locator('#peerHostInput')).toBeFocused();
});

test('an address of Ready to pair fills the field that Make slave sends', async ({ page }) => {
  await openCard(page);
  await page.locator('#btnPeerToggle').click();
  await page.locator('#peerFoundList button', { hasText: 'Backline' }).click();
  await expect(page.locator('#peerHostInput')).toHaveValue('192.168.1.78');
  await expect(page.locator('#peerHostInput')).toBeFocused();
  await page.locator('#btnPeerMakeSlave').click();
  expect(await sentActions(page)).toEqual(['peer-claim:192.168.1.78']);
});

test('an address of Ready to pair on another port fills the port too', async ({ page }) => {
  const discovered = [{ host: '192.168.1.79', name: 'Booth', port: 4450 }];
  await openCard(page, { ...PEER, discovered });
  await page.locator('#btnPeerToggle').click();
  await page.locator('#peerFoundList button', { hasText: 'Booth' }).click();
  await expect(page.locator('#peerHostInput')).toHaveValue('192.168.1.79:4450');
  await page.locator('#btnPeerMakeSlave').click();
  expect(await sentActions(page)).toEqual(['peer-claim:192.168.1.79:4450']);
});

test('a computer in Slave mode has no address row, and nobody has a code', async ({ page }) => {
  await openCard(page, { ...PEER, ownRole: 'slave' });
  await page.locator('#btnPeerToggle').click();
  await expect(page.locator('#peerAddressRow')).toBeHidden();
  await expect(page.locator('#btnPeerMakeSlave')).toBeHidden();
  for (const gone of ['#btnPeerCode', '#peerCodeInput', '#btnPeerPair', '#peerActiveCode']) {
    await expect(page.locator(gone)).toHaveCount(0);
  }
  await expect(page.locator('#peerCodeHint')).toHaveCount(0);
});
