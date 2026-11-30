# Troubleshooting

## RC Setlist does not appear in Live

- Confirm Ableton Live 12.4.5+ Suite (Beta).
- Reopen the `.ablx` and follow Live's installation prompt.
- Restart Live and check **Extensions > RC Setlist**.

## RCBridge does not appear in the Control Surface list

- Install it at `User Library/Remote Scripts/RCBridge`, not Live's hidden
  `User Remote Scripts` preferences folder. The kit's `Install-RC-Bridge.cmd`
  / `Install RC Bridge.command` puts it in the right place.
- Confirm `RCBridge/__init__.py` exists directly inside that folder, with no
  extra nested `RCBridge` directory.
- Close and reopen Live after copying it; Live reads the folder at start-up.
- Select RCBridge as a Control Surface; its Input and Output can remain
  `None`.
- The panel's OSC line says which script the extension is actually talking
  to (`via RC Bridge 1.0.0 on port 11020`, or `via AbletonOSC on port 11000`),
  and spells out the install steps when RC Bridge is not the one answering.

## The panel starts but OSC controls or playhead do not respond

- Click the OSC status at the bottom of the RC Setlist panel to run **Check OSC**.
- `Live connected` means replies from the remote script are reaching RC Setlist.
- `Waiting for AbletonOSC` means the local server is running, but no reply has
  arrived. Recheck the exact folder above, the Control Surface selection and
  then restart Live.
- `AbletonOSC connection interrupted` means replies were received earlier
  but have stopped.
- The extension decides which script to use when the server starts. If you
  installed and selected RC Bridge with the server already running, press
  **Restart** in the panel.
- Play/Stop and the moving playhead test the whole OSC path at once.

## No songs appear

- Confirm the Live Set has Arrangement locators.
- Start locator names with a song name; sections use `Song > Section`.
- Use the panel restart action after changing the integration setup.

## The browser page does not open

- `ERR_CERT_AUTHORITY_INVALID` is the expected warning until the certificate of
  this computer is installed on the device. Scan the **Phone certificate** QR in
  the Live panel and follow the steps on that page (port `4445`). Android
  refuses a certificate opened from the download notification: install it from
  Settings instead.
- Open `https://localhost:4444/health` on the host.
- Confirm the panel reports the server as running.
- Allow inbound TCP `4444` only on the private network profile.
- Put host and controller on the same non-guest LAN.
- Accept the certificate warning only for that exact panel address.

## Controls are read-only

Open the controller URL or scan the controller QR code from the panel. The token
is required for transport and write actions. Do not share it publicly.

On a slave, a banner that says _Slave following the main computer_ means the
slave follows the master: **Play** and navigation are disabled there and
**Stop** stays available. To navigate on the slave, choose **Independent** under
**Slave mode** in the **Network** tab of its Live panel.

Transport and navigation actions need RC Setlist 0.3.0 or newer. When songs,
lyrics and timecode update but every transport or navigation action fails,
choose **Check OSC** in the panel and read the OSC section above.

## First start reports a profile persistence error

The first profile write needs RC Setlist 0.3.0 or newer.

If the error remains, capture a sanitized `ExtensionHost.txt` excerpt and open
a bug report without deleting profile data.

## Lyrics do not match the song

- Confirm the active profile.
- Confirm the lyric entry is assigned to the cleaned song title.
- Remove locator tags from the lyric song name.
- Re-save from the built-in editor and refresh the state.

Restart the server once. RC Setlist imports missing lyrics and custom order
from the known previous extension-data folders. It does not delete the old
folders or overwrite files already present in the new profile.

Data from a 0.x build lives in another folder. See [Migrate data from a 0.x
build](INSTALL.md#migrate-data-from-a-0-x-build).

## Another extension uses OSC port 11001

This only happens with a stock AbletonOSC. It sends every reply to its fixed
UDP port `11001`; if another RC extension already owns that port, RC Setlist
falls back to UDP 11101, may still send commands, but cannot receive
AbletonOSC's replies. The compact panel reports this as
`Live active · OSC return port busy`.

The fix is RC Bridge: it answers whichever port asked, so every RC extension
gets its replies and nothing is shared. Install it (see [INSTALL](INSTALL.md)),
select it as a Control Surface, and restart the server.

When the local Ableton MCP bridge is also available, the **MCP fallback** keeps
the playhead, play state and tempo synchronized and supplies **Total Duration**.
RC Setlist also keeps the operator's **requested quantization** locally, so
choosing `None` makes section jumps immediate even while native OSC replies are
busy. **Check OSC** still reports the port conflict truthfully; it does not call
the fallback a native OSC connection.

If the MCP bridge is absent too, stop the other RC extension, restart RC Setlist
and choose **Check OSC** again. Do not force two sockets to share `11001` on
Windows; only one listener can receive each reply. For native OSC diagnostics,
keep automatic start enabled for only one OSC-dependent RC extension.

## Setlists from another Live Set appear

RC Setlist saves every profile operation immediately inside the current Live
Set scope. The global profile list is not shown, and a new unsaved Live Set does
not import another temporary session automatically.

Global data from earlier versions is kept as a backup and is not deleted. Only
the per-project folder that exactly matches the current saved Live Set is
imported automatically.

If project metadata arrives after startup, or you use **Save As** without
changing the Song handle, the temporary project scope may be promoted to the
saved `.als` scope only when that delayed metadata still matches the same Live
session and profile scope. Profiles created during that delay, including
`Second Setlist`, are copied without deleting the temporary source.

After switching Live Sets, restart RC Setlist before attaching the intended
saved `.als`. The temporary folder created when the Song handle changes is kept
for manual recovery, but its profiles are not migrated automatically. Other
temporary folders from earlier sessions are also kept for manual recovery. For
an unidentified Set, missing lyrics are recovered only when one custom order
from an earlier version matches the complete current song list; ambiguous
matches are left untouched.

## Setlists disappear on macOS after Live restarts

RC Setlist recognises the Live Set by the title of Live's window. On macOS it
reads that title through System Events, which needs the **Accessibility**
permission. The first time, macOS asks whether Ableton Live may control System
Events and use Accessibility: allow both in **System Settings > Privacy &
Security > Accessibility** (and **Automation**), then restart RC Setlist.

Without the permission the Set is not recognised, and every start of Live
opens an empty, temporary list of setlists. Setlists made in such a temporary
list stay on disk in their own folder for manual recovery; they are not moved
to the Set once it is recognised.

## Two-computer link states and alerts

When two computers are paired, Stage Control, `/performance`, and the Live
panel report the measured state of each link:

- **UNSTABLE — Warming up (20 s)**: normal for the first `20 s` after a fresh connection while heartbeats verify link stability. Wait for it to turn **OK**.
- **UNSTABLE — Recent drop / Heartbeat lost / High latency (RTT)**: the link had a drop within the last `60 s`, missed heartbeats (`> 1.5 s`), or measured high latency (`RTT p95 > 150 ms`). Prefer wired Ethernet between the two machines. Once the link is stable again, press **Acknowledge** on Stage Control or in the Live panel to shorten recovery to `10 s`.
- **UNSTABLE — Link oscillating (5 min hold)**: the link dropped `3` or more times within `5 min`. Check the Ethernet cable, switch, or Wi-Fi interference; **Acknowledge** is disabled until the `5 min` hold expires without further drops.
- **UNSTABLE — Markers differ**: load the exact same `.als` arrangement locator layout on both computers, or use **Bring from master** on the slave while stopped.
- **UNSTABLE — Out of step**: the slave playhead differed from the master for `3 s` outside a pending quantized jump or active loop. Verify that Ableton **Link** is **on** and **Start Stop Sync** is **off** on both computers, and keep the slave in **Follow all** under **Slave mode** in the Live panel's **Network** tab (in **Follow transport** a stopped slave at another beat only alerts).
- **DOWN — Link down / Remote link down / Local or Remote Live/OSC unavailable**: no frames arrived for `3 s` or AbletonOSC is not responding on one of the machines. If the full-screen red alarm appears on stage, press **Dismiss alarm** to continue operating with the red transport badge while restoring the network cable or restarting RC Setlist on the offline machine.
- **DIFFERENT VERSIONS**: the master and slave are on different RC Setlist link protocols. Install the exact same RC Setlist release on both computers.
- **CERTIFICATE CHANGED**: the slave generated a new TLS certificate. In the master's Live panel, **Network** tab, press **Unpair** on that row. On the slave, choose **Slave** again (choose **Master** first if it still shows **Slave**). On the master, press **Make slave** under **Ready to pair**, or type the slave address in **Slave address** and press **Make slave**.
- **`SLAVE DID NOT EXECUTE: <command>` / `Executed late: <command>`**: a command missed its delivery deadline or failed on the slave. Check the link health row and repeat the cue or transport action if needed.
- **Independent** tag beside a computer: that slave runs in **Independent** mode. The master sends it no commands and raises no alerts for it; switch the slave back to **Follow all** or **Follow transport** under **Slave mode** in its Live panel to make it follow again.
- **`SLAVE STILL NOT STOPPED`**: the master stopped or triggered panic while the slave was unreachable for more than `1 s`. The stop command stays queued and executes automatically as soon as the slave reconnects; if the link is physically severed, stop the slave machine directly.
- **Single path only** above the transport of a phone: the phone does not reach one of the slaves straight, or the master. Install that slave's certificate on the phone (QR on the **Certificate** card of the slave's Live panel), check that the phone and the slave are on the same network, and pair a slave paired before 1.3.0 again. Commands still go through the master meanwhile.
- **Main computer unreachable — Play and Stop go straight to the slaves**: the phone lost the master but still reaches at least one slave. Hold **Stop** to stop the slaves; restore the master before jumping again. If only the phone lost the master (its Wi-Fi dropped) and the master still plays, Stop and Play from the phone move only the slaves: stop the master on the computer itself.

## What to include in a bug report

Include OS, Live version/edition, RC Setlist version, browser, exact reproduction
and sanitized logs. Remove controller tokens, certificate material, local paths
and real setlist/lyrics content. See [SUPPORT.md](../SUPPORT.md).
