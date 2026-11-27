#!/bin/sh
set -eu
HERE="$(cd "$(dirname "$0")" && pwd)"
TOP="$(dirname "$HERE")"
UI_SRC="${1:-none}"
OUT="${2:-$TOP/dist}"
VER="$(cat "$TOP/VERSION")"
PKG=zero-one
STAGE="$(mktemp -d)"
chmod 755 "$STAGE"
APP="$STAGE/usr/share/APPLaunch/apps/zero-one"

mkdir -p "$APP/runtime" "$APP/ui" "$STAGE/usr/share/APPLaunch/applications" "$STAGE/usr/share/APPLaunch/share/images" "$STAGE/lib/systemd/system" "$STAGE/DEBIAN" "$OUT"

cp "$TOP"/runtime/*.js "$APP/runtime/"
if [ "${STORE:-0}" != "1" ]; then
  mkdir -p "$APP/sounds"
  cp "$UI_SRC"/../sound/audio_files/*.wav "$APP/sounds/" 2>/dev/null || true
fi
cp -r "$TOP/runtime/node_modules" "$APP/runtime/"
if [ "${STORE:-0}" = "1" ]; then
  rm -rf "$APP/ui" "$APP/sounds"
  mkdir -p "$APP/splash"
  cp "$HERE"/splash/*.png "$APP/splash/"
else
  cp "$UI_SRC/index.html" "$APP/ui/"
  cp -r "$UI_SRC/js" "$UI_SRC/assets" "$APP/ui/"
  find "$APP/ui" \( -name '*.mp4' -o -name '*.gif' \) -delete
  mkdir -p "$APP/splash"
  cp "$HERE"/splash/*.png "$APP/splash/"
fi
rm -rf "$APP/ui/js/sandbox" "$APP/runtime/node_modules/pngjs/browser.js" "$APP/runtime/node_modules/pngjs/README.md" "$APP/runtime/node_modules/pngjs/CHANGELOG.md"

install -m 755 "$HERE/launch.sh" "$APP/launch.sh"
install -m 755 "$HERE/helper.sh" "$APP/helper.sh"
install -m 644 "$HERE/zero-one.service" "$STAGE/lib/systemd/system/zero-one.service"
install -m 644 "$HERE/zero-one.png" "$STAGE/usr/share/APPLaunch/share/images/zero-one.png"

cat > "$STAGE/usr/share/APPLaunch/applications/zero-one.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Zero-One
Comment=Flipper One UI for CardputerZero
Exec=/usr/share/APPLaunch/apps/zero-one/launch.sh
Icon=share/images/zero-one.png
Terminal=false
StartupNotify=false
EOF

cat > "$STAGE/DEBIAN/control" <<EOF
Package: $PKG
Version: $VER
Architecture: arm64
Maintainer: CyberMeow <AverageCatUser@users.noreply.github.com>
Section: APPLaunch
Priority: optional
Depends: nodejs (>= 18), sudo, systemd, alsa-utils, curl, tar
Recommends: git, mpg123
Description: Zero-One - unofficial Flipper One UI runner for CardputerZero
 Runs the Flipper One interface full screen in place of the stock launcher.
 On first launch it downloads the UI from Flipper Devices' public GitHub.
 Not affiliated with Flipper Devices. Hold ESC for 2 seconds to go back.
EOF

cat > "$STAGE/DEBIAN/postinst" <<'EOF'
#!/bin/sh
set -e
U="$(getent passwd 1000 | cut -d: -f1)"
if [ -n "$U" ] && [ "$U" != "cardputerzero" ]; then
  mkdir -p /etc/systemd/system/zero-one.service.d
  printf '[Service]\nUser=%s\nGroup=%s\nEnvironment=ZO_USER=%s\n' "$U" "$U" "$U" > /etc/systemd/system/zero-one.service.d/user.conf
fi
systemctl daemon-reload || true
exit 0
EOF

cat > "$STAGE/DEBIAN/prerm" <<'EOF'
#!/bin/sh
if systemctl is-active --quiet zero-one.service; then systemctl stop zero-one.service || true; fi
exit 0
EOF

cat > "$STAGE/DEBIAN/postrm" <<'EOF'
#!/bin/sh
if [ "$1" = "purge" ] || [ "$1" = "remove" ]; then rm -rf /etc/systemd/system/zero-one.service.d; fi
systemctl daemon-reload || true
exit 0
EOF

chmod 755 "$STAGE/DEBIAN/postinst" "$STAGE/DEBIAN/prerm" "$STAGE/DEBIAN/postrm"
dpkg-deb --root-owner-group -b "$STAGE" "$OUT/${PKG}_${VER}_arm64.deb"
rm -rf "$STAGE"
echo "$OUT/${PKG}_${VER}_arm64.deb"
