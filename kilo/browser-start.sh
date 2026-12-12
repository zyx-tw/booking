#!/bin/bash
# Start kilo's shared real Chrome (kilo-browser) once, wait for CDP, and re-arm its
# 15-minute idle stop. The same steps as the zyx web tools, so both share one browser.
set -e
export XDG_RUNTIME_DIR=/run/user/$(id -u)
unit=kilo-browser
port=9377
profile=$HOME/.local/share/kilo-browser/profile
if ! systemctl --user is-active -q $unit; then
  systemd-run --user --unit $unit --collect xvfb-run -a google-chrome \
    --user-data-dir="$profile" --remote-debugging-address=127.0.0.1 \
    --remote-debugging-port=$port --no-first-run --no-default-browser-check \
    --window-size=1280,900 about:blank >/dev/null 2>&1
fi
ok=0
for i in $(seq 40); do
  if curl -s -m 1 127.0.0.1:$port/json/version >/dev/null; then ok=1; break; fi
  sleep 0.5
done
systemctl --user stop $unit-idle.timer >/dev/null 2>&1 || true
systemd-run --user --unit $unit-idle --collect --on-active=900 \
  systemctl --user stop $unit >/dev/null 2>&1 || true
[ $ok = 1 ]
