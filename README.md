# Zero-One

Unofficial Flipper One UI runner for the M5Stack CardputerZero. A CyberMeow Experiment.
Not affiliated with or endorsed by Flipper Devices.

Zero-One shows up as an app in the stock launcher (APPLaunch). Opening it stops the
stock desktop (lightdm/labwc + APPLaunch) and runs the Flipper One interface straight on
the 320x170 screen. To go back, pick **M5Stack UI** in Menu → Boot Menu, or hold ESC for 2 seconds.

## Install

```
scp zero-one_0.5.0_arm64.deb cardputerzero@cardputerzero.local:~
ssh cardputerzero@cardputerzero.local
sudo apt install ./zero-one_0.5.0_arm64.deb
systemctl --user restart APPLaunch.service
```

## Keys

| Zero key | Flipper One |
|---|---|
| F / Z / X / C (or Fn + them) | Up / Left / Down / Right |
| OK | OK |
| ESC | Back (hold 2 s = back to stock UI) |
| TAB | App switcher |
| DEL | Back |
| Fn+1 … Fn+5 | Soft keys: Esc, Edit, Power, Del, Run |
| Space | PTT |
| Fn+6 (F6) | Toggle full-screen stretch / pixel-perfect |
| Fn+7 (F7) | Cycle screen color: orange / white / green |

## What works with no Caps

- Status bar: battery %, charging, Wi-Fi signal, Ethernet
- Network: Wi-Fi on/off, scan, connect (with password), saved networks, disconnect, forget,
  hidden networks; Ethernet details; routing; airplane mode
- Settings: Battery info, Disk info, Reboot
- Sound: play test sounds (speaker or headphones), volume, audio devices
- Voice recorder: live mic meter, record/pause/stop to WAV, file list, play/seek, rename, delete
  (files go to `~/Zero-One/recordings`)
- Internet radio (installs `mpg123` on first use, needs Wi-Fi)
- Screen backlight: brightness, screen off/on, auto-off timer
- Boot Menu: Zero-One / M5Stack UI
- On-screen keyboard, screen test, all the UI demos

Not available without extra hardware: 5G modem, SDR, walkie-talkie radio, HDMI/TV box,
DisplayPort desktop mode, haptics, touchpad, MCU LEDs.

## How it works

- `runtime/` runs the unmodified Flipper One UI JavaScript in Node with a small
  software Canvas2D, a fake DOM, and a local API that answers the UI's `/api/*` calls
  from Zero hardware (bq27220 battery, NetworkManager, df).
- Frames go to `/dev/fb0` as RGB565. The 256x144 UI is stretched to fill 320x170 with area filtering
  and tinted like Flipper One's orange backlit LCD. Settings save to `~/.config/zero-one/display.json`.
- Keys come from the tca8418 keyboard on `/dev/input/event*`.
- `zero-one.service` conflicts with `lightdm.service`, so starting one stops the other.
  Whenever Zero-One exits (ESC hold, crash, or stop), `helper.sh post` starts lightdm
  again, so you never end up on a black screen.

## Manual control

```
sudo systemctl start zero-one      # switch to Zero-One
sudo systemctl start lightdm       # back to stock
journalctl -u zero-one -n 50       # logs
```

## Uninstall

```
sudo apt remove zero-one
```

## Build

```
cd runtime && npm install
sh packaging/build-deb.sh /path/to/flipperone-testing/fake-flipctl2
```

The UI itself comes from flipperdevices/flipperone-testing (`fake-flipctl2`), which has
no open-source license. This repo and the store package contain none of Flipper's files:
on first launch Zero-One downloads that UI (pinned to a tested commit) straight from
Flipper's GitHub into `~/.local/share/zero-one` on the device.

Store build (no Flipper files): `STORE=1 sh packaging/build-deb.sh`
Personal build (bundles the UI from a local checkout):
`sh packaging/build-deb.sh /path/to/flipperone-testing/fake-flipctl2`
