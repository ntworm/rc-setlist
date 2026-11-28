# RC Setlist 1.4.0 release notes

**Release date:** 2026-11-28
**Supported version line:** `1.4.x`
**Also available in Portuguese:** [`pt-BR/NOTAS-DA-VERSAO-1.4.0.md`](pt-BR/NOTAS-DA-VERSAO-1.4.0.md)

Windows is the validated platform; macOS is experimental. This release gives
the controller phone a second path to the slaves, so a show with one master and
two or three slaves keeps going when one link is weak, and keeps **Stop** when
the master itself drops. The [user guide](USER-GUIDE.md) describes the two
paths, and [troubleshooting](TROUBLESHOOTING.md) says what to do when the phone
shows **Single path only**.

## New features

- **The phone's second path.** A controller phone on the master opens one connection straight to each paired slave, next to the master relay. Each play, stop or jump the phone sends goes to the master, which relays it to the slaves as before; the master then hands the phone the same command, and the phone repeats it to each slave with the same id. A slave that hears a command over both paths runs it once.
- **Dual path / Single path only.** A badge above the transport says whether the master and every following slave answer the phone straight. **Single path only** means commands still go through the master; nothing breaks.
- **Stop and Play without the master.** If the master drops in the middle of a show, Stage Control keeps **Stop** and **Play** for the slaves the phone still reaches, without the connection overlay, and says "Main computer unreachable — Play and Stop go straight to the slaves". Jumps wait for the master, because only the master knows where a song lands on each slave. A slave the phone cannot reach shows `SLAVE STILL NOT STOPPED` at once, and one that does not confirm a direct Stop within `1.5 s` shows it too; a Stop is never sent to a slave later.
- **Direct confirmations.** A slave's direct confirmation shows **Executed** on that computer's tick and clears a later master alert for the same command.
- **Pairing with a click.** Each computer chooses its own role in the **Second computer** card: **Master**, the default, or **Slave**. The choice is saved. A computer in Slave mode appears on the master under **Ready to pair** with a **Make slave** button, and one click pairs it: no code, nothing to confirm on the slave. Once paired, the slave refuses every claim until the pairing is undone on the slave. A slave that undoes its pairing, with **Unpair** or by choosing **Master**, replaces the credentials its master was given, so the old master is disconnected and cannot come back. Anyone on the same network can claim a computer in Slave mode that is not paired yet, so on a shared network pair with the code, which still works as before.

## What the direct path needs

- A pairing made with RC Setlist 1.3.0 or later. A slave paired with an older version stays on the master path alone: unpair it and pair it again.
- The slave's certificate on the phone. Each computer has its own certificate: scan the QR on the **Certificate** card of each slave's Live panel with the phone, as you did for the master.
- The phone and the slaves on the same local network.

A slave in **Independent** gets nothing from the phone, the same as from the
master. A read-only page never opens the direct path.

## Upgrading

Nothing to migrate; the data folder and the pairings stay. Live refuses to
install over an existing extension folder: remove RC Setlist in Live's
extension settings first, then open the `.ablx`. Install 1.4.0 on the master
and on every slave. The link protocol did not change, so a 1.3.0 slave still
follows a 1.4.0 master, but run the same version on every computer. The RC
Bridge Remote Script did not change, so you do not need to reinstall it.
Pairing with a click needs 1.4.0 on both computers; an older slave pairs with
the code.
