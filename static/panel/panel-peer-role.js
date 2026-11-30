/**
 * The role this computer chose in the card of the other computers, and the
 * computers that answered on the network.
 *
 * The operator chooses Master or Slave for this computer alone. A master
 * sees the computers that wait in Slave mode with a Make slave button: one
 * click pairs them, with no code. A slave never shows that button: it waits
 * to be paired, it does not pair.
 */
(function () {
  'use strict';

  const Panel = (window.RcPanel = window.RcPanel || {});
  const shell = Panel.shell;
  const el = shell.el;

  const OWN_ROLES = ['master', 'slave'];

  /**
   * Marks the role this computer chose and wires the two buttons once.
   */
  function syncOwnRole(peer) {
    const row = el('peerOwnRoleRow');
    if (!row) return;
    const active = OWN_ROLES.includes(peer.ownRole) ? peer.ownRole : 'master';
    for (const button of row.querySelectorAll('[data-own-role]')) {
      const role = button.dataset.ownRole;
      button.setAttribute('aria-pressed', role === active ? 'true' : 'false');
      if (button.dataset.boundOwnRole === '1') continue;
      button.dataset.boundOwnRole = '1';
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-pressed') === 'true') return;
        shell.sendAction(`peer-role:${role}`);
      });
    }
    // A slave that nobody paired yet says that it waits.
    const hint = el('peerOwnRoleHint');
    if (hint) hint.hidden = !(active === 'slave' && peer.role !== 'slave');
  }

  /** The port every RC Setlist serves on unless told otherwise. */
  const DEFAULT_PORT = 4444;

  /**
   * The address of one computer as the field takes it: the port only when it
   * is not the default one, which the extension adds by itself.
   */
  function fieldAddress(one) {
    const port = Number(one.port);
    return port && port !== DEFAULT_PORT ? `${one.host}:${port}` : one.host;
  }

  /** The button that fills the address of one computer into the address field. */
  function addressButton(one) {
    const button = document.createElement('button');
    button.className = 'btn small';
    button.type = 'button';
    button.textContent = `${one.name} \xB7 ${one.host}`;
    button.onclick = () => {
      const field = el('peerHostInput');
      if (!field) return;
      field.value = fieldAddress(one);
      field.focus();
    };
    return button;
  }

  /** The button that makes one waiting computer the slave of this one. */
  function claimButton(one) {
    const button = document.createElement('button');
    button.className = 'btn small peer-claim';
    button.type = 'button';
    button.textContent = shell.text('panel.peerMakeSlave');
    button.setAttribute('aria-label', `${shell.text('panel.peerMakeSlave')}: ${one.name}`);
    button.onclick = () => {
      shell.sendAction(`peer-claim:${one.host}:${one.port}`);
    };
    return button;
  }

  /** The computers that answered on the network, one button each. */
  function renderFound(peer) {
    const list = el('peerFoundList');
    const found = el('peerFound');
    if (!list || !found) return;
    const canClaim = peer.ownRole !== 'slave';
    // The list is painted again on every render, never added to.
    list.textContent = '';
    // A slave waits to be paired: the computers around it are of no use to it.
    if (!canClaim) {
      found.hidden = true;
      return;
    }
    for (const one of peer.discovered || []) {
      list.appendChild(addressButton(one));
      if (one.claimable === true && canClaim) list.appendChild(claimButton(one));
    }
    found.hidden = list.childElementCount === 0;
  }

  /**
   * The address row belongs to a master: a computer in Slave mode waits to
   * be paired, so it never offers an address of its own.
   */
  function syncAddressRow(peer) {
    const row = el('peerAddressRow');
    if (!row) return;
    row.hidden = peer.ownRole === 'slave';
  }

  /** Paints the role of this computer and the computers that answered. */
  function render(peer) {
    syncOwnRole(peer || {});
    syncAddressRow(peer || {});
    renderFound(peer || {});
  }

  Panel.peerRole = { render: render };
})();
