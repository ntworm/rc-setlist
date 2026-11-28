// Badge icons as inline currentColor SVG. The glyphs these replace (U+21BB,
// U+25A0, U+23ED, U+2669) fall outside the shipped Martian Mono subsets and
// would render from a fallback face at the wrong width.
const BADGE_ICON_ATTRS =
  'viewBox="0 0 24 24" aria-hidden="true" focusable="false" class="badge-icon"';
const ICON_LOOP = `<svg ${BADGE_ICON_ATTRS}><path d="M12 5V2L8 6l4 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7Z"/></svg>`;
const ICON_STOP = `<svg ${BADGE_ICON_ATTRS}><rect x="6" y="6" width="12" height="12"/></svg>`;
const ICON_NEXT = `<svg ${BADGE_ICON_ATTRS}><path d="M5 5v14l9-7-9-7Zm11 0h3v14h-3V5Z"/></svg>`;
const ICON_BEAT = `<svg ${BADGE_ICON_ATTRS}><path d="M14 3v10.6a3.4 3.4 0 1 0 2 3.1V7h3V3h-5Z"/></svg>`;
const ICON_SKIP = `<svg ${BADGE_ICON_ATTRS}><path d="M4 5v14l8-7-8-7Zm9 0v14l8-7-8-7Z"/></svg>`;
const ICON_CLICK = `<svg ${BADGE_ICON_ATTRS}><path d="M12 2 4 20h3l5-11 5 11h3L12 2Z"/></svg>`;

/**
 * `[skip]` and `[click]` change what happens on stage, and until now neither
 * left any mark on the card. Setting one and seeing nothing appear reads as a
 * save that silently failed — the tag was written to Live every time, it simply
 * had nowhere to show. Every tag the marker panel can write now has a badge.
 */
function markerBadges(target) {
  const parts = [];
  if (target.loopCount !== null && target.loopCount !== undefined) {
    parts.push(
      `<span class="loop-badge">${ICON_LOOP} ${target.loopCount === -1 ? 'LOOP' : `LOOP ${target.loopCount}x`}</span>`,
    );
  }
  if (target.autoStop) parts.push(`<span class="stop-badge">${ICON_STOP} STOP</span>`);
  if (target.autoNext) parts.push(`<span class="next-badge">${ICON_NEXT} NEXT</span>`);
  if (typeof target.bpm === 'number')
    parts.push(`<span class="bpm-badge">${ICON_BEAT} ${target.bpm} BPM</span>`);
  if (target.autoClick === true) parts.push(`<span class="click-badge">${ICON_CLICK} CLICK</span>`);
  else if (target.autoClick === false)
    parts.push(`<span class="click-badge is-off">${ICON_CLICK} CLICK OFF</span>`);
  if (target.skip) parts.push(`<span class="skip-badge">${ICON_SKIP} SKIP</span>`);
  if (target.jumpTarget)
    parts.push(
      `<span class="jump-badge">${ICON_NEXT} JUMP → ${escapeLyricsEditorText(target.jumpTarget)}</span>`,
    );
  return parts.join('');
}

const i18n = RcSetlistI18n;
const t = (key, params) => i18n.t(key, params);
const controllerRuntime = RcSetlistControllerRuntime;
const languageSelect = document.getElementById('languageSelect');
i18n.bindSelector(languageSelect);
const stageMode = globalThis.RcStageMode;
let currentStageMode = stageMode.readMode(localStorage);
stageMode.applyMode(document.body, currentStageMode);
globalThis.RcAppBarFit?.install(
  document.querySelector('header.app-bar'),
  document.getElementById('profileSelect'),
  i18n,
  window,
);
const peerHealthUi = window.RcPeerHealthUi?.createPeerHealthController({
  sendAcknowledge: (peerKey) => {
    if (ws && ws.readyState === 1 && isController) {
      ws.send(
        JSON.stringify(
          peerKey ? { type: 'peer_health_ack', peerKey } : { type: 'peer_health_ack' },
        ),
      );
    }
  },
  canSendAck: () => isController,
});

let ws;

// The second path: one socket straight to each paired slave. It stays open
// when the master drops, so Stop and Play still reach the slaves.
let directControllerEligible = false;
let stopHoldController = null;
const peerDirect = window.RcPeerDirect?.createPeerDirect({
  WebSocketImpl: window.WebSocket,
  protocol: window.location.protocol,
  onStatusChange: () => onDirectPathChange(),
  onCommandStatus: (payload) => notePeerCommandStatus(payload),
});

// Slaves that were told to stop and never confirmed. Their alarm must outlive
// the connection screen, so the operator still sees which one kept playing.
const unstoppedSlaves = new Map();
const STOP_CLEARING_TYPES = new Set(['stop', 'play', 'trigger_count_in']);

/** Hands a command status to the health bar and keeps track of open Stop alarms. */
function notePeerCommandStatus(payload) {
  peerHealthUi?.observePeerCommandStatus(payload);
  const key = payload?.peerKey;
  if (typeof key !== 'string') return;
  if (payload.status === 'stop_unacked') {
    unstoppedSlaves.set(key, payload);
    return;
  }
  if (unstoppedSlaves.has(key) && settlesStopAlarm(unstoppedSlaves.get(key), payload)) {
    unstoppedSlaves.delete(key);
  }
}

/** Whether a status ends the open Stop alarm of a slave, as the health bar decides it. */
function settlesStopAlarm(alarm, payload) {
  const alarmCommandId = alarm.commandId || '';
  if (payload.status !== 'confirmed' && payload.status !== 'superseded') return false;
  return alarmCommandId === payload.commandId || STOP_CLEARING_TYPES.has(payload.commandType);
}

/** The key of a computer the master lists, as the alarms are keyed. */
function listedPeerKey(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.key === 'string' && entry.key) return entry.key;
  if (typeof entry.host !== 'string' || !Number.isInteger(entry.port)) return null;
  return `${entry.host.toLowerCase()}:${entry.port}`;
}

/**
 * Forgets the open Stop alarms of slaves the master no longer lists, among
 * its paired computers or its direct targets. A slave that was unpaired
 * while it had not stopped must not hold the health bar for ever.
 */
function pruneUnstoppedSlaves(...lists) {
  const listed = new Set(
    lists.flatMap((list) => (Array.isArray(list) ? list.map(listedPeerKey) : [])),
  );
  for (const key of [...unstoppedSlaves.keys()]) {
    if (!listed.has(key)) unstoppedSlaves.delete(key);
  }
}

/** Clears the health bar, then shows again the slaves that still have not stopped. */
function resetPeerHealthKeepingStopAlarms() {
  peerHealthUi?.reset();
  for (const alarm of unstoppedSlaves.values()) peerHealthUi?.observePeerCommandStatus(alarm);
}

const port = window.location.port || '4444';
const statusDot = document.getElementById('statusDot');
const statusText = document.getElementById('statusText');
const songListDiv = document.getElementById('songList');
const activeClassController = controllerRuntime.createActiveClassController(songListDiv);
const profileSelect = document.getElementById('profileSelect');
const profileManageModal = document.getElementById('profileManageModal');
const profileCreateName = document.getElementById('profileCreateName');
const btnCreateProfile = document.getElementById('btnCreateProfile');
const profileList = document.getElementById('profileList');
const deletedProfileList = document.getElementById('deletedProfileList');
const deletedProfileSection = document.getElementById('deletedProfileSection');
const profileMutationNotice = document.getElementById('profileMutationNotice');
const totalSetlistDuration = document.getElementById('totalSetlistDuration');
const foldAllSongsButton = document.getElementById('btnFoldAllSongs');
const operationToast = document.getElementById('operationToast');
let operationToastTimer = null;

const hudSong = document.getElementById('hudSong');
const hudSection = document.getElementById('hudSection');
const hudBpm = document.getElementById('hudBpm');
const hudDrift = document.getElementById('hudDrift');
const hudTime = document.getElementById('hudTime');
const hudTimeBadge = document.getElementById('hudTimeBadge');
const hudBar = document.getElementById('hudBar');
const btnPreviousSong = document.getElementById('btnPreviousSong');
const btnPrevious = document.getElementById('btnPrevious');
const btnPlay = document.getElementById('btnPlay');
const btnStop = document.getElementById('btnStop');
const btnNext = document.getElementById('btnNext');
const btnNextSong = document.getElementById('btnNextSong');
const btnMetronome = document.getElementById('btnMetronome');
const btnPreRoll = document.getElementById('btnPreRoll');
const btnRefresh = document.getElementById('btnRefresh');
const quantizationSelect = document.getElementById('quantizationSelect');
const hudLoopIter = document.getElementById('hudLoopIter');
const hudNextSong = document.getElementById('hudNextSong');
const hudNextSection = document.getElementById('hudNextSection');
const hudSongTime = document.getElementById('hudSongTime');
const bpmCard = document.getElementById('bpmCard');

let lastState = null;
let lastReceivedTime = 0;
let lastRenderedSongsJson = '';
let lastRenderedSetlistVersion = null;
// Colours live outside the setlist structure, so setlistVersion does not move
// when one changes. Without this the list kept its old paint and a colour the
// user had just picked never appeared.
let lastRenderedColorSignature = '';
/*
 * The markup currently on screen.
 *
 * The version and colour checks above decide whether it is worth *building* the
 * list again. This decides whether it is worth *replacing* it, and the two are
 * not the same question: anything upstream that bumps the setlist version —
 * three sync sources at three different rates — used to throw the DOM away and
 * rebuild it even when every pixel came out identical, which on a two-second
 * poll reads as the page flickering. Rebuilding also drops the scroll position
 * and any focus inside the list.
 */
let lastRenderedHtml = '';
let lastJumpTime = 0;
let lastJumpTarget = { song: -1, section: -1 };
let draggedSongIdx = null;
let draggedDropSlot = null;
let directDragGrip = null;
let isLocked = localStorage.getItem('bridge_locked') === 'true';
let lastFlashBeat = -1;
let lastRenderedMetronome = null;
let lastRenderedPreRoll = null;
let lastRenderedPlaying = null;
let currentLyrics = { song: '', format: 'none', lines: [] };
let currentLyricsIdx = -1;
let isController = false;
let isSynchronized = false;
let transportHoldControllers = [];
let setlistTargetHoldController = null;
let profileState = {
  version: 2,
  activeProfileId: '',
  profiles: [],
  deletedProfiles: [],
  canMutate: false,
  projectName: '',
};
const pendingProfileCommands = new Map();
// The folding of the sections of every song, and the bar button that folds
// them all. The module keeps it per setlist and paints the cards; this file
// only says which song was folded and which setlist is on screen.
const songFold = window.RcSongFold.createFoldState({
  container: songListDiv,
  storage: localStorage,
  getProfileId: () => profileState.activeProfileId,
  getSongs: () => lastState?.songs || [],
  translate: (key) => t(key),
  onChange: () => updateFoldAllButton(),
});
let editModeScrollTop = 0;
const stageModeFollower = stageMode.createFollower({
  container: songListDiv,
  getMode: () => currentStageMode,
});
const markerEditTracker = new Map(); // commandId -> { songIndex, sectionIndex, originalName, time }
/**
 * Locator renames the client has sent and Live has not confirmed back yet, by
 * beat position.
 *
 * Reopening a marker inside this window populated the panel from the previous
 * name, and the next save wrote that stale name back — the earlier edit looked
 * like it had been silently dropped. Which of the two the user hit depended
 * only on how fast they were, which is why it read as random.
 */
const pendingLocatorEdits = new Map(); // time -> name awaiting confirmation

function showConnectionFailure() {
  const hasState = Boolean(lastState);
  const overlay = document.getElementById('networkErrorOverlay');
  document.body.classList.toggle('connection-stale', hasState);
  document.body.classList.toggle('connection-empty', !hasState);
  overlay.querySelector('h2').textContent = t(
    hasState ? 'status.reconnecting' : 'status.bridgeUnavailable',
  );
  overlay.querySelector('p').textContent = hasState ? t('status.panelLost') : t('status.noState');
  overlay.classList.add('visible');
}

/** The generic failure line, plus what the server actually said when it said anything. */
function failureText(key, payload) {
  const detail = payload && typeof payload.error === 'string' ? payload.error.trim() : '';
  return detail ? `${t(key)} — ${detail}` : t(key);
}

function showToast(message, level = 'info') {
  if (!operationToast) return;
  if (operationToastTimer) clearTimeout(operationToastTimer);
  operationToast.textContent = message;
  operationToast.dataset.level = level;
  operationToast.hidden = false;
  operationToastTimer = setTimeout(() => {
    operationToast.hidden = true;
    operationToastTimer = null;
  }, 5000);
}

// MIDI Mapping State
let midiAccess = null;
const midiMappingDefaults = {
  play: null,
  stop: null,
  next_song: null,
  prev_song: null,
  next_song_now: null,
  prev_song_now: null,
  next_section: null,
  prev_section: null,
  toggle_click: null,
  toggle_lock: null,
  toggle_count_in: null,
};
let midiMappings = controllerRuntime.readMidiMappings(
  localStorage,
  'bridge_midi_mappings',
  midiMappingDefaults,
);
let activeMidiMappingKey = null; // Key currently being mapped
let currentMidiInputId = localStorage.getItem('bridge_midi_input_id') || '';

// Keyboard Mapping State
const keyMappingDefaults = {
  play: null,
  stop: null,
  next_song: null,
  prev_song: null,
  next_song_now: null,
  prev_song_now: null,
  next_section: null,
  prev_section: null,
  toggle_click: null,
  toggle_lock: null,
  toggle_count_in: null,
};
let keyMappings = controllerRuntime.readKeyMappings(
  localStorage,
  'bridge_key_mappings',
  keyMappingDefaults,
);
let activeKeyMappingKey = null; // Action currently awaiting key press

function updateLockVisuals() {
  const btn = document.getElementById('btnLock');
  const icon = document.getElementById('lockIcon');
  const text = document.getElementById('lockText');

  if (isLocked) {
    btn.classList.add('btn-locked-active');
    icon.textContent = '🔒';
    text.textContent = t('setlist.locked');
  } else {
    btn.classList.remove('btn-locked-active');
    icon.textContent = '🔓';
    text.textContent = t('setlist.unlocked');
  }
  updateTransportAvailability();
}

function toggleLock() {
  isLocked = !isLocked;
  localStorage.setItem('bridge_locked', isLocked);
  updateLockVisuals();
  // With the master gone nothing else repaints Stop and Play after an unlock.
  if (!isMasterOpen()) updateTransportAvailability();
}

function showLockWarning() {
  let toast = document.getElementById('lockToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'lockToast';
    toast.style.position = 'fixed';
    toast.style.bottom = '2rem';
    toast.style.left = '50%';
    toast.style.transform = 'translateX(-50%)';
    toast.style.background = 'var(--danger)';
    toast.style.color = '#fff';
    toast.style.padding = '0.75rem 1.5rem';
    toast.style.borderRadius = '8px';
    toast.style.fontWeight = 'bold';
    toast.style.fontSize = '0.9rem';
    toast.style.boxShadow = '0 10px 25px rgba(239, 68, 68, 0.4)';
    toast.style.zIndex = '99999';
    toast.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
    toast.style.opacity = '0';
    document.body.appendChild(toast);
  }

  toast.textContent = t('setlist.lockWarning');
  toast.style.opacity = '1';
  toast.style.transform = 'translateX(-50%) translateY(-5px)';

  clearTimeout(toast.timeoutId);
  toast.timeoutId = setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(-50%)';
  }, 2000);
}

// Call updates on load
window.addEventListener('DOMContentLoaded', () => {
  updateLockVisuals();
  initMidi();
  initKeyboardMapping();
  document.querySelectorAll('.modal-overlay').forEach((modal) => {
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-hidden', 'true');
  });
  profileSelect.addEventListener('change', () => {
    if (!profileSelect.value || profileSelect.value === profileState.activeProfileId) return;
    sendProfileCommand('profile_select', { id: profileSelect.value });
  });
  profileCreateName.addEventListener('input', updateProfileMutationAvailability);
});

const modalOpeners = new WeakMap();

function closeManagedModal(modal) {
  if (!modal || !modal.classList.contains('open')) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  const opener = modalOpeners.get(modal);
  modalOpeners.delete(modal);
  opener?.focus?.({ preventScroll: true });
}

function toggleProfileManageModal() {
  toggleManagedModal(profileManageModal, renderProfileState);
}

function closeProfileManageModal(event) {
  if (event.target === profileManageModal) {
    closeManagedModal(profileManageModal);
  }
}

function profileCommandId(type) {
  return `${type.replaceAll('_', '-')}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function canMutateProfiles() {
  return profileBlockReason() === null;
}

/**
 * Why the setlists cannot change from this page, as the key of its text, or
 * null when they can. The reasons come in the order the operator can act on
 * them: a page that is not connected or not the controller cannot be fixed by
 * stopping Live.
 */
function profileBlockReason() {
  if (!ws || ws.readyState !== WebSocket.OPEN) return 'setlist.profilesDisconnected';
  if (!isController) return 'setlist.profilesReadOnly';
  if (profileState.canMutate) return null;
  return lastState && !lastState.isPlaying ? 'setlist.profilesSwitching' : 'setlist.stopLiveFirst';
}

function requestProfiles() {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'profiles_get' }));
  }
}

function sendProfileCommand(type, payload = {}) {
  const reason = profileBlockReason();
  if (reason) {
    showToast(t(reason), 'error');
    renderProfileState();
    return;
  }
  const commandId = profileCommandId(type);
  pendingProfileCommands.set(commandId, type);
  ws.send(JSON.stringify({ type, ...payload, commandId }));
}

function updateProfileMutationAvailability() {
  const reason = profileBlockReason();
  const mutable = reason === null;
  profileSelect.disabled = !mutable;
  profileCreateName.disabled = !mutable;
  btnCreateProfile.disabled = !mutable || !profileCreateName.value.normalize('NFKC').trim();
  profileMutationNotice.hidden = mutable;
  profileMutationNotice.textContent = mutable ? '' : t(reason);
  profileManageModal.querySelectorAll('.profile-mutation-control').forEach((control) => {
    if (!control.classList.contains('profile-delete-button')) {
      control.disabled = !mutable;
    }
  });
  profileManageModal.querySelectorAll('.profile-delete-group').forEach((group) => {
    const confirmation = group.querySelector('.profile-delete-confirmation');
    const deleteButton = group.querySelector('.profile-delete-button');
    deleteButton.disabled =
      !mutable || confirmation.value.normalize('NFKC').trim() !== confirmation.dataset.expectedName;
  });
}

function appendProfileName(container, profile, deleted = false) {
  const name = document.createElement('strong');
  name.className = 'profile-name';
  name.textContent = profile.name;
  container.appendChild(name);
  if (profile.id === profileState.activeProfileId) {
    const badge = document.createElement('span');
    badge.className = 'profile-active-badge';
    badge.textContent = t('setlist.active');
    container.appendChild(badge);
  } else if (deleted && profile.deletedAt) {
    const deletedAt = document.createElement('small');
    deletedAt.textContent = new Date(profile.deletedAt).toLocaleString(i18n.getLocale());
    container.appendChild(deletedAt);
  }
}

function profileRegistryFingerprint(state) {
  return JSON.stringify({
    activeProfileId: state.activeProfileId,
    deletedProfiles: (state.deletedProfiles || []).map(({ id, name, deletedAt }) => ({
      id,
      name,
      deletedAt,
    })),
    profiles: (state.profiles || []).map(({ id, name }) => ({ id, name })),
    projectName: state.projectName || '',
    version: state.version,
  });
}

function captureProfileFieldFocus() {
  const field = document.activeElement;
  if (!field?.matches?.('.profile-rename-input, .profile-delete-confirmation')) return null;
  const row = field.closest('.profile-row');
  if (!row) return null;
  return {
    className: field.classList.contains('profile-rename-input')
      ? 'profile-rename-input'
      : 'profile-delete-confirmation',
    deletedProfileId: row.dataset.deletedProfileId || '',
    profileId: row.dataset.profileId || '',
    selectionEnd: field.selectionEnd,
    selectionStart: field.selectionStart,
    value: field.value,
  };
}

function restoreProfileFieldFocus(snapshot) {
  if (!snapshot) return;
  const rows = Array.from(profileManageModal.querySelectorAll('.profile-row'));
  const row = rows.find(
    (candidate) =>
      (candidate.dataset.profileId || '') === snapshot.profileId &&
      (candidate.dataset.deletedProfileId || '') === snapshot.deletedProfileId,
  );
  const field = row?.querySelector(`.${snapshot.className}`);
  if (!field || field.disabled) return;
  field.value = snapshot.value;
  field.focus({ preventScroll: true });
  if (snapshot.selectionStart !== null && snapshot.selectionEnd !== null) {
    field.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
  }
}

function renderProfileState() {
  const focusedField = captureProfileFieldFocus();
  profileSelect.textContent = '';
  for (const profile of profileState.profiles) {
    const option = document.createElement('option');
    option.value = profile.id;
    option.textContent = profile.name;
    option.selected = profile.id === profileState.activeProfileId;
    profileSelect.appendChild(option);
  }

  profileList.textContent = '';
  for (const profile of profileState.profiles) {
    const row = document.createElement('article');
    row.className = 'profile-row';
    row.dataset.profileId = profile.id;

    const heading = document.createElement('div');
    heading.className = 'profile-row-heading';
    appendProfileName(heading, profile);
    row.appendChild(heading);

    const renameGroup = document.createElement('div');
    renameGroup.className = 'profile-action-group';
    const renameInput = document.createElement('input');
    renameInput.className = 'profile-rename-input profile-mutation-control';
    renameInput.type = 'text';
    renameInput.maxLength = 80;
    renameInput.value = profile.name;
    renameInput.setAttribute('aria-label', t('setlist.renameSetlist', { name: profile.name }));
    const renameButton = document.createElement('button');
    renameButton.className = 'btn profile-rename-button profile-mutation-control';
    renameButton.type = 'button';
    renameButton.textContent = t('setlist.rename');
    const submitRename = () => {
      const name = renameInput.value.normalize('NFKC').trim();
      if (name && name !== profile.name) {
        sendProfileCommand('profile_rename', { id: profile.id, name });
      }
    };
    renameButton.addEventListener('click', submitRename);
    renameInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      submitRename();
    });
    renameGroup.append(renameInput, renameButton);
    row.appendChild(renameGroup);

    if (profile.id !== profileState.activeProfileId) {
      const deleteGroup = document.createElement('div');
      deleteGroup.className = 'profile-action-group profile-delete-group';
      const confirmation = document.createElement('input');
      confirmation.className = 'profile-delete-confirmation profile-mutation-control';
      confirmation.type = 'text';
      confirmation.autocomplete = 'off';
      confirmation.dataset.expectedName = profile.name;
      confirmation.placeholder = t('setlist.confirmationName', { name: profile.name });
      confirmation.setAttribute(
        'aria-label',
        t('setlist.confirmationName', { name: profile.name }),
      );
      const deleteButton = document.createElement('button');
      deleteButton.className = 'btn btn-danger profile-delete-button profile-mutation-control';
      deleteButton.type = 'button';
      deleteButton.textContent = t('setlist.delete');
      const updateDeleteButton = () => {
        deleteButton.disabled =
          !canMutateProfiles() || confirmation.value.normalize('NFKC').trim() !== profile.name;
      };
      confirmation.addEventListener('input', updateDeleteButton);
      deleteButton.addEventListener('click', () => {
        sendProfileCommand('profile_delete', {
          id: profile.id,
          confirmationName: confirmation.value.normalize('NFKC').trim(),
        });
      });
      deleteGroup.append(confirmation, deleteButton);
      row.appendChild(deleteGroup);
      updateDeleteButton();
    }
    profileList.appendChild(row);
  }

  deletedProfileList.textContent = '';
  const deletedProfiles = Array.isArray(profileState.deletedProfiles)
    ? profileState.deletedProfiles
    : [];
  deletedProfileSection.hidden = deletedProfiles.length === 0;
  for (const profile of deletedProfiles) {
    const row = document.createElement('article');
    row.className = 'profile-row deleted-profile-row';
    row.dataset.deletedProfileId = profile.id;
    const heading = document.createElement('div');
    heading.className = 'profile-row-heading';
    appendProfileName(heading, profile, true);
    const restoreButton = document.createElement('button');
    restoreButton.className = 'btn profile-restore-button profile-mutation-control';
    restoreButton.type = 'button';
    restoreButton.textContent = t('setlist.restore');
    restoreButton.addEventListener('click', () => {
      sendProfileCommand('profile_restore', { id: profile.id });
    });
    row.append(heading, restoreButton);
    deletedProfileList.appendChild(row);
  }
  updateProfileMutationAvailability();
  restoreProfileFieldFocus(focusedField);
}

function createProfile() {
  const name = profileCreateName.value.normalize('NFKC').trim();
  if (!name) return;
  sendProfileCommand('profile_create', { name });
}

function toggleManagedModal(modal, onOpen) {
  if (modal.classList.contains('open')) {
    closeManagedModal(modal);
    return;
  }
  const opener = document.activeElement;
  if (opener && opener !== document.body) modalOpeners.set(modal, opener);
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
  onOpen?.();
  const focusTarget = modal.querySelector(
    'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
  );
  focusTarget?.focus?.({ preventScroll: true });
}

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  const openModal = document.querySelector('.modal-overlay.open');
  if (!openModal) return;
  event.preventDefault();
  closeManagedModal(openModal);
});

const midiInputSelect = document.getElementById('midiInputSelect');
const midiModal = document.getElementById('midiModal');

function toggleMidiModal() {
  toggleManagedModal(midiModal, () => {
    renderMidiMappings();
  });
}

function closeMidiModal(e) {
  if (e.target === midiModal) {
    closeManagedModal(midiModal);
  }
}

function initMidi() {
  if (!navigator.requestMIDIAccess) {
    midiInputSelect.innerHTML = `<option value="">${escapeLyricsEditorText(t('midi.unsupported'))}</option>`;
    return;
  }

  navigator
    .requestMIDIAccess()
    .then((access) => {
      midiAccess = access;
      updateMidiDevices();
      midiAccess.onstatechange = updateMidiDevices;
    })
    .catch((err) => {
      console.warn('[MIDI] MIDI access denied:', err);
      midiInputSelect.innerHTML = `<option value="">${escapeLyricsEditorText(t('midi.permissionDenied'))}</option>`;
    });
}

function updateMidiDevices() {
  if (!midiAccess) return;

  const inputs = Array.from(midiAccess.inputs.values());
  midiInputSelect.innerHTML = '';

  if (inputs.length === 0) {
    midiInputSelect.innerHTML = `<option value="">${escapeLyricsEditorText(t('midi.noDevices'))}</option>`;
    return;
  }

  inputs.forEach((input) => {
    const option = document.createElement('option');
    option.value = input.id;
    option.textContent = input.name;
    if (input.id === currentMidiInputId) {
      option.selected = true;
    }
    midiInputSelect.appendChild(option);
  });

  midiInputSelect.onchange = (e) => {
    currentMidiInputId = e.target.value;
    localStorage.setItem('bridge_midi_input_id', currentMidiInputId);
    bindMidiListeners();
  };

  bindMidiListeners();
}

function bindMidiListeners() {
  if (!midiAccess) return;

  // Unbind all inputs first
  midiAccess.inputs.forEach((input) => {
    input.onmidimessage = null;
  });

  const selectedInput =
    midiAccess.inputs.get(currentMidiInputId) || Array.from(midiAccess.inputs.values())[0];
  if (selectedInput) {
    currentMidiInputId = selectedInput.id;
    localStorage.setItem('bridge_midi_input_id', currentMidiInputId);
    selectedInput.onmidimessage = onMidiMessage;
  }
}

function onMidiMessage(event) {
  const data = event.data;
  if (!data || data.length < 2) return;

  const status = data[0];
  const type = status & 0xf0;
  const channel = (status & 0x0f) + 1;
  const number = data[1];
  const value = data.length > 2 ? data[2] : 0;

  // Detect Note On (with velocity > 0) or Control Change (with value > 0)
  const isNoteOn = type === 0x90 && value > 0;
  const isCC = type === 0xb0 && value > 0;

  if (!isNoteOn && !isCC) return;

  const midiType = isNoteOn ? 'note' : 'cc';

  if (activeMidiMappingKey) {
    // Map this message
    midiMappings[activeMidiMappingKey] = {
      type: midiType,
      channel: channel,
      number: number,
    };
    localStorage.setItem('bridge_midi_mappings', JSON.stringify(midiMappings));
    activeMidiMappingKey = null;
    renderMidiMappings();
    return;
  }

  // Check if matches any active mapping
  for (const [actionKey, mapping] of Object.entries(midiMappings)) {
    if (
      mapping &&
      mapping.type === midiType &&
      mapping.channel === channel &&
      mapping.number === number
    ) {
      executeMidiAction(actionKey);
      break;
    }
  }
}

const actionLabelKeys = {
  play: 'midi.play',
  stop: 'midi.stop',
  next_song: 'midi.nextSong',
  prev_song: 'midi.previousSong',
  next_song_now: 'midi.nextSongNow',
  prev_song_now: 'midi.previousSongNow',
  next_section: 'midi.nextSection',
  prev_section: 'midi.previousSection',
  toggle_click: 'midi.toggleClick',
  toggle_lock: 'midi.toggleLock',
  toggle_count_in: 'midi.toggleCountIn',
};

const keyActionLabelKeys = {
  play: 'keyboard.play',
  stop: 'keyboard.stop',
  next_song: 'keyboard.nextSong',
  prev_song: 'keyboard.previousSong',
  next_song_now: 'keyboard.nextSongNow',
  prev_song_now: 'keyboard.previousSongNow',
  next_section: 'keyboard.nextSection',
  prev_section: 'keyboard.previousSection',
  toggle_click: 'keyboard.toggleClick',
  toggle_lock: 'keyboard.toggleLock',
  toggle_count_in: 'keyboard.toggleCountIn',
};

function renderMidiMappings() {
  const tbody = document.getElementById('midiMappingTableBody');
  tbody.innerHTML = '';

  Object.entries(midiMappings).forEach(([key, mapping]) => {
    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px dashed rgba(255,255,255,0.05)';

    const tdAction = document.createElement('td');
    tdAction.style.padding = '0.5rem 0';
    tdAction.textContent = actionLabelKeys[key] ? t(actionLabelKeys[key]) : key;

    const tdMap = document.createElement('td');
    tdMap.style.padding = '0.5rem 0';
    if (activeMidiMappingKey === key) {
      tdMap.innerHTML = `<span style="color: var(--accent); font-weight: bold; animation: pulse 1s infinite;">${escapeLyricsEditorText(t('midi.waiting'))}</span>`;
    } else if (mapping) {
      const typeStr = mapping.type === 'cc' ? 'CC' : 'Nota';
      tdMap.textContent = `${typeStr} ${mapping.number} (Ch ${mapping.channel})`;
    } else {
      tdMap.textContent = t('midi.notMapped');
      tdMap.style.color = 'var(--text-muted)';
    }

    const tdCtrl = document.createElement('td');
    tdCtrl.style.padding = '0.5rem 0';
    tdCtrl.style.textAlign = 'right';

    const btnMap = document.createElement('button');
    btnMap.textContent = t(activeMidiMappingKey === key ? 'common.cancel' : 'common.map');
    btnMap.style.background = 'rgba(255,255,255,0.05)';
    btnMap.style.border = '1px solid var(--card-border)';
    btnMap.style.color = '#fff';
    btnMap.style.padding = '0.2rem 0.5rem';
    btnMap.style.borderRadius = '4px';
    btnMap.style.cursor = 'pointer';
    btnMap.onclick = () => {
      if (activeMidiMappingKey === key) {
        activeMidiMappingKey = null;
      } else {
        activeMidiMappingKey = key;
      }
      renderMidiMappings();
    };

    tdCtrl.appendChild(btnMap);

    if (mapping && activeMidiMappingKey !== key) {
      const btnClear = document.createElement('button');
      btnClear.textContent = t('common.clear');
      btnClear.style.background = 'rgba(239, 68, 68, 0.1)';
      btnClear.style.border = '1px solid rgba(239, 68, 68, 0.3)';
      btnClear.style.color = 'var(--danger)';
      btnClear.style.padding = '0.2rem 0.5rem';
      btnClear.style.borderRadius = '4px';
      btnClear.style.marginLeft = '0.5rem';
      btnClear.style.cursor = 'pointer';
      btnClear.onclick = () => {
        midiMappings[key] = null;
        localStorage.setItem('bridge_midi_mappings', JSON.stringify(midiMappings));
        renderMidiMappings();
      };
      tdCtrl.appendChild(btnClear);
    }

    tr.appendChild(tdAction);
    tr.appendChild(tdMap);
    tr.appendChild(tdCtrl);
    tbody.appendChild(tr);
  });
}

function executeSetlistAction(action) {
  if (isSlaveLockedState() && action !== 'stop' && action !== 'toggle_lock') return;
  if (action === 'play') {
    requestPlay();
  } else if (action === 'stop') {
    cancelCountIn();
    sendControl('stop');
  } else if (action === 'next_song') {
    const nextIdx = lastState ? lastState.activeSongIndex + 1 : -1;
    if (lastState && nextIdx >= 0 && nextIdx < lastState.songs.length) jumpTo(nextIdx, null);
  } else if (action === 'prev_song') {
    const prevIdx = lastState ? lastState.activeSongIndex - 1 : -1;
    if (prevIdx >= 0) jumpTo(prevIdx, null);
  } else if (action === 'next_song_now') {
    const nextIdx = lastState ? lastState.activeSongIndex + 1 : -1;
    if (lastState && nextIdx >= 0 && nextIdx < lastState.songs.length) {
      jumpTo(nextIdx, null, { immediate: true });
    }
  } else if (action === 'prev_song_now') {
    const prevIdx = lastState ? lastState.activeSongIndex - 1 : -1;
    if (prevIdx >= 0) jumpTo(prevIdx, null, { immediate: true });
  } else if (action === 'next_section') {
    navigateAdjacent('next');
  } else if (action === 'prev_section') {
    navigateAdjacent('previous');
  } else if (action === 'toggle_click') {
    toggleMetronome();
  } else if (action === 'toggle_lock') {
    toggleLock();
  } else if (action === 'toggle_count_in') {
    togglePreRoll();
  }
}

function executeMidiAction(action) {
  executeSetlistAction(action);
}

// ── Keyboard Mapping ─────────────────────────────────────────────────────────

const keyboardModal = document.getElementById('keyboardModal');

function toggleKeyboardModal() {
  toggleManagedModal(keyboardModal, () => {
    renderKeyMappings();
  });
}

function closeKeyboardModal(e) {
  if (e.target === keyboardModal) {
    closeManagedModal(keyboardModal);
  }
}

function initKeyboardMapping() {
  document.addEventListener('keydown', onGlobalKeyDown, true);
}

/**
 * Returns a human-readable label for a KeyboardEvent-like object.
 * Prefers the Numpad family (e.g. "Numpad 1") over generic labels.
 */
function keyDisplayLabel(mapping) {
  if (!mapping) return '';
  const code = mapping.code || '';
  if (code.startsWith('Numpad')) {
    const digit = code.replace('Numpad', '');
    return `Numpad ${digit}`;
  }
  return mapping.key || code;
}

function onGlobalKeyDown(event) {
  // Ignore keys while the user is typing in an input / textarea / select
  if (StageRuntime.isEditingTarget(event.target)) return;

  if (activeKeyMappingKey) {
    // Capture this keypress as a mapping — ignore pure modifier presses
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    keyMappings[activeKeyMappingKey] = {
      key: event.key,
      code: event.code,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      shiftKey: event.shiftKey,
    };
    localStorage.setItem('bridge_key_mappings', JSON.stringify(keyMappings));
    activeKeyMappingKey = null;
    renderKeyMappings();
    return;
  }

  // Check if this key matches any stored mapping
  for (const [actionKey, mapping] of Object.entries(keyMappings)) {
    if (
      mapping &&
      mapping.code === event.code &&
      Boolean(mapping.ctrlKey) === event.ctrlKey &&
      Boolean(mapping.altKey) === event.altKey &&
      Boolean(mapping.shiftKey) === event.shiftKey
    ) {
      event.preventDefault();
      executeSetlistAction(actionKey);
      break;
    }
  }
}

function renderKeyMappings() {
  const tbody = document.getElementById('keyMappingTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';

  Object.entries(keyMappings).forEach(([key, mapping]) => {
    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px dashed rgba(255,255,255,0.05)';

    const tdAction = document.createElement('td');
    tdAction.style.padding = '0.5rem 0';
    tdAction.textContent = keyActionLabelKeys[key] ? t(keyActionLabelKeys[key]) : key;

    const tdMap = document.createElement('td');
    tdMap.style.padding = '0.5rem 0';
    if (activeKeyMappingKey === key) {
      tdMap.innerHTML = `<span style="color: var(--accent); font-weight: bold; animation: pulse 1s infinite;">${escapeLyricsEditorText(t('keyboard.waiting'))}</span>`;
    } else if (mapping) {
      tdMap.textContent = keyDisplayLabel(mapping);
    } else {
      tdMap.textContent = t('keyboard.notMapped');
      tdMap.style.color = 'var(--text-muted)';
    }

    const tdCtrl = document.createElement('td');
    tdCtrl.style.padding = '0.5rem 0';
    tdCtrl.style.textAlign = 'right';

    const btnMap = document.createElement('button');
    btnMap.textContent = t(activeKeyMappingKey === key ? 'common.cancel' : 'common.map');
    btnMap.style.background = 'rgba(255,255,255,0.05)';
    btnMap.style.border = '1px solid var(--card-border)';
    btnMap.style.color = '#fff';
    btnMap.style.padding = '0.2rem 0.5rem';
    btnMap.style.borderRadius = '4px';
    btnMap.style.cursor = 'pointer';
    btnMap.onclick = () => {
      if (activeKeyMappingKey === key) {
        activeKeyMappingKey = null;
      } else {
        activeKeyMappingKey = key;
      }
      renderKeyMappings();
    };
    tdCtrl.appendChild(btnMap);

    if (mapping && activeKeyMappingKey !== key) {
      const btnClear = document.createElement('button');
      btnClear.textContent = t('common.clear');
      btnClear.style.background = 'rgba(239, 68, 68, 0.1)';
      btnClear.style.border = '1px solid rgba(239, 68, 68, 0.3)';
      btnClear.style.color = 'var(--danger)';
      btnClear.style.padding = '0.2rem 0.5rem';
      btnClear.style.borderRadius = '4px';
      btnClear.style.marginLeft = '0.5rem';
      btnClear.style.cursor = 'pointer';
      btnClear.onclick = () => {
        keyMappings[key] = null;
        localStorage.setItem('bridge_key_mappings', JSON.stringify(keyMappings));
        renderKeyMappings();
      };
      tdCtrl.appendChild(btnClear);
    }

    tr.appendChild(tdAction);
    tr.appendChild(tdMap);
    tr.appendChild(tdCtrl);
    tbody.appendChild(tr);
  });
}
// ─────────────────────────────────────────────────────────────────────────────

function canUseTransport() {
  return Boolean(isController && ws && ws.readyState === WebSocket.OPEN && lastState && !isLocked);
}

/**
 * Whether the server says this computer is a slave following the main
 * computer, so navigation and play stay with the main computer.
 */
function isSlaveLockedState() {
  return lastState?.slaveLock === true;
}

function isMasterOpen() {
  return Boolean(ws && ws.readyState === WebSocket.OPEN);
}

/** Whether a slave still answers straight while the master is gone. */
function hasDirectFallbackPath() {
  return Boolean(
    // The master counts only once it answers as a controller again.
    directControllerEligible &&
    !(isMasterOpen() && isController) &&
    lastState &&
    peerDirect?.hasOpenDirectSocket(),
  );
}

/** Whether Play and Stop can go straight to the slaves now: the path, and no Panel Lock. */
function canUseDirectFallback() {
  return hasDirectFallbackPath() && !isLocked;
}

/** Shows the master-lost line instead of the connection overlay. */
function showDirectFallback() {
  document.getElementById('networkErrorOverlay').classList.remove('visible');
  document.body.classList.remove('connection-stale', 'connection-empty');
  statusText.textContent = t('status.masterLostDirect');
}

function canUseStop() {
  return canUseTransport() || canUseDirectFallback();
}

/** Whether the master's own link to every following slave is up, as its state says. */
function masterLinksToSlavesUp() {
  const rows = Array.isArray(lastState?.peerStatuses) ? lastState.peerStatuses : [];
  return rows
    .filter((row) => row.role === 'outbound' && row.followMode !== 'independent')
    .every((row) => row.connected === true);
}

/** Paints the Dual path / Single path badge of a controller with paired slaves. */
function renderPathBadge() {
  const badge = document.getElementById('peerPathBadge');
  if (!badge) return;
  const summary =
    directControllerEligible && peerDirect
      ? peerDirect.pathSummary(isMasterOpen(), masterLinksToSlavesUp())
      : 'none';
  badge.hidden = summary === 'none';
  badge.classList.toggle('is-warning', summary === 'single');
  badge.textContent =
    summary === 'dual' ? t('peer.pathDual') : summary === 'single' ? t('peer.pathSingle') : '';
}

function onDirectPathChange() {
  renderPathBadge();
  if (isMasterOpen()) return;
  updateTransportAvailability();
  if (hasDirectFallbackPath()) {
    showDirectFallback();
  } else if (lastState) {
    resetPeerHealthKeepingStopAlarms();
    showConnectionFailure();
  }
}

/**
 * Without the main computer this page knows nothing about the second one,
 * unless a slave still answers straight.
 */
function resetPeerViewOnMasterLoss() {
  if (!directControllerEligible || !peerDirect?.hasOpenDirectSocket()) {
    resetPeerHealthKeepingStopAlarms();
  }
}

/** Tells the operator the master is gone, and whether Stop still reaches the slaves. */
function reportMasterLoss() {
  renderPathBadge();
  if (hasDirectFallbackPath()) showDirectFallback();
  else showConnectionFailure();
}

/** Hands the health bar a state whose alerts the direct path already settled. */
function observePeerState(state) {
  if (!peerHealthUi || !state) return;
  if (!peerDirect || !state.peerAlerts) {
    peerHealthUi.observeState(state);
    return;
  }
  peerHealthUi.observeState({
    ...state,
    peerAlerts: peerDirect.filterPeerAlerts(state.peerAlerts),
  });
}

/**
 * Whether Play, jumps, the count-in, the click, the pre-roll and the
 * quantization may be used here. Stop only needs `canUseTransport()`.
 */
function canNavigateOrPlay() {
  return canUseTransport() && !isSlaveLockedState();
}

/**
 * Shows the slave lock banner, translated, while the slave follows the main computer.
 */
function renderSlaveLockBanner() {
  const banner = document.getElementById('slaveLockBanner');
  if (!banner) return;
  banner.hidden = !isSlaveLockedState();
  banner.textContent = t('setlist.slaveLockBanner');
}

function navigateAdjacent(direction) {
  const target = SetlistTransportRuntime.resolveNavigationTarget(lastState, direction);
  if (target) jumpTo(target.songIndex, target.sectionIndex);
}

function renderPlayState(isPlaying) {
  // The glyph never changes. This button only ever calls requestPlay — it does
  // not pause, and Stop is a separate control. Showing a pause icon promised an
  // action the button does not perform. Playing state is carried by the block
  // inversion on .is-playing, which is a non-chromatic channel on its own:
  // filled versus not filled, readable under any stage light.
  btnPlay.classList.toggle('is-playing', isPlaying);
  btnPlay.removeAttribute('aria-pressed');
}

function updateTransportAvailability() {
  const available = canUseTransport();
  const navigable = canNavigateOrPlay();
  const isPlaying = Boolean(lastState?.isPlaying);
  languageSelect.disabled = isLocked || isPlaying;
  languageSelect.setAttribute('aria-disabled', String(languageSelect.disabled));
  btnPlay.disabled = !navigable && !canUseDirectFallback();
  renderPlayState(isPlaying);
  lastRenderedPlaying = isPlaying;
  btnStop.disabled = !available && !canUseDirectFallback();
  btnMetronome.disabled = !navigable;
  btnPreRoll.disabled = !navigable;
  btnRefresh.disabled = !available;
  quantizationSelect.disabled = !navigable;
  renderSlaveLockBanner();
  transportHoldControllers.forEach((controller) => controller.update());
  setlistTargetHoldController?.update();
}

/**
 * Flash the tempo card on the beat, without forcing the page to lay itself out.
 *
 * This used to restart a CSS animation by removing the class, reading
 * `offsetWidth` to force a synchronous reflow, and adding it back. That reflow
 * is of the whole document, twice a second at 120 BPM, and the setlist is a
 * large tree — twenty songs and a couple of hundred section chips. As the cards
 * grew badges, a colour band and a wash, the cost of that per-beat layout grew
 * with them until the page visibly stuttered.
 *
 * The Web Animations API restarts on its own and animates on the compositor, so
 * nothing is invalidated and no layout is flushed. `border-color` and
 * `background-color` are the same properties the keyframes used.
 */
let beatFlashAnimation = null;

function flashBeat(isDownbeat) {
  if (!bpmCard || typeof bpmCard.animate !== 'function') return;
  // One animation, recycled. A show is thousands of beats, and every call
  // otherwise leaves a finished Animation object behind on the element.
  if (beatFlashAnimation) beatFlashAnimation.cancel();
  const from = isDownbeat
    ? { borderColor: 'rgb(48, 209, 88)', backgroundColor: 'rgba(48, 209, 88, 0.16)' }
    : { borderColor: 'rgba(255, 255, 255, 0.72)', backgroundColor: 'rgba(255, 255, 255, 0.08)' };
  beatFlashAnimation = bpmCard.animate(
    [from, { borderColor: 'transparent', backgroundColor: 'transparent' }],
    { duration: 180, easing: 'ease-out' },
  );
}

function renderPreRoll() {
  const enabled = lastState?.preRollEnabled === true;
  if (enabled === lastRenderedPreRoll) return;
  lastRenderedPreRoll = enabled;
  btnPreRoll.classList.toggle('btn-preroll-active', enabled);
  btnPreRoll.setAttribute('aria-pressed', String(enabled));
}

/* ===== Count-in =====
   The bar is sounded here, in the browser, and Live is started where it already
   stands. It used to be done by rewinding Live's playhead one bar: that bar
   belonged to the previous song, so the count ran at that song's tempo and its
   audio played, and making the count audible meant switching Live's metronome
   on over a click the operator had turned off. None of that happens now. */

let countInAudio = null;
let countInTimer = null;
let countInBeatTimers = [];
// Every blip of the current count. They are scheduled ahead on the audio clock,
// so cancelling has to stop them: clearing the timers only stops the digits
// changing, and the bar would keep sounding underneath the playback that a
// second press had already started.
let countInVoices = [];

function countInContext() {
  if (countInAudio) return countInAudio;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  try {
    countInAudio = new Ctor();
  } catch {
    countInAudio = null;
  }
  return countInAudio;
}

function cancelCountIn() {
  if (countInTimer !== null) {
    clearTimeout(countInTimer);
    countInTimer = null;
  }
  countInBeatTimers.forEach((id) => clearTimeout(id));
  countInBeatTimers = [];
  countInVoices.forEach(({ oscillator, gain }) => {
    try {
      oscillator.stop();
    } catch {
      /* already finished */
    }
    try {
      oscillator.disconnect();
    } catch {
      /* already detached */
    }
    try {
      gain.disconnect();
    } catch {
      /* already detached */
    }
  });
  countInVoices = [];
  btnPlay.classList.remove('is-counting');
  btnPlay.removeAttribute('data-count');
}

function isCountingIn() {
  return countInTimer !== null;
}

/**
 * Schedule one blip on the audio clock rather than a timer, so the beats keep
 * their spacing even when the main thread is busy rendering the setlist.
 */
function scheduleCountInBlip(ctx, atSeconds, accent) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = accent ? 1000 : 800;
  // A short exponential decay, not a square edge: an abrupt gate clicks in a
  // way that is hard to tell apart from the count itself on a small speaker.
  gain.gain.setValueAtTime(0.0001, atSeconds);
  gain.gain.exponentialRampToValueAtTime(accent ? 0.5 : 0.32, atSeconds + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, atSeconds + 0.06);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(atSeconds);
  osc.stop(atSeconds + 0.08);
  countInVoices.push({ oscillator: osc, gain });
  osc.addEventListener('ended', () => {
    countInVoices = countInVoices.filter((voice) => voice.oscillator !== osc);
  });
}

function requestPlay() {
  if (isSlaveLockedState()) return;
  // A second press during the count means "go now", not "count again".
  if (isCountingIn()) {
    cancelCountIn();
    sendControl('play');
    return;
  }

  const wantsCountIn =
    canNavigateOrPlay() && lastState?.preRollEnabled === true && lastState.isPlaying === false;
  if (!wantsCountIn) {
    sendControl('play');
    return;
  }

  const plan = window.RcCountIn.planCountIn({
    bpm: window.RcCountIn.countInTempo(lastState),
    beatsPerBar: SetlistTransportRuntime.preRollBarBeats(
      lastState.signatureNumerator,
      lastState.signatureDenominator,
    ),
    latencyMs: latencyCompensationMs,
  });
  if (!plan) {
    // No usable tempo or signature: start rather than invent a count.
    sendControl('play');
    return;
  }

  // Delegate the orchestration to the server so all clients play the count-in audio
  ws.send(JSON.stringify({ type: 'trigger_count_in', sendPlayOffsetMs: plan.sendPlayOffsetMs }));
}

function playCountInStarted(sendPlayOffsetMs) {
  if (isCountingIn()) cancelCountIn();

  const plan = window.RcCountIn.planCountIn({
    bpm: window.RcCountIn.countInTempo(lastState),
    beatsPerBar: SetlistTransportRuntime.preRollBarBeats(
      lastState.signatureNumerator,
      lastState.signatureDenominator,
    ),
    latencyMs: latencyCompensationMs,
  });
  if (!plan) return;

  const audioOn = window.RcCountIn.browserCountInAudioEnabled(window.localStorage);
  const ctx = audioOn ? countInContext() : null;
  if (ctx && ctx.state === 'suspended') ctx.resume();

  const startedAt = ctx ? ctx.currentTime + 0.06 : 0; // a beat of headroom to schedule in
  plan.beats.forEach((beat) => {
    if (ctx) {
      scheduleCountInBlip(ctx, startedAt + beat.offsetMs / 1000, beat.accent);
    }
    countInBeatTimers.push(
      setTimeout(() => {
        btnPlay.dataset.count = String(beat.index + 1);
      }, beat.offsetMs),
    );
  });

  btnPlay.classList.add('is-counting');
  btnPlay.dataset.count = '1';
  // The server sends the play command, but the client must clean up its UI
  countInTimer = setTimeout(() => {
    countInTimer = null;
    cancelCountIn();
  }, sendPlayOffsetMs);
}

function mountTransportControls() {
  const shared = {
    getState: () => lastState,
    canNavigate: canNavigateOrPlay,
    onNavigate: (target) => jumpTo(target.songIndex, target.sectionIndex),
  };
  const controls = [
    { button: btnPreviousSong, direction: 'previous', level: 'song' },
    { button: btnPrevious, direction: 'previous', level: 'section' },
    { button: btnNext, direction: 'next', level: 'section' },
    { button: btnNextSong, direction: 'next', level: 'song' },
  ];
  transportHoldControllers = controls.map((control) =>
    SetlistTransportRuntime.mountHoldButton({
      ...shared,
      ...control,
    }),
  );
  // Stop is the most expensive mistake this interface allows: it halts the band
  // mid-song, and it sits a thumb's width from Play on a fixed bottom bar. It
  // gets the same 500 ms gate as its four neighbours.
  stopHoldController = SetlistTransportRuntime.mountHoldButton({
    ...shared,
    button: btnStop,
    canNavigate: canUseStop,
    resolveTarget: () => (canUseStop() ? { control: 'stop' } : null),
    onComplete: () => {
      cancelCountIn();
      sendControl('stop');
    },
  });
  transportHoldControllers.push(stopHoldController);
  btnPlay.addEventListener('click', requestPlay);
  updateTransportAvailability();
}

function connect() {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = controllerRuntime.consumeControllerToken({
    historyRef: window.history,
    locationRef: window.location,
    storageRef: localStorage,
  });
  const url = `${protocol}//${window.location.hostname}:${port}/ws?token=${encodeURIComponent(token)}`;
  const loggedUrl = url.replace(/token=[^&]+/g, 'token=***');
  console.log('[WS] connecting to', loggedUrl);
  ws = new WebSocket(url);

  ws.onopen = () => {
    console.log('[WS] connected');
    statusDot.className = 'status-dot connected';
    statusText.textContent = t('status.connected');
    document.body.classList.remove('connection-stale');
    document.body.classList.remove('connection-empty');
    document.getElementById('networkErrorOverlay').classList.remove('visible');
    renderPathBadge();

    // Send handshake
    ws.send(
      JSON.stringify({
        type: 'handshake',
        clientId: 'browser-setlist-' + Math.random().toString(36).substring(7),
      }),
    );
  };

  ws.onerror = (event) => {
    // WebSocket errors don't carry useful detail in most browsers, but the
    // event itself being fired tells us the handshake or transport failed.
    // Surface that in the status text + console so the user can diagnose
    // without opening DevTools.
    console.error('[WS] error:', event);
    statusDot.className = 'status-dot error';
    if (hasDirectFallbackPath()) return;
    statusText.textContent = t('status.wsError');
    appendLog(t('feedback.wsHandshake'), 'error');
  };

  ws.onclose = (event) => {
    console.log('[WS] closed:', event.code, event.reason || '(no reason)');
    barDisplayStabilizer.reset();
    statusDot.className = 'status-dot';
    statusText.textContent = t(lastState ? 'status.reconnecting' : 'status.disconnected');
    resetPeerViewOnMasterLoss();
    isController = false;
    isSynchronized = false;
    // A Stop held while the slaves still answer straight survives a failed reconnect.
    if (hasDirectFallbackPath()) {
      transportHoldControllers.forEach((c) => c !== stopHoldController && c.reset());
    } else {
      transportHoldControllers.forEach((controller) => controller.reset());
    }
    setlistTargetHoldController?.reset();
    jumpConfirmation.clear();
    quantizationConfirmation.reset();
    lyricsSaveTracker.failAll('disconnected');
    // A setlist command sent before the drop gets no answer from this socket.
    pendingProfileCommands.clear();
    updateTransportAvailability();
    renderProfileState();
    reportMasterLoss();
    if (event.code !== 1000 && event.code !== 1001) {
      appendLog(
        t('feedback.wsClosed', { code: event.code, reason: event.reason || '(none)' }),
        'warn',
      );
    }
    setTimeout(connect, 3000); // Reconnect
  };

  let lastActiveSongIdx = -2; // sentinel != any real index → forces fetch on first state
  let lyricsFetchInFlight = false;

  ws.onmessage = (e) => {
    try {
      const payload = JSON.parse(e.data);
      if (payload.type === 'handshake_ack') {
        // Send sync_confirm
        ws.send(JSON.stringify({ type: 'sync_confirm', stateVersion: payload.stateVersion }));
        isSynchronized = true;
        requestProfiles();
        if (payload.state) {
          barDisplayStabilizer.observeState(lastState, payload.state);
          lastState = payload.state;
          // The master that is back says which slaves it still has.
          pruneUnstoppedSlaves(lastState.peerStatuses);
          observePeerState(lastState);
          renderPreRoll();
          quantizationConfirmation.observe(lastState.clipTriggerQuantization);
          jumpConfirmation.observeState(lastState);
          renderSongList(lastState);
          renderJumpFeedback(jumpConfirmation.snapshot());
          updateTransportAvailability();
        }
        return;
      }
      if (payload.type === 'state') {
        const prevActiveIdx = lastState ? lastState.activeSongIndex : -1;
        barDisplayStabilizer.observeState(lastState, payload.state);
        lastState = payload.state;
        renderPathBadge();
        observePeerState(lastState);
        renderPreRoll();
        if (profileState.profiles.length > 0) {
          // The server's rule, read from the frame: Live stopped and the
          // setlists not being moved to another Live Set.
          profileState = {
            ...profileState,
            canMutate: !lastState.isPlaying && lastState.profileScopeSwitching !== true,
          };
          updateProfileMutationAvailability();
        }
        quantizationConfirmation.observe(lastState.clipTriggerQuantization);
        lastReceivedTime = performance.now();
        document.body.classList.remove('connection-stale');
        document.body.classList.remove('connection-empty');
        document.getElementById('networkErrorOverlay').classList.remove('visible');
        jumpConfirmation.observeState(lastState);
        renderSongList(lastState);
        renderJumpFeedback(jumpConfirmation.snapshot());
        updateTransportAvailability();
        // Ask backend for lyrics whenever the active song changes (or on
        // first state after connect). Backend saves .lrc to disk and
        // re-broadcasts when active changes; this guarantees the HUD gets
        // lyrics even if the user connects mid-set or after a reload.
        const newActiveIdx = lastState.activeSongIndex;
        if (newActiveIdx !== -1 && newActiveIdx !== lastActiveSongIdx && ws.readyState === 1) {
          lastActiveSongIdx = newActiveIdx;
          if (!lyricsFetchInFlight) {
            lyricsFetchInFlight = true;
            ws.send(JSON.stringify({ type: 'get_lyrics' }));
            setTimeout(() => {
              lyricsFetchInFlight = false;
            }, 250);
          }
        }
      } else if (payload.type === 'log') {
        appendLog(payload.message, payload.level, payload.timestamp);
      } else if (payload.type === 'lyrics') {
        // Backend broadcasts {type:'lyrics', song, format, lines} whenever
        // the active song changes or a modal editor requests another song.
        // Only the active song owns the HUD; editor-only replies must never
        // replace the synchronized lyrics being performed.
        if (payload.song === activeSongTitle()) {
          currentLyrics = {
            song: payload.song || '',
            format: payload.format || 'none',
            lines: Array.isArray(payload.lines) ? payload.lines : [],
          };
          currentLyricsIdx = -1; // force re-evaluation against the new lines
          renderActiveLyric();
        }
        // The modal separately accepts a reply matching its selected song.
        applyLyricsLoadToEditor(payload);
      } else if (payload.type === 'csv_ready') {
        handleCsvReady(payload.url, payload.count, payload.fileName);
      } else if (payload.type === 'jump_pending') {
        jumpConfirmation.pending(payload);
      } else if (payload.type === 'jump_cancelled') {
        // Stop disarmed a jump that had not reached its quantization boundary.
        jumpConfirmation.clear();
      } else if (payload.type === 'jump_executed') {
        jumpConfirmation.executed(payload);
      } else if (payload.type === 'auth_status') {
        isController = Boolean(payload.isController);
        if (!isController) lyricsSaveTracker.failAll('unauthorized');
        if (!payload.isController) {
          appendLog(t('feedback.readOnly'), 'warn');
          const statusTextEl = document.getElementById('statusText');
          if (statusTextEl) statusTextEl.textContent = t('status.readOnly');
        } else {
          appendLog(t('feedback.controller'), 'info');
        }
        updateTransportAvailability();
        if (lastState) observePeerState(lastState);
        directControllerEligible = isController;
        if (!isController) peerDirect?.clearTargets();
        renderPathBadge();
        if (isSynchronized) requestProfiles();
        renderProfileState();
      } else if (payload.type === 'profiles_state') {
        const nextProfileState = {
          version: payload.version,
          activeProfileId:
            typeof payload.activeProfileId === 'string' ? payload.activeProfileId : '',
          profiles: Array.isArray(payload.profiles) ? payload.profiles : [],
          deletedProfiles: Array.isArray(payload.deletedProfiles) ? payload.deletedProfiles : [],
          canMutate: Boolean(payload.canMutate),
          projectName: typeof payload.projectName === 'string' ? payload.projectName : '',
        };
        const registryChanged =
          profileRegistryFingerprint(nextProfileState) !== profileRegistryFingerprint(profileState);
        const previousProfileId = profileState.activeProfileId;
        profileState = nextProfileState;
        if (previousProfileId !== profileState.activeProfileId) {
          // Another setlist is on screen, and every setlist remembers which of
          // its songs are folded on its own.
          songFold.load();
        }
        if (registryChanged) renderProfileState();
        else updateProfileMutationAvailability();
      } else if (payload.type === 'command_status') {
        lyricsSaveTracker.settle(payload);
        quantizationConfirmation.settle(payload);
        const markerEdit = markerEditTracker.get(payload.commandId);
        if (
          markerEdit &&
          ['confirmed', 'failed', 'expired', 'cancelled'].includes(payload.status)
        ) {
          markerEditTracker.delete(payload.commandId);
          if (markerEdit.time !== undefined) pendingLocatorEdits.delete(markerEdit.time);
          if (payload.status === 'confirmed') {
            showToast(t('setlist.markerEditSaved'), 'info');
          } else {
            showToast(failureText('setlist.markerEditFailed', payload), 'error');
          }
        }
        const profileCommand = pendingProfileCommands.get(payload.commandId);
        if (
          profileCommand &&
          ['confirmed', 'failed', 'expired', 'cancelled'].includes(payload.status)
        ) {
          pendingProfileCommands.delete(payload.commandId);
          if (payload.status === 'failed') {
            showToast(failureText('setlist.operationFailed', payload), 'error');
          }
          requestProfiles();
        }
      } else if (payload.type === 'count_in_started') {
        playCountInStarted(payload.sendPlayOffsetMs);
      } else if (payload.type === 'peer_health') {
        peerHealthUi?.observePeerHealthEvent(payload);
      } else if (payload.type === 'peer_command_status') {
        if (!peerDirect?.isAlertCoveredByDirect(payload)) notePeerCommandStatus(payload);
      } else if (payload.type === 'direct_targets') {
        pruneUnstoppedSlaves(payload.targets, lastState?.peerStatuses);
        if (isController) peerDirect?.setTargets(payload.targets, payload.followingCount);
      } else if (payload.type === 'command_ack') {
        peerDirect?.forwardAck(payload);
      } else if (payload.type === 'error') {
        lyricsSaveTracker.failAll('server_error');
        // A refused setlist command never gets a status of its own: the list
        // is asked for again so the window shows what the server holds.
        if (pendingProfileCommands.size > 0) {
          pendingProfileCommands.clear();
          requestProfiles();
        }
        const message = t('feedback.serverError', { detail: payload.message });
        appendLog(`⚠ ${message}`, 'error');
        alert(message);
      }
    } catch (err) {
      console.error('Could not process server message:', err);
    }
  };
}

function formatBeatsAsTime(beats, bpmSource) {
  if (typeof beats !== 'number' || isNaN(beats)) return '0:00:00';
  let bpm = 120;
  if (typeof bpmSource === 'number') {
    bpm = bpmSource;
  } else if (bpmSource && typeof bpmSource.bpm === 'number') {
    bpm = bpmSource.bpm;
  } else if (lastState && lastState.tempo) {
    bpm = lastState.tempo;
  }
  const seconds = (beats * 60) / bpm;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 100);
  return `${m}:${s.toString().padStart(2, '0')}:${ms.toString().padStart(2, '0')}`;
}

function formatDuration(seconds, includeHours = false) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '—';
  const rounded = Math.round(seconds);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (includeHours || hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

function renderActiveLyric() {
  const el = document.getElementById('hudLyric');
  if (!el) return;
  if (!currentLyrics.lines || currentLyrics.lines.length === 0) {
    el.textContent = currentLyrics.song ? t('setlist.noSavedLyrics') : '—';
    return;
  }
  const idx = currentLyricsIdx;
  if (idx < 0 || idx >= currentLyrics.lines.length) {
    el.textContent = '—';
    return;
  }
  el.textContent = currentLyrics.lines[idx].text || '—';
}

/**
 * Drift badge — compares live tempo (state.tempo) with the BPM expected
 * by the active song (song.bpm). Shows a colored Δ badge when they don't
 * match: cyan for tiny deviation (informational), amber for noticeable,
 * red for severe. Hides when within rounding tolerance or no expectation
 * is defined (cue without an explicit [bpm X] tag).
 */
function updateDriftBadge(state, activeSong) {
  if (!hudDrift) return;
  const live = typeof state?.tempo === 'number' ? state.tempo : null;
  const expected = activeSong && typeof activeSong.bpm === 'number' ? activeSong.bpm : null;
  if (live == null || expected == null) {
    hudDrift.style.display = 'none';
    return;
  }
  const delta = live - expected;
  const abs = Math.abs(delta);
  // Within rounding tolerance — hide.
  if (abs < 0.05) {
    hudDrift.style.display = 'none';
    return;
  }
  const sign = delta > 0 ? '+' : '−';
  hudDrift.textContent = `⚠ Δ${sign}${Math.abs(delta).toFixed(1)}`;
  hudDrift.title = t('setlist.driftTitle', {
    expected: expected.toFixed(1),
    live: live.toFixed(1),
  });
  // Severity tiers:
  //   < 0.5: cyan (informational rounding)
  //   0.5 - 2.0: amber (noticeable, likely intentional)
  //   > 2.0: red (severe, click will go out of sync)
  let bg, fg, border;
  if (abs < 0.5) {
    bg = 'rgba(34, 211, 238, 0.15)';
    fg = '#67e8f9';
    border = 'rgba(34, 211, 238, 0.4)';
  } else if (abs < 2.0) {
    bg = 'rgba(251, 191, 36, 0.15)';
    fg = '#fbbf24';
    border = 'rgba(251, 191, 36, 0.4)';
  } else {
    bg = 'rgba(239, 68, 68, 0.2)';
    fg = '#fca5a5';
    border = 'rgba(239, 68, 68, 0.5)';
  }
  hudDrift.style.display = 'inline-block';
  hudDrift.style.background = bg;
  hudDrift.style.color = fg;
  hudDrift.style.border = `1px solid ${border}`;
}

const latencyCompensationMs = 90; // compensate for polling intervals + socket transit
const barDisplayStabilizer = SetlistTransportRuntime.createBarDisplayStabilizer();

function sectionDisplayName(section) {
  if (!section) return t('common.none');
  return section.automationOnly || !section.name ? t('setlist.automationMarker') : section.name;
}

function getEstimatedBeats() {
  if (!lastState) return 0;
  if (!lastState.isPlaying) return lastState.currentSongTime;
  const elapsedMs = performance.now() - lastReceivedTime + latencyCompensationMs;
  const elapsedBeats = (elapsedMs / 1000) * (lastState.tempo / 60);
  return lastState.currentSongTime + elapsedBeats;
}

function setTextIfChanged(element, value) {
  if (element && element.textContent !== value) element.textContent = value;
}

function setDisplayIfChanged(element, value) {
  if (element && element.style.display !== value) element.style.display = value;
}

function tick() {
  if (lastState) {
    // 1. Update HUD values
    const activeSong = lastState.songs[lastState.activeSongIndex];
    const activeSection = activeSong ? activeSong.sections[lastState.activeSectionIndex] : null;

    setTextIfChanged(hudSong, activeSong ? activeSong.title : t('common.none'));
    setTextIfChanged(hudSection, sectionDisplayName(activeSection));
    setTextIfChanged(hudBpm, lastState.tempo ? lastState.tempo.toFixed(1) : '120.0');

    // Drift: compare live tempo with the cue-derived BPM expectation.
    updateDriftBadge(lastState, activeSong);

    // Update Next Song / Section
    const nextSongObj = lastState.songs[lastState.activeSongIndex + 1];
    setTextIfChanged(
      hudNextSong,
      nextSongObj ? t('setlist.nextValue', { name: nextSongObj.title }) : t('setlist.nextEndSet'),
    );

    let nextSectionObj = null;
    let nextIsCurrent = false;

    if (activeSong) {
      if (lastState.loopActive) {
        if (lastState.loopCount === -1 || lastState.currentLoopIteration < lastState.loopCount) {
          nextIsCurrent = true;
        }
      }

      if (nextIsCurrent) {
        nextSectionObj = activeSection;
      } else {
        nextSectionObj = activeSong.sections[lastState.activeSectionIndex + 1];
        if (!nextSectionObj && nextSongObj) {
          nextSectionObj = nextSongObj.sections[0];
        }
      }
    }

    if (nextIsCurrent && nextSectionObj) {
      setTextIfChanged(
        hudNextSection,
        t('setlist.nextRepeat', { name: sectionDisplayName(nextSectionObj) }),
      );
    } else {
      setTextIfChanged(
        hudNextSection,
        nextSectionObj
          ? t('setlist.nextValue', { name: sectionDisplayName(nextSectionObj) })
          : t('setlist.nextEnd'),
      );
    }

    const estimatedBeats = getEstimatedBeats();
    const songElapsedBeats = calculateSongElapsedBeats(estimatedBeats, activeSong);
    const formattedInternalTime = formatBeatsAsTime(estimatedBeats, lastState.tempo);
    const songElapsedSeconds = activeSong
      ? SetlistTransportRuntime.songElapsedSecondsFromBeats(
          songElapsedBeats,
          activeSong,
          lastState.durationBpm ?? lastState.tempo,
        )
      : null;
    const setlistProgress = SetlistTransportRuntime.calculateSetlistProgress({
      songs: lastState.songs,
      activeSongIndex: lastState.activeSongIndex,
      totalDurationSeconds: lastState.totalDurationSeconds,
      songElapsedSeconds,
    });
    const showUsesHours =
      setlistProgress.showTotalSeconds !== null && setlistProgress.showTotalSeconds >= 3600;
    const songUsesHours =
      setlistProgress.songDurationSeconds !== null && setlistProgress.songDurationSeconds >= 3600;
    setTextIfChanged(
      hudTime,
      `${formatDuration(setlistProgress.showElapsedSeconds, showUsesHours)} / ${formatDuration(setlistProgress.showTotalSeconds, showUsesHours)}`,
    );
    const isEstimated = lastState.durationConfidence === 'estimated';
    setDisplayIfChanged(
      hudTimeBadge,
      isEstimated && setlistProgress.showTotalSeconds !== null ? 'inline-block' : 'none',
    );

    if (hudSongTime) {
      setTextIfChanged(
        hudSongTime,
        t('setlist.songTime', {
          elapsed: formatDuration(setlistProgress.songElapsedSeconds, songUsesHours),
          duration: formatDuration(setlistProgress.songDurationSeconds, songUsesHours),
        }),
      );
      setDisplayIfChanged(hudSongTime, 'inline-block');
    }

    // Lyrics: pick the active line for the current playback time and update
    // the HUD card. Only updates the DOM when the index actually changes, so
    // we're not reflowing on every rAF tick.
    {
      const bpm = lastState.tempo || 120;
      const currentSec = convertBeatsToSeconds(songElapsedBeats, bpm);
      const newIdx = findActiveLyricLine(currentLyrics, currentSec);
      if (newIdx !== currentLyricsIdx) {
        currentLyricsIdx = newIdx;
        renderActiveLyric();
      }
    }

    // Bar calculation (Bars.Beats.Sixteenths) on the bar grid the signature
    // timeline describes. Keep the last valid visual value while disconnected
    // instead of reseeding from stale extrapolation.
    if (isSynchronized) {
      const barDisplayBeats = barDisplayStabilizer.update(estimatedBeats, lastState.isPlaying);
      const barPosition = SetlistTransportRuntime.barPosition(
        barDisplayBeats,
        lastState.signatureTimeline,
        lastState.signatureNumerator,
        lastState.signatureDenominator,
      );
      setTextIfChanged(hudBar, `${barPosition.bar}.${barPosition.beat}.${barPosition.sixteenth}`);
    }

    // Update Lyrics Sync Timer display
    if (typeof isLyricsSyncing !== 'undefined' && isLyricsSyncing) {
      setTextIfChanged(lyricsSyncTimecode, formattedInternalTime);
    }

    // Metronome Visual Beat Flash — see flashBeat below
    const currentIntBeat = Math.floor(estimatedBeats);
    if (Math.abs(currentIntBeat - lastFlashBeat) > 4) {
      lastFlashBeat = currentIntBeat;
    } else if (currentIntBeat > lastFlashBeat && lastState.isPlaying) {
      lastFlashBeat = currentIntBeat;
      // The flash follows the transport, not the stabilized readout: the
      // downbeat is the first beat of the bar the position is in.
      const flashPosition = SetlistTransportRuntime.barPosition(
        estimatedBeats,
        lastState.signatureTimeline,
        lastState.signatureNumerator,
        lastState.signatureDenominator,
      );
      flashBeat(flashPosition.beat === 1);
    }

    // Update Metronome Button active state class
    if (lastState.metronome !== lastRenderedMetronome) {
      lastRenderedMetronome = lastState.metronome;
      btnMetronome.classList.toggle('btn-click-active', lastState.metronome);
    }

    // Update Play Button active state class and non-chromatic channel
    const isPlaying = Boolean(lastState.isPlaying);
    if (isPlaying !== lastRenderedPlaying) {
      lastRenderedPlaying = isPlaying;
      renderPlayState(isPlaying);
    }

    // Update Loop Iteration display
    if (lastState.loopIteration) {
      setTextIfChanged(
        hudLoopIter,
        `LOOP: ${lastState.loopIteration.current}/${lastState.loopIteration.total}`,
      );
      setDisplayIfChanged(hudLoopIter, 'inline-block');
    } else {
      setDisplayIfChanged(hudLoopIter, 'none');
    }
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

function clearReorderPreview() {
  songListDiv
    .querySelectorAll('.song-item.is-reordering, .song-item.drop-before, .song-item.drop-after')
    .forEach((element) => element.classList.remove('is-reordering', 'drop-before', 'drop-after'));
  draggedDropSlot = null;
}

function insertionSlotForClientY(clientY) {
  const items = [...songListDiv.children].filter((element) =>
    element.classList.contains('song-item'),
  );
  for (let index = 0; index < items.length; index += 1) {
    const rect = items[index].getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) return index;
  }
  return items.length;
}

function isNoopReorderSlot(sourceIndex, slot) {
  return slot === sourceIndex || slot === sourceIndex + 1;
}

function updateReorderPreview(clientY) {
  if (!Number.isInteger(draggedSongIdx)) return;
  clearReorderPreview();
  const items = [...songListDiv.children].filter((element) =>
    element.classList.contains('song-item'),
  );
  const source = items[draggedSongIdx];
  if (!source) return;
  source.classList.add('is-reordering');
  const slot = insertionSlotForClientY(clientY);
  draggedDropSlot = slot;
  if (isNoopReorderSlot(draggedSongIdx, slot)) return;
  if (slot === items.length) {
    items.at(-1)?.classList.add('drop-after');
  } else {
    items[slot]?.classList.add('drop-before');
  }
}

function completeReorder() {
  const sourceIndex = draggedSongIdx;
  const slot = draggedDropSlot;
  clearReorderPreview();
  draggedSongIdx = null;
  if (
    !canReorderSetlist() ||
    !Number.isInteger(sourceIndex) ||
    !Number.isInteger(slot) ||
    !lastState?.songs
  )
    return;
  if (isNoopReorderSlot(sourceIndex, slot)) return;
  const order = [...lastState.songs];
  const [moved] = order.splice(sourceIndex, 1);
  const insertionIndex = slot > sourceIndex ? slot - 1 : slot;
  order.splice(insertionIndex, 0, moved);
  sendReorder(order.map((song) => song.title));
}

function cancelReorder() {
  clearReorderPreview();
  draggedSongIdx = null;
}

/**
 * A finger on a card must never turn into a native drag of that card.
 *
 * Only the grip starts a drag now, so the grip is what has to be handed back:
 * the finger that is on the name would otherwise drag the grip of the same
 * card the moment the browser decides a touch is a drag.
 */
function suppressNativeDirectDrag(target) {
  const item = target?.element?.closest?.('.song-item');
  const grip = item?.querySelector?.('.song-drag-grip');
  if (!grip) return;
  directDragGrip = grip;
  directDragGrip.draggable = false;
}

function restoreNativeDirectDrag() {
  if (!directDragGrip) return;
  directDragGrip.draggable = true;
  directDragGrip = null;
}

function canReorderSetlist() {
  if (currentStageMode === 'show') return false;
  return canUseTransport() && !(lastState?.mode === 'show' && lastState.isPlaying);
}

function handleDragStart(e, idx) {
  if (!canReorderSetlist()) {
    e.preventDefault();
    if (isLocked) showLockWarning();
    return;
  }
  draggedSongIdx = idx;
  draggedDropSlot = null;
  e.dataTransfer.effectAllowed = 'move';
  e.currentTarget?.closest?.('.song-item')?.classList.add('is-reordering');
}

function handleDragEnd(e) {
  cancelReorder();
}

function handleDragOver(e) {
  if (!canReorderSetlist() || draggedSongIdx === null) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  updateReorderPreview(e.clientY);
}

function handleDrop(e) {
  e.preventDefault();
  if (!canReorderSetlist()) {
    if (isLocked) showLockWarning();
    cancelReorder();
    return;
  }
  updateReorderPreview(e.clientY);
  completeReorder();
}

function sendReorder(songTitles) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        type: 'reorder',
        songTitles,
      }),
    );
  }
}

/**
 * The jump target under a pointer, if there is one.
 *
 * The number of a song and its whole name jump to that song. The badges,
 * the notes, the time, the dots and the grip do not: they are read, not
 * pressed. A section chip still jumps to its own section.
 */
function resolveSetlistJumpTarget(node) {
  const title = node?.closest?.('.song-title, .song-index');
  if (title) return resolveSongJumpTarget(title);
  const section = node?.closest?.('.section-btn');
  if (!section || !songListDiv.contains(section)) return null;
  const songIndex = Number(section.dataset.song);
  if (!Number.isInteger(songIndex)) return null;
  const sectionIndex = Number(section.dataset.section);
  if (!Number.isInteger(sectionIndex)) return null;
  return { element: section, songIndex, sectionIndex };
}

/**
 * The song a name belongs to.
 *
 * The name is the target, but the header is what carries the song it belongs
 * to, and what the panel paints while the jump is on its way.
 */
function resolveSongJumpTarget(title) {
  const header = title.closest('.song-header');
  if (!header || !songListDiv.contains(header)) return null;
  const songIndex = Number(header.dataset.song);
  if (!Number.isInteger(songIndex)) return null;
  return { element: header, songIndex, sectionIndex: null };
}

/**
 * The reorder target under a pointer, if there is one.
 *
 * The grip on the right edge of a card is the only thing that drags a song.
 * It never jumps anywhere, so the target it resolves carries no section.
 */
function resolveSetlistReorderTarget(node) {
  const grip = node?.closest?.('.song-drag-grip');
  if (!grip || !songListDiv.contains(grip)) return null;
  const item = grip.closest('.song-item');
  const songIndex = Number(item?.dataset.song);
  if (!Number.isInteger(songIndex)) return null;
  return { element: grip, songIndex, sectionIndex: null, reorderOnly: true };
}

function setlistTargetKey(target) {
  if (!target || !Number.isInteger(target.songIndex)) return null;
  if (target.reorderOnly) return `grip:${target.songIndex}`;
  return `${target.songIndex}:${target.sectionIndex === null ? 'song' : target.sectionIndex}`;
}

/**
 * Whether a held target is still worth jumping to.
 *
 * The name of the song that is playing is the way back to the top of that
 * song: the playhead is somewhere inside it, so the jump is a real move. A
 * stopped transport already sits at the song it is on, and stays quiet.
 */
function canHoldSetlistTarget(target) {
  if (!target?.element?.isConnected || !canNavigateOrPlay() || !lastState) return false;
  if (target.sectionIndex === null) {
    return Boolean(lastState.isPlaying) || lastState.activeSongIndex !== target.songIndex;
  }
  return (
    lastState.activeSongIndex !== target.songIndex ||
    lastState.activeSectionIndex !== target.sectionIndex
  );
}

function mountSetlistTargetControls() {
  setlistTargetHoldController = SetlistTransportRuntime.mountDirectTargetHold({
    container: songListDiv,
    resolveTarget: resolveSetlistJumpTarget,
    resolveReorderTarget: resolveSetlistReorderTarget,
    canActivate: (target) => !target?.reorderOnly && canHoldSetlistTarget(target),
    targetKey: setlistTargetKey,
    onActivate: (target) => jumpTo(target.songIndex, target.sectionIndex),
    canReorder: (target) => target?.reorderOnly === true && canReorderSetlist(),
    onReorderStart: (target) => {
      draggedSongIdx = target.songIndex;
      draggedDropSlot = null;
      songListDiv
        .querySelector(`.song-item[data-song="${target.songIndex}"]`)
        ?.classList.add('is-reordering');
    },
    onReorderMove: (_target, event) => updateReorderPreview(event.clientY),
    onReorderCommit: () => completeReorder(),
    onReorderCancel: () => cancelReorder(),
    onDirectGestureStart: suppressNativeDirectDrag,
    onDirectGestureEnd: restoreNativeDirectDrag,
  });
}

/**
 * The double click on a song header opens the marker editor.
 *
 * The dots live inside the header and have a job of their own, so a double
 * click that lands on them folds the sections of that song instead.
 */
function handleSongHeaderDblClick(event, songIndex) {
  if (event?.target?.closest?.('.song-reorder-handle')) return;
  openMarkerEditor('song', songIndex, null, event);
}

/**
 * The label of the bar button: it says what the next click will do.
 */
function updateFoldAllButton() {
  if (!foldAllSongsButton) return;
  foldAllSongsButton.textContent = songFold.label();
}

/**
 * The dots of every song card, and the button that folds them all.
 *
 * The dots are a span with a button role, so the keyboard has to be told what
 * Enter and Space mean on them.
 */
function mountSongFoldControls() {
  const songIndexOf = (element) => Number(element.closest('.song-item')?.dataset.song);
  const dotsOf = (event) => {
    if (currentStageMode === 'show') return null;
    const dots = event.target?.closest?.('.song-reorder-handle');
    return dots && songListDiv.contains(dots) ? dots : null;
  };

  songListDiv.addEventListener('click', (event) => {
    const dots = dotsOf(event);
    if (!dots) return;
    songFold.toggleSong(songIndexOf(dots));
  });

  songListDiv.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const dots = dotsOf(event);
    if (!dots) return;
    event.preventDefault();
    songFold.toggleSong(songIndexOf(dots));
  });

  foldAllSongsButton?.addEventListener('click', () => songFold.toggleAll());
}

/**
 * Wires the Edit and Show mode switch buttons in the top bar.
 */
function mountStageModeControls() {
  document.querySelectorAll('[data-stage-mode]').forEach((button) => {
    button.addEventListener('click', () => {
      const nextMode = stageMode.parseMode(button.dataset.stageMode);
      if (nextMode === currentStageMode) return;
      // Show mode folds the list, so the place in Edit mode is kept apart and
      // given back when the panel returns to Edit.
      if (nextMode === 'show') editModeScrollTop = songListDiv.scrollTop;
      currentStageMode = nextMode;
      stageMode.writeMode(localStorage, currentStageMode);
      stageMode.applyMode(document.body, currentStageMode);
      requestAnimationFrame(() => {
        if (currentStageMode === 'edit') songListDiv.scrollTop = editModeScrollTop;
        stageModeFollower.follow(lastState?.activeSongIndex ?? -1, true);
      });
    });
  });
  // A new window size moves the songs: pin the active one again.
  window.addEventListener('resize', () => {
    stageModeFollower.follow(lastState?.activeSongIndex ?? -1, true);
  });
}

function renderSongList(state) {
  totalSetlistDuration.textContent = formatDuration(state.totalDurationSeconds);
  totalSetlistDuration.title =
    typeof state.totalDurationSeconds === 'number'
      ? t('setlist.totalDuration')
      : t('setlist.unknownDuration');
  const isEstimated = state.durationConfidence === 'estimated';
  const totalEstBadge = document.getElementById('totalDurationBadge');
  if (totalEstBadge) {
    totalEstBadge.style.display =
      isEstimated && typeof state.totalDurationSeconds === 'number' ? 'inline-block' : 'none';
  }
  if (!state.songs || state.songs.length === 0) {
    setlistTargetHoldController?.cancelForRender();
    songListDiv.innerHTML = `<div style="text-align: center; color: var(--text-muted); padding: 2rem;">${escapeLyricsEditorText(t('setlist.noSongs'))}</div>`;
    lastRenderedSongsJson = '';
    lastRenderedSetlistVersion = null;
    lastRenderedColorSignature = '';
    lastRenderedHtml = '';
    activeClassController.reset();
    updateFoldAllButton();
    return;
  }

  const hasSetlistVersion = Number.isInteger(state.setlistVersion);
  const currentJson = hasSetlistVersion
    ? ''
    : JSON.stringify({ songs: state.songs, hidden: state.hidden });
  const colorSignature = JSON.stringify([state.songColors || {}, state.songNotes || {}]);
  const structureUnchanged =
    (hasSetlistVersion
      ? state.setlistVersion === lastRenderedSetlistVersion
      : currentJson === lastRenderedSongsJson) && colorSignature === lastRenderedColorSignature;

  if (structureUnchanged) {
    updateActiveClasses(state.activeSongIndex, state.activeSectionIndex);
    stageModeFollower.follow(state.activeSongIndex, false);
    return;
  }

  lastRenderedSongsJson = currentJson;
  lastRenderedSetlistVersion = hasSetlistVersion ? state.setlistVersion : null;
  lastRenderedColorSignature = colorSignature;

  let html = '';
  const sectionsToggleLabel = t('setlist.sectionsToggle');
  const dragToReorderLabel = t('setlist.dragToReorder');
  state.songs.forEach((song, songIdx) => {
    const isActiveSong = songIdx === state.activeSongIndex;
    html += `
      <div class="song-item ${isActiveSong ? 'active' : ''}"${songColorAttr(song)} data-song="${songIdx}" ondragover="handleDragOver(event)" ondrop="handleDrop(event)" ondragend="handleDragEnd(event)">
        <div class="song-header" data-song="${songIdx}" ondblclick="handleSongHeaderDblClick(event, ${songIdx})">
          <div class="song-info">
            <span class="song-index">${songIdx + 1}</span>
            <span class="song-title">${escapeLyricsEditorText(song.title)}</span>
            ${markerBadges(song)}
            ${songNotes(song) ? `<span class="song-notes">${escapeLyricsEditorText(songNotes(song))}</span>` : ''}
          </div>
          <span class="song-reorder-handle" role="button" tabindex="0" aria-expanded="true" aria-label="${sectionsToggleLabel}" title="${sectionsToggleLabel}">&#8942;</span>
          <span class="song-time">${formatDuration(song.durationSeconds)}</span>
        </div>

        ${
          song.sections && song.sections.length > 0
            ? `
          <div class="song-sections">
            ${song.sections
              .map((sec, secIdx) => {
                const isActiveSection = isActiveSong && secIdx === state.activeSectionIndex;
                return `
                <button class="section-btn ${isActiveSection ? 'active' : ''}" data-song="${songIdx}" data-section="${secIdx}" ondblclick="openMarkerEditor('section', ${songIdx}, ${secIdx}, event)">
                  <span class="section-name">${escapeLyricsEditorText(sectionDisplayName(sec))}</span>
                  ${markerBadges(sec)}
                </button>
              `;
              })
              .join('')}
          </div>
        `
            : ''
        }
        <span class="song-drag-grip" draggable="true" role="img" aria-label="${dragToReorderLabel}" title="${dragToReorderLabel}" ondragstart="handleDragStart(event, ${songIdx})">&#10303;</span>
      </div>
    `;
  });
  if (html === lastRenderedHtml) {
    // Something upstream changed its mind about the version, but nothing the
    // user can see changed. Leave the DOM alone.
    updateActiveClasses(state.activeSongIndex, state.activeSectionIndex);
    stageModeFollower.follow(state.activeSongIndex, false);
    return;
  }

  lastRenderedHtml = html;
  const previousScrollTop = songListDiv.scrollTop;
  setlistTargetHoldController?.cancelForRender();
  songListDiv.innerHTML = html;
  songListDiv.scrollTop = previousScrollTop;
  songFold.apply();
  updateFoldAllButton();
  activeClassController.reset();
  activeClassController.update(state.activeSongIndex, state.activeSectionIndex);
  stageModeFollower.follow(state.activeSongIndex, true);
}

function updateActiveClasses(activeSongIdx, activeSectionIdx) {
  activeClassController.update(activeSongIdx, activeSectionIdx);
}

function jumpTargetElement(target) {
  if (!target) return null;
  if (target.sectionIndex === null) {
    return document.querySelector(`.song-header[data-song="${target.songIndex}"]`);
  }
  return document.querySelector(
    `.section-btn[data-song="${target.songIndex}"][data-section="${target.sectionIndex}"]`,
  );
}

function renderJumpFeedback(snapshot) {
  document.querySelectorAll('.jumping, .jump-confirming').forEach((element) => {
    element.classList.remove('jumping', 'jump-confirming');
  });
  const target = jumpTargetElement(snapshot.target);
  if (!target) return;
  target.classList.add(snapshot.phase === 'confirming' ? 'jump-confirming' : 'jumping');
}

const jumpConfirmation = SetlistTransportRuntime.createJumpConfirmation({
  onChange: renderJumpFeedback,
  onTimeout: () => appendLog(t('feedback.jumpTimeout'), 'warn'),
});

function renderQuantization(snapshot) {
  if (snapshot.displayValue !== null) {
    quantizationSelect.value = String(snapshot.displayValue);
  }
  const busy = Boolean(snapshot.pending);
  quantizationSelect.classList.toggle('is-pending', busy);
  quantizationSelect.setAttribute('aria-busy', String(busy));
}

const quantizationConfirmation = SetlistTransportRuntime.createQuantizationConfirmation({
  onChange: renderQuantization,
  onFailure: () => appendLog(t('feedback.quantizationFailed'), 'warn'),
});

function jumpTo(songIndex, sectionIndex, options) {
  if (isLocked) {
    showLockWarning();
    return;
  }
  if (!canNavigateOrPlay()) return;

  const now = Date.now();
  if (
    now - lastJumpTime < 300 &&
    lastJumpTarget.song === songIndex &&
    lastJumpTarget.section === sectionIndex
  ) {
    console.log('[Jump] Throttled rapid duplicate click');
    return;
  }
  lastJumpTime = now;
  lastJumpTarget = { song: songIndex, section: sectionIndex };

  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        type: 'jump',
        songIndex,
        sectionIndex,
        ...(options?.immediate ? { immediate: true } : {}),
        ...trackedCommandId('jump'),
      }),
    );
  }
}

function sendControl(controlType) {
  if (isLocked) {
    showLockWarning();
    return;
  }
  if (!canUseTransport()) {
    if (canUseDirectFallback()) peerDirect.sendFallback(controlType);
    return;
  }
  ws.send(JSON.stringify({ type: controlType, ...trackedCommandId(controlType) }));
}

const DIRECT_PATH_CONTROLS = new Set(['play', 'stop', 'jump']);

/**
 * A command id for the commands the phone may repeat straight to the slaves.
 * Without a direct slave the frame stays as it always was.
 */
function trackedCommandId(type) {
  if (!peerDirect || peerDirect.targetCount() === 0 || !DIRECT_PATH_CONTROLS.has(type)) return {};
  const commandId = peerDirect.newCommandId();
  peerDirect.noteSent(commandId);
  return { commandId };
}

function exportCsv() {
  if (isLocked) {
    showLockWarning();
    return;
  }
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showToast(t('lyrics.notConnected'), 'error');
    return;
  }
  const btn = document.getElementById('btnExportCsv');
  if (btn) {
    btn.disabled = true;
    btn.style.opacity = '0.5';
  }
  ws.send(JSON.stringify({ type: 'export_csv' }));
}

// One-shot listener for csv_ready: opens the export URL (Content-Disposition
// header on the server side triggers a browser download).
function handleCsvReady(url, count, fileName) {
  if (!url) return;
  fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.blob();
    })
    .then((blob) => {
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = fileName || 'tracklist.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
      showToast(t('feedback.csv', { count, fileName }), 'success');
    })
    .catch(() => {
      window.location.href = url;
    })
    .finally(() => {
      const btn = document.getElementById('btnExportCsv');
      if (btn) {
        btn.disabled = false;
        btn.style.opacity = '1';
      }
    });
}

function toggleMetronome() {
  if (isLocked) {
    showLockWarning();
    return;
  }
  if (!canNavigateOrPlay()) return;
  ws.send(
    JSON.stringify({
      type: 'metronome',
      value: !lastState.metronome,
    }),
  );
}

function togglePreRoll() {
  if (isLocked) {
    showLockWarning();
    return;
  }
  if (!canNavigateOrPlay()) return;
  ws.send(
    JSON.stringify({
      type: 'set_pre_roll',
      value: lastState.preRollEnabled !== true,
    }),
  );
}

const logPanel = document.getElementById('logPanel');

function changeQuantization(val) {
  if (isLocked || !canNavigateOrPlay()) {
    if (isLocked) showLockWarning();
    renderQuantization(quantizationConfirmation.snapshot());
    return;
  }
  const value = Number.parseInt(val, 10);
  const commandId = `quantization-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  if (!quantizationConfirmation.begin({ value, commandId })) return;
  ws.send(
    JSON.stringify({
      type: 'set_quantization',
      value,
      commandId,
    }),
  );
}
function appendLog(message, level = 'info', timestamp = Date.now()) {
  const timeStr = new Date(timestamp).toLocaleTimeString(i18n.getLocale(), { hour12: false });
  const line = document.createElement('div');
  line.className = 'log-line';

  const timeSpan = document.createElement('span');
  timeSpan.className = 'log-time';
  timeSpan.textContent = `[${timeStr}]`;

  const msgSpan = document.createElement('span');
  msgSpan.className = `log-msg-${level}`;
  msgSpan.textContent = message;

  line.appendChild(timeSpan);
  line.appendChild(msgSpan);

  logPanel.appendChild(line);
  logPanel.scrollTop = logPanel.scrollHeight;

  // Limit to last 50 lines
  while (logPanel.childNodes.length > 50) {
    logPanel.removeChild(logPanel.firstChild);
  }
}

function toggleHelp() {
  const modal = document.getElementById('helpModal');
  toggleManagedModal(modal);
}
function closeHelp(e) {
  const modal = document.getElementById('helpModal');
  if (e.target === modal) {
    closeManagedModal(modal);
  }
}

// Lyrics Sync Workflow State
const lyricsModal = document.getElementById('lyricsModal');
const lyricsSongSelect = document.getElementById('lyricsSongSelect');
const lyricsRawText = document.getElementById('lyricsRawText');
const lyricsStepInput = document.getElementById('lyricsStepInput');
const lyricsStepSync = document.getElementById('lyricsStepSync');
const lyricsStepEdit = document.getElementById('lyricsStepEdit');

const lyricsSyncSongTitle = document.getElementById('lyricsSyncSongTitle');
const lyricsSyncTimecode = document.getElementById('lyricsSyncTimecode');
const lyricsSyncActiveLine = document.getElementById('lyricsSyncActiveLine');
const lyricsSyncUpcomingLines = document.getElementById('lyricsSyncUpcomingLines');
const btnSaveSyncLyrics = document.getElementById('btnSaveSyncLyrics');
const btnLyricsTap = document.getElementById('btnLyricsTap');

const lyricsEditSongTitle = document.getElementById('lyricsEditSongTitle');
const lyricsEditList = document.getElementById('lyricsEditList');
const lyricsEditEmpty = document.getElementById('lyricsEditEmpty');
const btnSaveEditedLyrics = document.getElementById('btnSaveEditedLyrics');
const lyricsDirtyBadge = document.getElementById('lyricsDirtyBadge');

let isLyricsSyncing = false;
let lyricsLinesToSync = [];
let lyricsSyncedLines = [];
let lyricsSyncActiveIndex = 0;

// Visual editor state
let lyricsEditLines = []; // [{timestamp, text}]
let lyricsEditDirty = false;
let lyricsEditLastLoadedSong = '';
let lyricsEditActiveTab = 'create';
let lyricsSelectedSong = '';
const lyricsCreateDrafts = new Map();
const lyricsEditRevisionGuard = controllerRuntime.createEditRevisionGuard();
const lyricsSaveTracker = controllerRuntime.createPendingCommandTracker({
  timeoutMs: 8_000,
  onSettled: handleLyricsSaveSettled,
});
const TAB_BUTTONS = {
  create: document.getElementById('lyricsTabCreate'),
  sync: document.getElementById('lyricsTabSync'),
  edit: document.getElementById('lyricsTabEdit'),
};
const NO_TIMESTAMP = '[--:--.--]';

function activeSongTitle() {
  const index = lastState?.activeSongIndex;
  if (!Number.isInteger(index) || index < 0) return '';
  return lastState.songs?.[index]?.title || '';
}

lyricsRawText.addEventListener('input', () => {
  const song = lyricsSongSelect.value;
  if (!song) return;
  lyricsCreateDrafts.set(song, { text: lyricsRawText.value, dirty: true });
});

function switchLyricsTab(tab) {
  if (!['create', 'sync', 'edit'].includes(tab)) return;
  // Warn if leaving Edit with unsaved changes
  if (lyricsEditActiveTab === 'edit' && tab !== 'edit' && lyricsEditDirty) {
    if (!confirm(t('lyrics.discardTab'))) return;
  }
  lyricsEditActiveTab = tab;
  lyricsStepInput.style.display = tab === 'create' ? 'block' : 'none';
  lyricsStepSync.style.display = tab === 'sync' ? 'block' : 'none';
  lyricsStepEdit.style.display = tab === 'edit' ? 'block' : 'none';
  for (const [key, btn] of Object.entries(TAB_BUTTONS)) {
    if (!btn) continue;
    const isActive = key === tab;
    btn.style.borderBottomColor = isActive ? 'var(--accent)' : 'transparent';
    btn.style.color = isActive ? 'var(--accent)' : 'var(--text-muted)';
  }
  if (tab === 'edit') {
    refreshLyricsEditor();
  } else if (tab === 'sync') {
    lyricsSyncSongTitle.textContent = lyricsSongSelect.value || '—';
  }
}

function markLyricsDirty(dirty) {
  lyricsEditDirty = !!dirty;
  if (lyricsDirtyBadge) {
    lyricsDirtyBadge.style.display = dirty ? 'inline-block' : 'none';
  }
  if (btnSaveEditedLyrics) {
    btnSaveEditedLyrics.disabled = !dirty || lyricsSaveTracker.hasKind('edit');
  }
}

function markLyricsChanged() {
  lyricsEditRevisionGuard.changed();
  markLyricsDirty(true);
}

function lyricsSaveCommandId(kind) {
  return `lyrics-${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function canPersistLyrics() {
  return Boolean(isController && isSynchronized && ws && ws.readyState === WebSocket.OPEN);
}

function beginLyricsSave(kind, message, metadata) {
  if (!canPersistLyrics()) {
    showToast(t(isController ? 'lyrics.notConnected' : 'lyrics.readOnlySave'), 'error');
    return false;
  }
  const commandId = lyricsSaveCommandId(kind);
  if (!lyricsSaveTracker.begin({ commandId, kind, metadata })) {
    showToast(t('lyrics.savePending'), 'warn');
    return false;
  }

  if (kind === 'edit') markLyricsDirty(lyricsEditDirty);
  if (kind === 'sync') btnSaveSyncLyrics.disabled = true;
  try {
    ws.send(JSON.stringify({ ...message, commandId }));
    return true;
  } catch {
    lyricsSaveTracker.settle({ commandId, status: 'failed' });
    return false;
  }
}

function handleLyricsSaveSettled(entry, status) {
  const confirmed = status === 'confirmed';
  if (entry.kind === 'edit') {
    const matchesSavedRevision = lyricsEditRevisionGuard.matches(entry.metadata?.editState);
    if (confirmed && matchesSavedRevision) {
      lyricsEditDirty = false;
      appendLog(t('lyrics.saved', entry.metadata), 'info');
    } else if (!confirmed) {
      if (matchesSavedRevision) lyricsEditDirty = true;
      showToast(t('lyrics.saveFailed'), 'error');
      appendLog(t('lyrics.saveFailed'), 'error');
    }
    markLyricsDirty(lyricsEditDirty);
    return;
  }

  btnSaveSyncLyrics.disabled = lyricsSyncActiveIndex < lyricsLinesToSync.length;
  if (confirmed) {
    appendLog(t('lyrics.syncSaved', entry.metadata), 'info');
    closeManagedModal(lyricsModal);
  } else {
    showToast(t('lyrics.saveFailed'), 'error');
    appendLog(t('lyrics.saveFailed'), 'error');
  }
}

function refreshLyricsEditor() {
  if (!lyricsSongSelect) return;
  const song = lyricsSongSelect.value;
  if (lyricsEditLastLoadedSong !== song) {
    loadLyricsEditFromServer(song);
    return;
  }
  lyricsEditSongTitle.textContent = song || '—';
  renderLyricsEditList();
}

function loadLyricsEditFromServer(song) {
  lyricsSelectedSong = song || '';
  lyricsEditRevisionGuard.selectSong(lyricsSelectedSong);
  lyricsSyncSongTitle.textContent = lyricsSelectedSong || '—';
  lyricsEditSongTitle.textContent = lyricsSelectedSong || '—';
  const draft = lyricsCreateDrafts.get(lyricsSelectedSong);
  lyricsRawText.value = draft?.text || '';
  lyricsEditLastLoadedSong = lyricsSelectedSong;
  lyricsEditLines = [];
  markLyricsDirty(false);
  renderLyricsEditList();
  if (!lyricsSelectedSong) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showToast(t('lyrics.notConnected'), 'error');
    return;
  }
  ws.send(JSON.stringify({ type: 'get_lyrics', song: lyricsSelectedSong }));
}

function applyLyricsLoadToEditor(payload) {
  // Called from ws.onmessage when lyrics event matches current edit song
  if (!payload || payload.type !== 'lyrics') return;
  const song = lyricsSongSelect.value;
  if (payload.song !== song || lyricsEditLastLoadedSong !== song) return;
  if (lyricsEditDirty) return; // do not clobber edits
  const draft = lyricsCreateDrafts.get(song);
  if (!draft?.dirty) {
    const text = (Array.isArray(payload.lines) ? payload.lines : [])
      .map((line) => line.text || '')
      .join('\n');
    lyricsCreateDrafts.set(song, { text, dirty: false });
    lyricsRawText.value = text;
  }
  lyricsEditLines = (Array.isArray(payload.lines) ? payload.lines : []).map((line) => ({
    timestamp:
      typeof line.time === 'number' && line.time >= 0
        ? formatSecondsToLrcTime(line.time)
        : NO_TIMESTAMP,
    text: line.text || '',
  }));
  markLyricsDirty(false);
  renderLyricsEditList();
}

function renderLyricsEditList() {
  if (!lyricsEditList) return;
  lyricsEditList.innerHTML = '';
  if (!lyricsEditLines.length) {
    lyricsEditEmpty.style.display = 'block';
    lyricsEditList.style.display = 'none';
    return;
  }
  lyricsEditEmpty.style.display = 'none';
  lyricsEditList.style.display = 'flex';
  lyricsEditLines.forEach((line, idx) => {
    const card = document.createElement('div');
    card.style.cssText =
      'display: flex; align-items: center; gap: 0.5rem; background: rgba(255,255,255,0.02); border: 1px solid var(--card-border); border-radius: 8px; padding: 0.4rem 0.6rem;';
    const hasTs = line.timestamp !== NO_TIMESTAMP;
    const dimStyle = hasTs ? '' : 'color: var(--text-muted); opacity: 0.7;';
    card.innerHTML = `
      <span class="lyric-edit-ts" data-idx="${idx}" style="font-family: 'JetBrains Mono', monospace; font-size: 0.7rem; color: ${hasTs ? 'var(--accent)' : '#fbbf24'}; background: rgba(0,0,0,0.3); padding: 0.2rem 0.4rem; border-radius: 4px; min-width: 78px; text-align: center; cursor: text; ${dimStyle}">${escapeLyricsEditorText(line.timestamp)}</span>
      <span class="lyric-edit-text" data-idx="${idx}" style="flex: 1; font-size: 0.9rem; line-height: 1.3; cursor: text; user-select: text;">${escapeLyricsEditorText(line.text) || `<em style="color: var(--text-muted);">${escapeLyricsEditorText(t('common.empty'))}</em>`}</span>
      <button class="lyric-edit-del" data-idx="${idx}" title="${escapeLyricsEditorText(t('common.removeLine'))}" style="background: transparent; border: none; color: var(--danger); cursor: pointer; font-size: 1rem; padding: 0.2rem 0.4rem; opacity: 0.6; transition: opacity 0.15s;">&times;</button>
    `;
    lyricsEditList.appendChild(card);
  });
  // Wire double-click to edit, click X to delete
  lyricsEditList.querySelectorAll('.lyric-edit-text').forEach((el) => {
    el.addEventListener('dblclick', (e) => {
      const idx = parseInt(el.getAttribute('data-idx'), 10);
      beginInlineLyricEdit(idx, el);
    });
  });
  lyricsEditList.querySelectorAll('.lyric-edit-ts').forEach((el) => {
    el.addEventListener('dblclick', (e) => {
      const idx = parseInt(el.getAttribute('data-idx'), 10);
      beginInlineLyricTsEdit(idx, el);
    });
  });
  lyricsEditList.querySelectorAll('.lyric-edit-del').forEach((el) => {
    el.addEventListener('click', (e) => {
      const idx = parseInt(el.getAttribute('data-idx'), 10);
      removeLyricLine(idx);
    });
  });
}

function escapeLyricsEditorText(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function beginInlineLyricEdit(idx, el) {
  const original = lyricsEditLines[idx];
  if (!original) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = original.text;
  input.style.cssText =
    'flex: 1; background: rgba(0,0,0,0.4); border: 1px solid var(--accent); border-radius: 6px; color: var(--text); font-family: inherit; font-size: 0.9rem; padding: 0.3rem 0.5rem; outline: none;';
  el.replaceWith(input);
  input.focus({ preventScroll: true });
  input.select();
  const commit = () => {
    const newText = input.value;
    lyricsEditLines[idx] = { ...original, text: newText };
    markLyricsChanged();
    renderLyricsEditList();
  };
  const cancel = () => {
    renderLyricsEditList();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    }
  });
  input.addEventListener('blur', commit);
}

function beginInlineLyricTsEdit(idx, el) {
  const original = lyricsEditLines[idx];
  if (!original) return;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = original.timestamp === NO_TIMESTAMP ? '' : original.timestamp;
  input.placeholder = '[mm:ss.xx]';
  input.style.cssText =
    "width: 78px; font-family: 'JetBrains Mono', monospace; font-size: 0.7rem; background: rgba(0,0,0,0.4); border: 1px solid var(--accent); border-radius: 4px; color: var(--text); padding: 0.2rem 0.3rem; text-align: center; outline: none; box-sizing: border-box;";
  el.replaceWith(input);
  input.focus({ preventScroll: true });
  input.select();
  const commit = () => {
    let val = input.value.trim();
    if (val === '') {
      val = NO_TIMESTAMP;
    } else {
      if (!val.startsWith('[')) val = '[' + val;
      if (!val.endsWith(']')) val = val + ']';
      const regex = /^\[\d{2,3}:\d{2}(\.\d{1,3})?\]$/;
      if (!regex.test(val) && val !== NO_TIMESTAMP) {
        showToast(t('lyrics.invalidTimecode'), 'error');
        renderLyricsEditList();
        return;
      }
    }
    lyricsEditLines[idx] = { ...original, timestamp: val };
    markLyricsChanged();
    renderLyricsEditList();
  };
  const cancel = () => {
    renderLyricsEditList();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    }
  });
  input.addEventListener('blur', commit);
}

function addLyricLine() {
  lyricsEditLines.push({ timestamp: NO_TIMESTAMP, text: '' });
  markLyricsChanged();
  renderLyricsEditList();
  // Scroll to bottom and start editing the new line
  setTimeout(() => {
    if (lyricsEditList) lyricsEditList.scrollTop = lyricsEditList.scrollHeight;
    const items = lyricsEditList.querySelectorAll('.lyric-edit-text');
    const last = items[items.length - 1];
    if (last) beginInlineLyricEdit(items.length - 1, last);
  }, 0);
}

function removeLyricLine(idx) {
  if (idx < 0 || idx >= lyricsEditLines.length) return;
  lyricsEditLines.splice(idx, 1);
  markLyricsChanged();
  renderLyricsEditList();
}

function saveLyricsEdit() {
  if (!lyricsEditDirty) return;
  const song = lyricsSongSelect.value;
  if (lyricsEditLines.some((line) => line.timestamp === NO_TIMESTAMP)) {
    showToast(t('lyrics.missingTimecodes'), 'error');
    return;
  }
  const lrcBody = lyricsEditLines.map((l) => `${l.timestamp} ${l.text}`).join('\n');
  const count = lyricsEditLines.length;
  beginLyricsSave(
    'edit',
    {
      type: 'save_lyrics',
      song,
      text: lrcBody,
    },
    { song, count, editState: lyricsEditRevisionGuard.snapshot() },
  );
}

function onLyricsSongChange() {
  const nextSong = lyricsSongSelect.value;
  if (nextSong === lyricsSelectedSong) return;
  if (lyricsEditDirty) {
    if (!confirm(t('lyrics.discardSong'))) {
      lyricsSongSelect.value = lyricsSelectedSong;
      return;
    }
  }
  loadLyricsEditFromServer(nextSong);
}

function toggleLyricsModal() {
  toggleManagedModal(lyricsModal, () => {
    const tabToRestore = lyricsEditDirty ? lyricsEditActiveTab : 'create';
    resetLyricsSyncWorkflow();
    populateLyricsSongs();
    switchLyricsTab(tabToRestore);
  });
}

function closeLyricsModal(e) {
  if (e.target === lyricsModal) {
    closeManagedModal(lyricsModal);
  }
}

function populateLyricsSongs() {
  const previousSong = lyricsSelectedSong || lyricsSongSelect.value;
  lyricsSongSelect.innerHTML = '';
  const titles = [];
  if (Array.isArray(lastState?.songs)) {
    lastState.songs.forEach((song) => {
      titles.push(song.title);
      const option = document.createElement('option');
      option.value = song.title;
      option.textContent = song.title;
      lyricsSongSelect.appendChild(option);
    });
  }
  const activeTitle = activeSongTitle();
  const preserveUnsavedEdit = lyricsEditDirty && titles.includes(lyricsSelectedSong);
  const selectedSong = preserveUnsavedEdit
    ? lyricsSelectedSong
    : titles.includes(activeTitle)
      ? activeTitle
      : titles.includes(previousSong)
        ? previousSong
        : titles[0] || '';
  lyricsSongSelect.value = selectedSong;
  if (preserveUnsavedEdit) {
    lyricsSyncSongTitle.textContent = selectedSong || '—';
    lyricsEditSongTitle.textContent = selectedSong || '—';
    const draft = lyricsCreateDrafts.get(selectedSong);
    lyricsRawText.value = draft?.text || '';
    renderLyricsEditList();
    return;
  }
  loadLyricsEditFromServer(selectedSong);
}

function startLyricsSyncWorkflow() {
  const rawText = lyricsRawText.value.trim();
  if (!rawText) {
    alert(t('lyrics.enterBeforeStart'));
    return;
  }

  lyricsLinesToSync = rawText
    .split(/\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lyricsLinesToSync.length === 0) {
    alert(t('lyrics.noValidLines'));
    return;
  }

  lyricsSyncedLines = [];
  lyricsSyncActiveIndex = 0;
  isLyricsSyncing = true;
  lyricsSongSelect.disabled = true;

  lyricsSyncSongTitle.textContent = lyricsSongSelect.value;

  updateLyricsSyncUI();

  lyricsStepInput.style.display = 'none';
  lyricsStepSync.style.display = 'block';
}

function resetLyricsSyncWorkflow() {
  if (lyricsSaveTracker.hasKind('sync')) {
    showToast(t('lyrics.savePending'), 'warn');
    return;
  }
  isLyricsSyncing = false;
  lyricsLinesToSync = [];
  lyricsSyncedLines = [];
  lyricsSyncActiveIndex = 0;
  lyricsSongSelect.disabled = false;

  btnLyricsTap.disabled = false;
  btnLyricsTap.textContent = t('lyrics.markNow');
  btnSaveSyncLyrics.disabled = true;

  lyricsStepInput.style.display = 'block';
  lyricsStepSync.style.display = 'none';
  lyricsSyncSongTitle.textContent = lyricsSongSelect.value || '—';
}

function getEstimatedSeconds() {
  if (!lastState) return 0;
  if (!lastState.isPlaying) return (lastState.currentSongTime * 60) / lastState.tempo;
  const elapsedMs = performance.now() - lastReceivedTime + latencyCompensationMs;
  const elapsedBeats = (elapsedMs / 1000) * (lastState.tempo / 60);
  return ((lastState.currentSongTime + elapsedBeats) * 60) / lastState.tempo;
}

function tapLyricTime() {
  if (!isLyricsSyncing || lyricsSyncActiveIndex >= lyricsLinesToSync.length) return;

  const absoluteSeconds = getEstimatedSeconds();
  let relativeSeconds = absoluteSeconds;
  if (lastState && lastState.songs) {
    const selectedTitle = lyricsSongSelect.value;
    const song = lastState.songs.find((s) => s.title === selectedTitle);
    if (song) {
      const bpm = lastState.tempo || 120;
      const songStartSeconds = (song.time * 60) / bpm;
      relativeSeconds = Math.max(0, absoluteSeconds - songStartSeconds);
    }
  }
  const timestamp = formatSecondsToLrcTime(relativeSeconds);
  const lineText = lyricsLinesToSync[lyricsSyncActiveIndex];

  lyricsSyncedLines.push({ timestamp, text: lineText });
  lyricsSyncActiveIndex++;

  updateLyricsSyncUI();

  if (lyricsSyncActiveIndex >= lyricsLinesToSync.length) {
    btnLyricsTap.disabled = true;
    btnLyricsTap.textContent = t('lyrics.allMarked');
    btnSaveSyncLyrics.disabled = false;
    btnSaveSyncLyrics.classList.add('glow');
  }
}

function updateLyricsSyncUI() {
  if (lyricsSyncActiveIndex < lyricsLinesToSync.length) {
    lyricsSyncActiveLine.textContent = lyricsLinesToSync[lyricsSyncActiveIndex];

    const upcoming = lyricsLinesToSync.slice(lyricsSyncActiveIndex + 1);
    lyricsSyncUpcomingLines.innerHTML = upcoming
      .map((line, idx) => `<div>${idx + 1}. ${escapeLyricsEditorText(line)}</div>`)
      .join('');
  } else {
    lyricsSyncActiveLine.textContent = t('lyrics.end');
    lyricsSyncUpcomingLines.innerHTML = `<div style="font-style: italic; color: var(--success);">${escapeLyricsEditorText(t('lyrics.readySave'))}</div>`;
  }
}

function saveSyncLyrics() {
  const selectedSong = lyricsSongSelect.value;
  const fileContent = lyricsSyncedLines.map((l) => `${l.timestamp} ${l.text}`).join('\n');

  beginLyricsSave(
    'sync',
    {
      type: 'save_lyrics',
      song: selectedSong,
      text: fileContent,
    },
    { song: selectedSong },
  );
}

// Bind spacebar key for tapping
window.addEventListener('keydown', (e) => {
  if (isLyricsSyncing && e.key === ' ' && document.activeElement !== lyricsRawText) {
    e.preventDefault();
    tapLyricTime();
  }
});

function promptForToken() {
  const currentToken = localStorage.getItem('setlist_token') || '';
  const input = prompt(t('feedback.tokenPrompt'), currentToken);
  if (input !== null) {
    localStorage.setItem('setlist_token', input.trim());
    appendLog(t('feedback.tokenUpdated'), 'info');
    if (ws) {
      ws.close();
    }
  }
}

i18n.subscribe(() => {
  updateLockVisuals();
  renderSlaveLockBanner();
  renderMidiMappings();
  renderProfileState();
  peerHealthUi?.onLocaleChange();
  if (lastState) {
    // A language change can alter text inside the list, so forget the markup
    // as well as the version — otherwise the identical-HTML guard would keep
    // the old translation on screen.
    lastRenderedSongsJson = '';
    lastRenderedSetlistVersion = null;
    lastRenderedHtml = '';
    renderSongList(lastState);
  }
  updateFoldAllButton();
  renderActiveLyric();
  if (isLyricsSyncing) updateLyricsSyncUI();
  renderPathBadge();
  if (document.getElementById('networkErrorOverlay').classList.contains('visible')) {
    showConnectionFailure();
  } else if (hasDirectFallbackPath()) {
    statusText.textContent = t('status.masterLostDirect');
  } else if (ws?.readyState === WebSocket.OPEN) {
    statusText.textContent = t(isController ? 'status.connected' : 'status.readOnly');
  }
});

globalThis.setlistStageRuntime = StageRuntime.mount({ i18n });
mountTransportControls();
mountSetlistTargetControls();
mountSongFoldControls();
mountStageModeControls();
songFold.load();
updateFoldAllButton();
connect();

/* ===== Marker editor =====
   One panel for a song or a section. Tags are controls here, never raw text:
   the old raw-text editor let a [bpm] tag be deleted by accident, and that tag
   feeds the show duration. */

function songNotes(song) {
  const notes = lastState && lastState.songNotes ? lastState.songNotes[String(song.time)] : '';
  return typeof notes === 'string' ? notes : '';
}

function songColor(song) {
  const color =
    lastState && lastState.songColors ? lastState.songColors[String(song.time)] : undefined;
  return window.RcMarkerEditor.isPaletteColor(color) ? color : '';
}

/**
 * Goes on the card itself: the identity band, the number chip and the faint
 * background wash all read from it.
 *
 * The wash is the same colour at low alpha, written as an eight-digit hex here
 * rather than composed in CSS, so the stylesheet needs no colour-mixing support
 * from whatever Chromium the Live extension host happens to ship.
 */
const SONG_COLOR_WASH_ALPHA = '26'; // ~15%

function songColorAttr(song) {
  const color = songColor(song);
  if (!color) return '';
  return (
    ' data-color="1" style="--song-color: ' +
    color +
    '; --song-color-wash: ' +
    color +
    SONG_COLOR_WASH_ALPHA +
    '"'
  );
}

const markerEditor = document.getElementById('markerEditor');
const markerPanel = document.getElementById('markerPanel');
const markerSwatches = document.getElementById('markerSwatches');
const markerToggles = document.getElementById('markerToggles');
const markerError = document.getElementById('markerError');
const markerLoopTimesField = document.getElementById('markerLoopTimesField');
const markerBack = document.getElementById('markerBack');
let markerTarget = null;

// `[hidden]` and `[ignore]` are absent on purpose: either one removes the marker
// from the setlist, and an unlabelled toggle beside STOP made a section vanish on
// a mis-tap. They stay on the locator, carried through untouched.
const MARKER_TOGGLE_LABELS = {
  stop: 'marker.stop',
  next: 'marker.next',
  skip: 'marker.skip',
};

function closeMarkerEditor() {
  markerTarget = null;
  if (markerEditor) markerEditor.hidden = true;
}

function markerFieldEl(field) {
  return markerPanel ? markerPanel.querySelector('[data-field="' + field + '"]') : null;
}

function renderMarkerToggles(kind, parsed) {
  const fields = window.RcMarkerEditor.fieldsFor(kind);
  markerToggles.innerHTML = Object.keys(MARKER_TOGGLE_LABELS)
    .filter((field) => fields.indexOf(field) !== -1)
    .map((field) => {
      const on = Boolean(parsed[field]);
      return (
        '<button type="button" class="marker-toggle" data-toggle="' +
        field +
        '"' +
        ' aria-pressed="' +
        (on ? 'true' : 'false') +
        '">' +
        i18n.t(MARKER_TOGGLE_LABELS[field]) +
        '</button>'
      );
    })
    .join('');
  markerToggles.querySelectorAll('[data-toggle]').forEach((button) => {
    button.addEventListener('click', () => {
      const on = button.getAttribute('aria-pressed') === 'true';
      button.setAttribute('aria-pressed', on ? 'false' : 'true');
    });
  });
}

function syncMarkerLoopTimes() {
  const mode = markerFieldEl('loop-mode');
  if (markerLoopTimesField && mode) markerLoopTimesField.hidden = mode.value !== 'count';
}

/**
 * Renaming a locator is a delete followed by a recreate, and Live can only put a
 * cue point where the playhead stands. With the transport rolling the recreate
 * lands wherever playback reached, which drops a duplicate in the middle of the
 * set. The server refuses it too; this is the message the user actually sees.
 */
function canEditMarkers() {
  if (isLocked || !canMutateProfiles() || (lastState && lastState.isPlaying)) {
    showToast(t('setlist.stopLiveFirst'), 'warn');
    return false;
  }
  return true;
}

/**
 * A rename in flight for this exact marker means the state on screen is the one
 * before it. Opening the panel now would show the old values and write them
 * back on the next save.
 */
function markerEditPending(time) {
  if (!pendingLocatorEdits.has(time)) return false;
  showToast(t('setlist.markerSaving'), 'warn');
  return true;
}

function openMarkerEditor(kind, songIndex, sectionIndex, event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
  }
  // Show mode is for playing: markers are edited in Edit mode.
  if (currentStageMode === 'show') return;
  if (!lastState || !lastState.songs) return;
  if (!canEditMarkers()) return;
  const song = lastState.songs[songIndex];
  if (!song) return;
  const section = sectionIndex === null ? null : (song.sections || [])[sectionIndex];
  if (sectionIndex !== null && !section) return;

  const time = section ? section.time : song.time;
  if (markerEditPending(time)) return;
  // The locator name exactly as Live has it. Two things ride on this being the
  // real name and not one we reconstructed: tags the panel does not show are
  // carried through from it, and the section's prefix — `> VERSO` or
  // `JÚLIA > VERSO`, both valid — is preserved instead of being rewritten.
  const rawName = section ? section.rawName || '> ' + section.name : song.rawName || song.title;
  const source = section || song;
  const clickValue = section ? section.autoClick : song.autoClick;

  const parsed = {
    name: section ? section.name : song.title,
    bpm: source.bpm,
    loopCount: source.loopCount,
    stop: Boolean(source.autoStop),
    next: Boolean(source.autoNext),
    click: clickValue === true ? 'on' : clickValue === false ? 'off' : 'inherit',
    skip: Boolean(source.skip),
    jump: source.jumpTarget || '',
    notes: kind === 'song' ? songNotes(song) : '',
    hidden: false,
    ignore: Boolean(section && section.automationOnly),
  };

  // Coming from the song panel, the way back is the song we came from.
  const cameFromSong =
    kind === 'section' &&
    markerTarget &&
    markerTarget.kind === 'song' &&
    markerTarget.songIndex === songIndex;
  markerTarget = {
    kind,
    songIndex,
    sectionIndex,
    time,
    songTitle: song.title,
    rawName,
    color: kind === 'song' ? songColor(song) : '',
    notes: kind === 'song' ? songNotes(song) : '',
    backToSong: cameFromSong || (markerTarget && markerTarget.backToSong && kind === 'section'),
  };

  markerFieldEl('name').value = parsed.name;
  markerFieldEl('bpm').value = typeof parsed.bpm === 'number' ? String(parsed.bpm) : '';
  const mode = markerFieldEl('loop-mode');
  mode.value =
    parsed.loopCount === -1 ? 'infinite' : typeof parsed.loopCount === 'number' ? 'count' : 'off';
  markerFieldEl('loop-times').value =
    typeof parsed.loopCount === 'number' && parsed.loopCount > 0 ? String(parsed.loopCount) : '2';
  markerFieldEl('click').value = parsed.click;
  markerFieldEl('jump').value = parsed.jump;
  markerFieldEl('notes').value = parsed.notes;
  const jumpDatalist = document.getElementById('jumpTargetsList');
  if (jumpDatalist) {
    jumpDatalist.replaceChildren(
      ...window.RcMarkerEditor.jumpTargets(lastState?.songs).map((v) =>
        Object.assign(document.createElement('option'), { value: v }),
      ),
    );
  }
  syncMarkerLoopTimes();

  const currentColor = markerTarget.color;
  markerPanel.dataset.color = currentColor;
  markerSwatches.innerHTML = window.RcMarkerEditor.swatchMarkup(currentColor);
  markerSwatches.querySelectorAll('[data-swatch]').forEach((button) => {
    button.addEventListener('click', () => {
      markerPanel.dataset.color = button.dataset.swatch;
      markerSwatches.querySelectorAll('[data-swatch]').forEach((other) => {
        const on = other === button;
        other.classList.toggle('is-selected', on);
        other.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
  });

  markerPanel.querySelectorAll('[data-only]').forEach((el) => {
    el.hidden = el.dataset.only !== kind;
  });
  if (kind === 'section') markerLoopTimesField.hidden = mode.value !== 'count';
  renderMarkerSections(kind, songIndex, song);

  renderMarkerToggles(kind, parsed);
  if (markerBack) {
    markerBack.hidden = !markerTarget.backToSong;
    markerBack.textContent = '← ' + song.title;
  }
  markerError.hidden = true;
  markerEditor.hidden = false;
  markerFieldEl('name').focus({ preventScroll: true });
  markerFieldEl('name').select();
}

/**
 * The song panel lists its sections. Loop, click and the per-part behaviour are
 * section concerns — that is how the music is structured and how the user reads
 * it — so they are edited where they live instead of piling onto the song.
 */
function renderMarkerSections(kind, songIndex, song) {
  const host = document.getElementById('markerSections');
  if (!host) return;
  if (kind !== 'song') {
    host.innerHTML = '';
    return;
  }
  const sections = song.sections || [];
  host.innerHTML = sections
    .map((section, index) => {
      const bits = [];
      if (typeof section.bpm === 'number') bits.push(section.bpm + ' BPM');
      if (section.loopCount === -1) bits.push('LOOP');
      else if (typeof section.loopCount === 'number') bits.push('LOOP ' + section.loopCount + 'x');
      if (section.autoStop) bits.push('STOP');
      if (section.autoNext) bits.push('NEXT');
      if (section.jumpTarget) bits.push('JUMP → ' + escapeLyricsEditorText(section.jumpTarget));
      return (
        '<button type="button" class="marker-section-row" data-section-index="' +
        index +
        '">' +
        '<span>' +
        escapeLyricsEditorText(section.name) +
        '</span>' +
        '<span class="marker-section-meta">' +
        bits.join(' · ') +
        '</span>' +
        '</button>'
      );
    })
    .join('');
  host.querySelectorAll('[data-section-index]').forEach((row) => {
    row.addEventListener('click', () => {
      openMarkerEditor('section', songIndex, Number(row.dataset.sectionIndex), null);
    });
  });
}

function buildMarkerName() {
  const read = window.RcMarkerEditor.readForm(markerPanel, markerTarget.kind);
  if (!read) return null;
  Object.keys(MARKER_TOGGLE_LABELS).forEach((field) => {
    const button = markerToggles.querySelector('[data-toggle="' + field + '"]');
    if (button) read[field] = button.getAttribute('aria-pressed') === 'true';
  });

  // A section keeps whatever prefix its locator already had. Composing
  // `songTitle + ' > '` instead rewrote every `> VERSO` in the set into
  // `JÚLIA > VERSO` the moment the panel touched it.
  const head =
    markerTarget.kind === 'song'
      ? read.name
      : window.RcMarkerEditor.sectionPrefix(markerTarget.rawName) + read.name;
  const fullName = window.RcMarkerEditor.buildLocatorName(
    head,
    read,
    markerTarget.kind,
    markerTarget.rawName,
  );
  return { fullName, color: read.color, notes: read.notes };
}

function commitMarkerEditor(event) {
  if (event) event.preventDefault();
  if (!markerTarget) return;
  const built = buildMarkerName();
  if (!built) {
    markerError.textContent = i18n.t('marker.invalid');
    markerError.hidden = false;
    return;
  }

  const renaming = !window.RcMarkerEditor.isSameLocatorName(built.fullName, markerTarget.rawName);
  const recolouring = markerTarget.kind === 'song' && (built.color || '') !== markerTarget.color;
  const renoting =
    markerTarget.kind === 'song' && (built.notes || '') !== (markerTarget.notes || '');
  // The panel can sit open across a transport start. Re-check at the moment of
  // the write, not only at the moment it opened.
  if (renaming && !canEditMarkers()) return;
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    markerError.textContent = i18n.t('setlist.markerEditFailed');
    markerError.hidden = false;
    return;
  }

  if (renaming) {
    // Registered so a failed rename surfaces as a toast instead of vanishing.
    const commandId = profileCommandId('edit_locator');
    markerEditTracker.set(commandId, {
      songIndex: markerTarget.songIndex,
      sectionIndex: markerTarget.sectionIndex,
      originalName: markerTarget.rawName,
      time: markerTarget.time,
    });
    pendingLocatorEdits.set(markerTarget.time, built.fullName);
    ws.send(
      JSON.stringify({
        type: 'edit_locator',
        time: markerTarget.time,
        name: built.fullName,
        commandId,
      }),
    );
  }
  if (recolouring) {
    // Colour is RC Setlist's own memory and never touches the Live project.
    ws.send(
      JSON.stringify({
        type: 'set_song_color',
        time: markerTarget.time,
        color: built.color || null,
      }),
    );
  }
  if (renoting) {
    ws.send(
      JSON.stringify({
        type: 'set_song_notes',
        time: markerTarget.time,
        notes: built.notes || null,
      }),
    );
  }
  closeMarkerEditor();
}

if (markerPanel) {
  markerPanel.addEventListener('submit', commitMarkerEditor);
  const markerCancel = document.getElementById('markerCancel');
  if (markerCancel) markerCancel.addEventListener('click', closeMarkerEditor);
  if (markerBack) {
    markerBack.addEventListener('click', () => {
      if (!markerTarget) return;
      const songIndex = markerTarget.songIndex;
      markerTarget = null;
      openMarkerEditor('song', songIndex, null, null);
    });
  }
  const markerLoopMode = markerFieldEl('loop-mode');
  if (markerLoopMode) markerLoopMode.addEventListener('change', syncMarkerLoopTimes);
}
if (markerEditor) {
  // Click fires on the common ancestor of mousedown and mouseup, so selecting
  // text inside a field and releasing past the panel edge produced a click whose
  // target was the backdrop — the panel closed mid-edit and the work was lost.
  // The gesture has to both start and end on the backdrop to count as dismissal.
  let backdropPressed = false;
  markerEditor.addEventListener('mousedown', (event) => {
    backdropPressed = event.target === markerEditor;
  });
  markerEditor.addEventListener('click', (event) => {
    if (backdropPressed && event.target === markerEditor) closeMarkerEditor();
    backdropPressed = false;
  });
}
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && markerEditor && !markerEditor.hidden) closeMarkerEditor();
});
