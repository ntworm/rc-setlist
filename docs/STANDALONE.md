# The RC Setlist app

The RC Setlist app is the setlist of Ableton Live in a window of its own. It
runs beside Live on Windows and the Mac, talks to Live through the RC Bridge,
and serves the same phone pages as the extension.

## Install

**Windows.** Run `RC-Setlist-Setup-1.4.0.exe`. The installer shows the
license agreement, lets you choose the folder and opens the app at the end.

**Mac.** Unzip `RC-Setlist-Mac-arm64.zip` (Apple silicon) or
`RC-Setlist-Mac-x64.zip` (Intel) and drag **RC Setlist** to Applications.

## Set Live up

Once the app is activated, it asks whether to set Live up now:

1. **Install the RC Bridge.** The app copies its RC Bridge into Live's User
   Library.
2. **Choose it in Live.** Open Live (or restart it), go to
   Settings > Tempo & MIDI and choose **RCBridge** as a Control Surface,
   with Input and Output on None. The app watches and says when Live answers.
3. **Allow the network.** If Windows or the Mac asks whether RC Setlist may
   use the network, allow it on private networks: the phones and the other
   computers reach the app through it.

The setup can run again from Settings > Set up Live.

## Mark the songs

Each song is a locator in the Arrangement. A section is `SONG > SECTION` or
`> SECTION`. Tags in a locator name change how it plays: `[loop]`,
`[loop 2x]`, `[stop]`, `[skip]`, `[click]`, `[click off]`, `[bpm 120]`.

## The tabs

- **Show** plays the set. Tap a song or a section to jump; the jump waits for
  the quantization in the box. Play answers at once; Stop and the other
  transport buttons ask for a hold. The lock freezes the panel. The pencil
  turns editing on: drag a song by its grip to reorder, double-click to edit
  its name, colour, tempo, click, loop, notes and lyrics.
- **Setlists** chooses, creates, renames and restores setlists, and imports a
  `.rcsetlist` package or the master's setlist.
- **Settings** has the RC Bridge in Live, the options (tempo on jump, Ableton
  Link, Start/Stop sync, language), the MIDI and keyboard shortcuts, the
  license, help, logs and about.
- **Network** has the server of this computer, the phone QR codes, the
  computers (one master and its slaves, and how each slave follows: everything,
  the transport only, or independent), the address and the certificate.

## License

The first time it opens, the app asks for a key: the one from your Gumroad
receipt, or a free trial key from the trial page. Press **Activate**: the key
works on one computer, and offline after activation. To move it to another
computer, press **Deactivate on this computer** in Settings > License and
write to the support address shown there, which frees the key for the new
computer. A free trial key runs the app for the days shown.

## Updates

When a new version is out, the app says so and shows it in Settings. Download
it again from the link in your Gumroad receipt, or from your Gumroad library,
and install it over the old one: setlists, license and settings stay.

## When something does not work

- **The app says there is no connection to Live.** Check that RCBridge is the
  Control Surface in Live's settings, or run Settings > Set up Live again.
- **Link Start/Stop does nothing.** Install the RC Bridge again from
  Settings and restart Live: Start/Stop needs RC Bridge 1.1.0.
- **The phone does not open the page.** The phone must be on the same network,
  and the app must be allowed on private networks. Install the certificate once
  per phone from Network.
- **Logs.** Settings > Logs shows the last lines and the file.
- **Report a problem.** Settings > Report a problem shows everything the
  report carries (versions, system, Live state, the set shape without names,
  recent commands, drops, slowdowns, setting warnings, errors and the last log
  lines, without your user name) and sends it privately to the developer.
  After one yes, failures can also be sent on their own; turn it off in
  Settings > Options. Without internet, press Copy and e-mail it to support.
