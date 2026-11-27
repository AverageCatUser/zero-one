#!/bin/sh
U="${ZO_USER:-cardputerzero}"
case "$1" in
  pre)
    systemctl --user -M "$U@" stop APPLaunch.service >/dev/null 2>&1
    for b in /sys/class/backlight/*/brightness; do
      [ -f "$b" ] && chgrp video "$b" 2>/dev/null && chmod g+w "$b" 2>/dev/null
    done
    for v in /sys/class/vtconsole/vtcon*; do
      [ -f "$v/bind" ] && grep -qi "frame buffer" "$v/name" 2>/dev/null && echo 0 > "$v/bind"
    done
    ;;
  post)
    systemctl start --no-block lightdm.service
    systemctl --user -M "$U@" start --no-block APPLaunch.service >/dev/null 2>&1
    ;;
esac
exit 0
