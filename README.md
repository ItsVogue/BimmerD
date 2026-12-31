# Bimmer'D

**Custom instrument cluster themes for BMW iDrive 7.** 17 full-screen designs that replace the stock dials on
the digital cluster, installed like any other app from the MGU Store. Free and open source under the [MIT licence](LICENSE).

![Bimmer'D themes](screenshots/hero.jpg)

| | |
|---|---|
| **What it is** | 17 cluster themes drawn at the panel's full 1920x720. Each shows more in Sport and more again in Sport Plus. |
| **Which cars** | BMWs with iDrive 7 (the MGU head unit: G20 3 Series, G05 X5, G29 Z4 and others of those years) that are already unlocked and have the MGU Store. |
| **How to install** | In the MGU Store add the source `ItsVogue/Bimmerd`, install Bimmer'D, open it parked and pick a theme. |
| **If something goes wrong** | Settings > Send report shows a short code and a QR code that opens a filled-in report here. |

The themes: M Sport, Vector, Hexcore, Converge, Redline, Paddock, Circuit, Livery, Pitwall, Apex, Meridian, Horizon, Strata, Vanta, Tourer, Retro, Nocturne.

**Beta.** Early versions have run on one car (a 2021 M340i); each new version is checked on a PC simulator before
it is published, not on a car. Try it parked first.

## What you need

- A BMW with iDrive 7 (MGU head unit) that already has the MGU Store on it.
- cluster-render 0.8.19 or newer, installed from the MGU Store.

This app does not unlock a head unit and does not change the car's software. It is an ordinary Store app.

## Install

1. On the car, open the MGU Store and go to its sources.
2. Add this repository as a source: `ItsVogue/Bimmerd`.
3. Find Bimmer'D in the Store's list and install it.
4. With the car parked, open Bimmer'D from Apps and pick a theme.

To remove it, set the theme to Off, then uninstall it in the Store.

This repository is generated (tools/package.py in the app's development folder): do not edit it by hand.

## On the centre screen

The app's own page: every theme with its picture. Press a theme once to see it on the page, press it again (or
Show on cluster) to put it on the instrument cluster; Off is BMW's own cluster. The controller works too: turn,
press, press again. Settings on the
same page opens the rest: units (Auto follows the car's own), the clock, start with the car, the start-up sweep, and which of BMW's own displays a theme should leave room for (map, warnings and messages,
service menu, lists and assist view). BMW's map is kept by three themes only: Horizon, Retro and Nocturne.
The others always cover it. A fresh install starts Off, so nothing changes on the cluster until a theme
is chosen.

Only one app can redraw the cluster at a time: set other cluster theme apps to Off first.

## The themes

Pictures from the PC simulator, each in Sport Plus. BMW's own strip along the bottom of the panel is left out.

### M Sport

![M Sport](screenshots/mperf.jpg)

### Vector

![Vector](screenshots/vector.jpg)

### Hexcore

![Hexcore](screenshots/hexcore.jpg)

### Converge

![Converge](screenshots/converge.jpg)

### Redline

![Redline](screenshots/redline.jpg)

### Paddock

![Paddock](screenshots/paddock.jpg)

### Circuit

![Circuit](screenshots/circuit.jpg)

### Livery

![Livery](screenshots/livery.jpg)

### Pitwall

![Pitwall](screenshots/pitwall.jpg)

### Apex

![Apex](screenshots/apex.jpg)

### Meridian

![Meridian](screenshots/meridian.jpg)

### Horizon

![Horizon](screenshots/horizon.jpg)

### Strata

![Strata](screenshots/strata.jpg)

### Vanta

![Vanta](screenshots/vanta.jpg)

### Tourer

![Tourer](screenshots/tourer.jpg)

### Retro

![Retro](screenshots/retro.jpg)

### Nocturne

![Nocturne](screenshots/nocturne.jpg)

## Safety

- A theme goes up only once the choice, the car's state and the connection have held steady for a moment.
- If the cluster restarts while a theme is up, the theme comes down, nothing is sent for a minute and that theme
  is locked for ten minutes. A theme that was up twice running when the app stopped is locked until another
  is chosen.
- The Store's Stop all takes the theme off the cluster.
- Nothing is drawn while the car is off or switching on or off.
- Off removes everything the app drew.

## If something goes wrong

The app keeps a short record of what it saw on the cluster: themes up and down, cluster restarts, refusals and
locks, with speed, revs and drive mode at that moment. No VIN and no position.

**Settings > Send report** shows it as one short code, for example `BD013 C2-CIR-P2`. Type that line into a
message, a post or the [report form](../../issues/new?template=report.yml): it is enough to tell what happened.
The same page has one square code for a phone camera, which opens the report form with the code and the detail
already filled in (a free GitHub account is needed). Nothing is sent from the car; no cable or SSH needed.

The record covers your last three drives, power on to off; older drives drop out, so an old fault does not stay
in the code for ever. For the whole of it, plug a USB stick into the car and press **Save to USB** on the same
page: it writes one text file to the stick's `BimmerD` folder with all three drives line by line and the ends of
the app's logs. Attach that file to your report.

**Bottom edge cover (trial).** The bottoms of BMW's own dial frames can show as thin lines just under a theme.
Settings > Bottom edge cover paints black over that strip, 8 pixels at a time. Raise it until the lines are gone and
stop there: BMW's gear letter and bottom bar sit just below, and covering them may make the cluster draw black
boxes. Off removes the cover.

Reading a code: `BD013` is the app version (0.1.3) and `OK` means no trouble. Each part after it is one kind of
trouble on one theme, `C2-CIR-P2`:

| Part | Meaning |
|---|---|
| `C` | What happened: `C` cluster restarted with the theme up, `L` theme locked after restarts, `R` cluster refused part of the theme, `B` theme could not be built, `D` theme failed while drawing, `Q` display service shut the app out, `E` other error |
| `2` | How many times (9 means nine or more) |
| `CIR` | The theme's first three letters (Circuit) |
| `P` | Drive mode the last time: `C` Comfort, `S` Sport, `P` Sport Plus, `E` Eco Pro |
| `2` | Speed the last time: `0` standing, `1` under 50 km/h, `2` 50 to 100, `3` 100 to 150, `4` over 150 |

## Not yet confirmed on a car

- Version 0.1.0 ran on one car (2021 M340i): themes drew, the gear did not show and the cluster restarted
  after many theme changes. Versions since then are the answer to that and have not been on a car yet.
- Readings come from the car's signal service; a reading the car does not provide shows dashes.
- MHD-tuned cars: "MHD map check" in Settings asks the engine computer for its software version and, on two
  known software versions only, one byte holding the active map. Two reads, nothing written. One car
  (software 0800005D55) answered "map 1" while on map 1; whether the byte follows a map change is not confirmed.
  "MHD map in Sport modes" (off until you switch it on) repeats that read every 30 seconds while a theme is up
  in Sport or Sport Plus and shows the map on the theme. The automatic read has not run on a car yet.
- "Oil pressure and AFR from the engine computer" (off until you switch it on; G series B38 / B48 / B58 petrol
  engines): in Sport and Sport Plus the tile that used to time 0-60 shows oil pressure and the top speed tile
  shows the air-fuel ratio (lambda x 14.7), each read about once a second with read-only identifiers. Left off,
  those tiles show engine power and top speed. With it on, hard pulls (2500 rpm and up) also write ignition
  angle and pedal to the app's log, read the same way; nothing shows them. Not run on a car yet.
- Fuel percentage assumes a 59 litre tank (BMW 3 Series G20).
- Units "Auto" reads the car's own unit settings; until the car reports them it shows mph, °F and psi.
- Clock "Auto" is 24-hour: the car's own 12 / 24 hour choice is not readable yet.

## Credits

Bimmer'D is under the [MIT licence](LICENSE). The parts by others that it ships, and their licences, are listed in
[apps/bimmerd/NOTICE](apps/bimmerd/NOTICE). Not affiliated with or endorsed by BMW AG. BMW and iDrive are trademarks of BMW AG.
