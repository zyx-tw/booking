#!/usr/bin/env bash
# Installs or updates booking on kilo: a clean checkout of origin/main in ~/.local/opt/booking,
# its unit, a token in ~/.config/booking/env (made once) and the MCP server at user scope.
set -euo pipefail
export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
repo=${BOOKING_REPO:-https://github.com/zyx-tw/booking.git}
dir=$HOME/.local/opt/booking
if [ -d "$dir/.git" ]; then
  git -C "$dir" fetch -q origin main && git -C "$dir" reset -q --hard origin/main
else
  git clone -q "$repo" "$dir"
fi
(cd "$dir" && npm ci --omit=dev --silent)
conf=$HOME/.config/booking
install -d -m 700 "$conf" "$HOME/.local/share/booking"
if [ ! -f "$conf/env" ]; then
  umask 077
  printf 'BOOKING_TOKEN=%s\nBOOKING_PORT=3290\n' "$(openssl rand -hex 32)" >"$conf/env"
fi
sed -i "/^BOOKING_VERSION=/d" "$conf/env"
echo "BOOKING_VERSION=$(git -C "$dir" rev-parse --short HEAD)" >>"$conf/env"
mkdir -p "$HOME/.config/systemd/user"
cp "$dir/kilo/booking.service" "$HOME/.config/systemd/user/"
systemctl --user daemon-reload
systemctl --user enable -q booking.service
systemctl --user restart booking.service
# The MCP server for Claude Code sessions on kilo (home included).
if command -v claude >/dev/null; then
  . "$conf/env"
  claude mcp remove -s user booking >/dev/null 2>&1 || true
  claude mcp add -s user --transport http booking "http://127.0.0.1:${BOOKING_PORT}/mcp" --header "Authorization: Bearer ${BOOKING_TOKEN}" >/dev/null
fi
echo "installed $(git -C "$dir" rev-parse --short HEAD)"
