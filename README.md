# Bimmer'D

13 instrument cluster themes for BMW iDrive 7 (MGU): M Sport, Paddock, Circuit, Livery, Pitwall, Apex, Meridian, Horizon, Strata, Vanta, Tourer, Retro, Nocturne.
Drawn at the panel's full 1920x720, each showing more in Sport and more again in Sport Plus.

**Beta: this version has been tested on a PC simulator only and has not yet run on a car.** Try it
parked first.

## What you need

- A BMW with iDrive 7 (MGU head unit) that already has the MGU Store on it.
- cluster-render 0.8.11 or newer, installed from the MGU Store.

This app does not unlock a head unit and does not change the car's software. It is an ordinary Store app.

## Install

1. On the car, open the MGU Store and go to its sources.
2. Add this repository as a source: `OWNER/REPO` (the two names in this page's address).
3. Find Bimmer'D in the Store's list and install it.
4. With the car parked, open Bimmer'D from Apps and pick a theme.

To remove it, set the theme to Off, then uninstall it in the Store.

This repository is generated (tools/package.py in the app's development folder): do not edit it by hand.

## On the centre screen

The app's own page: every theme with its picture, tap one to show it (Off is BMW's own cluster). Settings on the
same page opens the rest: units (Auto follows the car's own), the clock, start with the car, the start-up sweep, and which of BMW's own displays a theme should leave room for (map, warnings and messages,
service menu, lists and assist view). BMW's map is kept by three themes only: Horizon, Retro and Nocturne.
The other ten always cover it. A fresh install starts Off, so nothing changes on the cluster until a theme
is chosen.

Only one app can redraw the cluster at a time: set other cluster theme apps to Off first.

## Safety

- A theme that was up when the app or the cluster stopped is locked at the next start, and nothing is drawn
  until another theme is chosen.
- Nothing is drawn while the car is off or switching on or off.
- Off removes everything the app drew.

## Not yet confirmed on a car

- Readings come from the car's signal service; a reading the car does not provide shows 0.
- Fuel percentage assumes a 59 litre tank (BMW 3 Series G20).
- Units "Auto" reads the car's own unit settings; until the car reports them it shows mph, °F and psi.
- Clock "Auto" is 24-hour: the car's own 12 / 24 hour choice is not readable yet.
- The four "BMW ..." rows are saved and passed to the themes, but no theme changes its picture for them yet.

## Credits

See apps/bimmerd/NOTICE. Not affiliated with or endorsed by BMW AG. BMW and iDrive are trademarks of BMW AG.
