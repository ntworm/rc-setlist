import type { ProjectIdentity } from './core/project-identity.js';

export interface Section {
  name: string;
  /** The locator name exactly as Live has it, tags included. */
  rawName?: string;
  time: number;
  automationOnly?: true;
  loopCount: number | null;
  autoStop: boolean;
  autoNext: boolean;
  bpm: number | null;
  autoClick: boolean | null; // null = no change, true = click on, false = click off
  skip: boolean;
  /** `[jump NAME]`: hand over to the marker called NAME when this one is reached. Absent when untagged. */
  jumpTarget?: string;
}

export interface Song {
  title: string;
  /** The locator name exactly as Live has it, tags included. */
  rawName?: string;
  time: number;
  durationSeconds?: number | null;
  sections: Section[];
  loopCount: number | null;
  autoStop: boolean;
  autoNext: boolean;
  bpm: number | null;
  autoClick: boolean | null;
  skip: boolean;
  /** `[jump NAME]` on the song's own locator. Absent when untagged. */
  jumpTarget?: string;
}

export interface Setlist {
  songs: Song[];
  hidden: { name: string; time: number }[];
}

export type PeerHealthTier = 'ok' | 'unstable' | 'down';

/** How a paired slave computer follows commands and playhead targets from the master. */
export type PeerFollowMode = 'follow' | 'transport' | 'independent';

export type PeerHealthReason =
  | 'ok'
  | 'link_down'
  | 'remote_link_down'
  | 'local_osc_live_unready'
  | 'remote_osc_live_unready'
  | 'link_oscillating'
  | 'warming_up'
  | 'recent_drop'
  | 'heartbeat_lost'
  | 'high_rtt'
  | 'remote_unstable'
  | 'markers_differ'
  | 'session_differs'
  | 'setlist_differs'
  | 'out_of_step';

export interface PeerHealthView {
  linkHealth: PeerHealthTier;
  canAcknowledge: boolean;
  oscConnected: boolean;
  liveReady: boolean;
  cuesFingerprint: string;
  outOfStep: boolean;
  followMode?: PeerFollowMode;
  /**
   * Short hash of the ordered song titles of the active setlist.
   *
   * Optional: a peer of the 1.4.0 does not publish it, and then no peer
   * ever claims that the two computers show a different setlist.
   */
  setlistFingerprint?: string;
}

/**
 * What the paired computer looks like from this one.
 *
 * `markersMatch` compares the cue fingerprints of the two setlists: the
 * second computer may hold the same songs in a different order, but a
 * different marker set means a relayed jump would land somewhere else.
 */
export interface PeerStatus {
  paired: boolean;
  connected: boolean;
  markersMatch: boolean;
  fingerprintMismatch: boolean;
  versionMismatch?: boolean;
  health?: PeerHealthTier;
  reason?: PeerHealthReason;
  canAcknowledge?: boolean;
  rttP95Ms?: number | null;
  drops5m?: number;
  lastDropAt?: number | null;
}

/**
 * What one paired computer looks like from this one.
 *
 * There is one of these for every computer this one is paired with, and the
 * summary in `PeerStatus` is what they add up to.
 */
export interface PeerLinkStatus {
  key?: string;
  role?: 'outbound' | 'inbound';
  /** The address of the computer. */
  host: string;
  /** The port the computer serves on. */
  port: number;
  connected: boolean;
  markersMatch: boolean;
  fingerprintMismatch: boolean;
  versionMismatch?: boolean;
  health?: PeerHealthTier;
  reason?: PeerHealthReason;
  canAcknowledge?: boolean;
  rttP95Ms?: number | null;
  drops5m?: number;
  lastDropAt?: number | null;
  remoteLinkHealth?: PeerHealthTier | null;
  followMode?: PeerFollowMode | null;
}

/** Latest delivery alert recorded for a paired computer. */
export interface PeerCommandAlert {
  commandId: string;
  commandType: string;
  status: string;
  reason?: string;
  at: number;
}

export interface SetlistState {
  protocolVersion?: 3;
  setlistVersion?: number;
  songs: Song[];
  hidden: { name: string; time: number }[];
  activeSongIndex: number;
  activeSectionIndex: number;
  isPlaying: boolean;
  tempo: number;
  currentSongTime: number;
  metronome: boolean;
  preRollEnabled: boolean;
  signatureNumerator: number;
  signatureDenominator: number;
  /**
   * The time signatures of the set, in the order they took effect: each
   * entry opens a bar grid at `fromBeat`, whose bars are
   * `numerator * 4 / denominator` quarter beats long. A stretch that has
   * been reported only once is published all the same: the bar display has
   * to follow Live as soon as it changes.
   */
  signatureTimeline?: { fromBeat: number; numerator: number; denominator: number }[];
  loopIteration?: { current: number; total: number } | null;
  loopActive: boolean;
  loopCount: number | null;
  currentLoopIteration: number;
  clipTriggerQuantization: number;
  totalDurationSeconds?: number | null;
  /** Frozen tempo base the durations above were measured with. */
  durationBpm?: number;
  /**
   * The tempo the setlist declares at the playhead, or null when nothing is
   * declared before it. The count-in counts at this tempo rather than at
   * `tempo`, which is whatever Live happens to be sitting at.
   */
  declaredTempo?: number | null;
  /** Song colours keyed by beat position. */
  songColors?: Record<string, string>;
  /** One-line song notes (key, tuning, who counts in) keyed by beat position. */
  songNotes?: Record<string, string>;
  /**
   * Confidence level for the set's calculated durations.
   * 'declared': At least one [bpm] tag was authored on a song or section.
   * 'estimated': No [bpm] tags exist anywhere in the set; durations fall back
   * to a single frozen tempo and cannot observe Live arrangement tempo automation.
   */
  durationConfidence?: 'declared' | 'estimated';
  arrangementEndTime?: number | null;
  /** Fingerprint of the cue list this set was parsed from. */
  cuesFingerprint?: string;
  /** State of the link to the paired computer, when there is one. */
  peerStatus?: PeerStatus;
  /** Per-link states of the paired computers, when there are any. */
  peerStatuses?: PeerLinkStatus[];
  /** Active per-link command delivery alerts keyed by peer key. */
  peerAlerts?: Record<string, PeerCommandAlert>;
  /** Whether local Stage Control navigation is locked on a following slave. */
  slaveLock?: boolean;
  /** Whether the setlists are being moved to another Live Set right now. */
  profileScopeSwitching?: boolean;

  // Reliability Core state fields
  stateVersion: number;
  connection: {
    ableton: 'disconnected' | 'connecting' | 'synced' | 'degraded';
    osc: 'disconnected' | 'connecting' | 'synced' | 'degraded';
  };
  transport: {
    isPlaying: boolean;
    position: number;
    tempo?: number;
  };
  currentSongId?: string;
  currentSectionId?: string;
  pendingCommands: string[];
  mode: 'rehearsal' | 'show';
  safety: {
    panicActive: boolean;
    criticalCommandsLocked: boolean;
  };
}

export type CommandStatus =
  'created' | 'sent' | 'acknowledged' | 'confirmed' | 'failed' | 'expired' | 'cancelled';

export type CommandFailureReason =
  'panic_active' | 'critical_commands_locked' | 'slave_locked' | 'execution_failed' | 'timeout';

type ClientMessageBase = {
  type: string;
  commandId?: string;
};

/** Optional delivery metadata attached by direct WebSocket links. */
export type DirectWireFields = {
  ttlMs?: number | null;
  transportSeq?: number | null;
};

export type ClientMessage =
  | (ClientMessageBase & {
      type: 'handshake';
      clientId: string;
      extensionVersion?: string;
      linkProtocol?: number;
      sessionId?: string;
    })
  | (ClientMessageBase & { type: 'sync_confirm'; stateVersion: number })
  | (ClientMessageBase & { type: 'rtt_ping'; t0: number })
  | (ClientMessageBase & { type: 'get_lyrics'; song?: string })
  | (ClientMessageBase & { type: 'profiles_get' })
  | (ClientMessageBase & { type: 'preflight_check' })
  | (ClientMessageBase & DirectWireFields & { type: 'play' })
  | (ClientMessageBase & DirectWireFields & { type: 'stop' })
  | (ClientMessageBase & { type: 'refresh' })
  | (ClientMessageBase & { type: 'export_csv' })
  | (ClientMessageBase & { type: 'metronome'; value: boolean })
  | (ClientMessageBase & { type: 'set_pre_roll'; value: boolean })
  | (ClientMessageBase & { type: 'set_quantization'; value: number })
  | (ClientMessageBase & {
      type: 'jump';
      songIndex: number;
      sectionIndex?: number | null;
      /**
       * Land the jump now, without waiting for the quantization grid.
       * Only while the transport runs; a stopped transport jumps at once
       * anyway, and so does a transport with no grid.
       */
      immediate?: boolean;
    })
  | (ClientMessageBase &
      DirectWireFields & {
        type: 'jump_time';
        time: number;
        /** Whether the jump landed on a section rather than on a song. */
        section?: boolean;
        /** Whether the jump must land now, without waiting for the grid. */
        immediate?: boolean;
      })
  | (ClientMessageBase & {
      /** The main computer refused a command a second computer handed up. */
      type: 'peer_upstream_result';
      ok: boolean;
      reason?: string;
    })
  | (ClientMessageBase & {
      type: 'peer_hb';
      hbId: number;
      t0: number;
      view: PeerHealthView;
    })
  | (ClientMessageBase & {
      type: 'peer_hb_ack';
      hbId: number;
      t0: number;
      t1: number;
      t2: number;
      view: PeerHealthView;
    })
  | (ClientMessageBase & { type: 'peer_health_ack'; peerKey?: string })
  | (ClientMessageBase & {
      type: 'peer_target';
      transportSeq: number;
      beat: number;
      section: boolean;
      isPlaying: boolean;
      tempo: number;
      jumpPending: boolean;
      loopActive: boolean;
    })
  | (ClientMessageBase & {
      type: 'peer_command';
      commandId: string;
      ttlMs: number | null;
      transportSeq: number | null;
      command: ClientMessage;
    })
  | (ClientMessageBase & {
      type: 'setlist_chunk';
      /** The request the pieces belong to. */
      requestId: string;
      /** Which piece of the setlist this is. */
      index: number;
      /** How many pieces the setlist is sent in. */
      total: number;
      /** The text of this piece. */
      data: string;
    })
  | (ClientMessageBase & { type: 'reorder'; songTitles: string[] })
  | (ClientMessageBase & { type: 'save_lyrics'; song: string; text: string })
  | (ClientMessageBase & { type: 'click_preview'; bpm?: number; beats?: number })
  | (ClientMessageBase & DirectWireFields & { type: 'set_panic'; active: boolean })
  | (ClientMessageBase & { type: 'set_critical_lock'; locked: boolean })
  | (ClientMessageBase & { type: 'set_mode'; mode: 'rehearsal' | 'show' })
  | (ClientMessageBase & { type: 'profile_create'; name: string })
  | (ClientMessageBase & { type: 'profile_select'; id: string })
  | (ClientMessageBase & { type: 'profile_restore'; id: string })
  | (ClientMessageBase & { type: 'profile_rename'; id: string; name: string })
  | (ClientMessageBase & { type: 'profile_delete'; id: string; confirmationName: string })
  | (ClientMessageBase & { type: 'edit_locator'; time: number; name: string })
  | (ClientMessageBase & { type: 'set_song_color'; time: number; color: string | null })
  | (ClientMessageBase & { type: 'set_song_notes'; time: number; notes: string | null })
  | (ClientMessageBase & { type: 'trigger_count_in'; sendPlayOffsetMs: number });

export interface ShowCommand<TPayload = unknown> {
  commandId: string;
  type: string;
  payload: TPayload;
  sourceClientId: string;
  createdAt: number;
  status: CommandStatus;
  retryCount: number;
  maxRetries: number;
  timeoutMs: number;
  reason?: CommandFailureReason;
  /** What the handler said when it threw; shown to the operator beside `reason`. */
  error?: string;
}

import { WebSocket } from 'ws';

/**
 * Options that the SDK entry point hands to `startServer()`.
 *
 * Lives here (rather than in `index.ts`) so that `server-lifecycle.ts` does
 * not have to import from `index.ts` just to take its parameter type. The
 * facade re-exports everything from `index.ts`; `server-lifecycle.ts` is the
 * worker behind it.
 */
export interface StartServerOptions {
  port?: number;
  skipOsc?: boolean;
  skipCerts?: boolean;
  skipProjectDetector?: boolean;
  projectIdentity?: ProjectIdentity;
  directHost?: string | null;
}

/** Connection role for an upgraded WebSocket client. */
export type ConnectionRole = 'browser' | 'direct' | 'peer';

export interface AugmentedWebSocket extends WebSocket {
  isController?: boolean;
  /** True for a connection that presented the peer credential. */
  isPeer?: boolean;
  /** True for a connection that presented the direct credential. */
  isDirect?: boolean;
  isAlive?: boolean;
  clientId?: string;
  synchronized?: boolean;
  handshakeStateVersion?: number;
  skipHandshakeCheck?: boolean;
  remoteAddress?: string;
}
