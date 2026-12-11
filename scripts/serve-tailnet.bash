# Adapted from the Air Hockey project (scripts/serve-tailnet.bash, MIT
# License, Copyright (c) 2026 Peter Marreck), by the same author.
#
# Run one built Wasmac site as a systemd user service and publish it to
# this machine's tailnet over HTTPS. Tailscale supplies the certificate for the
# machine's tailnet name, so phones on the tailnet trust the origin and the PWA
# can install and cache itself. Open it by that full name: Tailscale has no
# certificate for the short machine name or the bare IP address.
#
# Usage: wasmac-serve-tailnet SITE [DISKS]
#        wasmac-serve-tailnet --stop
#        wasmac-serve-tailnet --help
#
# SITE is a built site (nix build .#site). DISKS, a folder of the owner's own
# disk images, is offered to the page under "On this server", so a phone on
# the tailnet can copy one onto itself (see scripts/static-server.mjs).
#
# The server listens on 127.0.0.1 and Tailscale serves the same port number on
# the tailnet. Funnel can only open ports 443, 8443 and 10000, and this script
# refuses those, so the site cannot reach the public Internet by accident.
#
# Other services may use the same port-for-port proxy layout, so a serve entry
# that looks like ours proves nothing. The script records the port it
# published in a state file and changes or removes a serve entry only when
# that record names it.
#
# tailscale, systemctl and systemd-run come from the host on purpose: they
# must match the daemons already running there.

usage='usage: wasmac-serve-tailnet SITE [DISKS] | --stop | --help'
port=${WASMAC_TAILNET_PORT:-9091}
unit=wasmac-tailnet
local_url="http://127.0.0.1:$port"
state_dir=${XDG_STATE_HOME:-$HOME/.local/state}/wasmac
state=$state_dir/tailnet-port

# Check the arguments before calling anything on the machine.
case $# in
  1|2) ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
case $1 in
  -h|--help) [ $# = 1 ] || { echo "$usage" >&2; exit 2; }; echo "$usage"; exit 0 ;;
  --stop) [ $# = 1 ] || { echo "$usage" >&2; exit 2; } ;;
  -*) echo "Unknown option $1. $usage" >&2; exit 2 ;;
  *) if [ ! -f "$1/index.html" ] || [ ! -f "$1/executor.wasm" ]; then
       echo "$1 is not a built Wasmac site. $usage" >&2; exit 2
     fi ;;
esac
disks=
if [ $# = 2 ]; then
  if [ ! -d "$2" ]; then
    echo "$2 is not a folder of disk images. $usage" >&2; exit 2
  fi
  # The service runs elsewhere, so it gets the absolute path.
  disks=$(CDPATH='' cd -- "$2" && pwd -P)
fi

case $port in
  443|8443|10000)
    echo "Port $port can be opened to the Internet by Funnel. Choose another WASMAC_TAILNET_PORT." >&2
    exit 2 ;;
  ''|*[!0-9]*)
    echo "WASMAC_TAILNET_PORT must be a port number." >&2
    exit 2 ;;
esac

recorded=
if [ -f "$state" ]; then recorded=$(cat "$state"); fi
config=$(tailscale serve status --json)
claimed=$(jq --arg p "$port" '.TCP // {} | has($p)' <<<"$config")
matches=$(jq --arg p "$port" --arg ours "$local_url" '
  [.Web // {} | to_entries[] | select(.key | endswith(":" + $p)) | .value.Handlers]
    == [{"/": {"Proxy": $ours}}]' <<<"$config")

refuse() {
  echo "$1" >&2
  jq --arg p "$port" '{tcp: .TCP[$p], web: (.Web // {} | with_entries(select(.key | endswith(":" + $p))))}' <<<"$config" >&2
  exit 1
}
if [ "$claimed" = true ] && { [ "$recorded" != "$port" ] || [ "$matches" != true ]; }; then
  refuse "Tailscale already serves port $port for something this script did not set up. Leaving it alone:"
fi
if [ -n "$recorded" ] && [ "$recorded" != "$port" ]; then
  echo "Wasmac is recorded as published on port $recorded. Run with WASMAC_TAILNET_PORT=$recorded --stop first." >&2
  exit 1
fi

stop_unit() {
  if systemctl --user --quiet is-active "$unit"; then
    echo "Stopping the running $unit service:"
    systemctl --user show "$unit" --no-pager -p MainPID -p ExecMainStartTimestamp -p ExecStart
    systemctl --user stop "$unit"
  fi
  systemctl --user reset-failed "$unit" 2>/dev/null || true
}

if [ "$1" = --stop ]; then
  # Reaching here with a claimed port means the record names it and it matches.
  if [ "$claimed" = true ]; then tailscale serve --https="$port" off; fi
  stop_unit
  rm -f -- "$state"
  exit 0
fi

site=$1
name=$(tailscale status --json | jq -er '.Self.DNSName | rtrimstr(".")')
origin="https://$name:$port"

stop_unit
environment=(--setenv=WASMAC_HOST=127.0.0.1 --setenv=WASMAC_PORT="$port")
if [ -n "$disks" ]; then environment+=(--setenv=WASMAC_DISKS="$disks"); fi
systemd-run --user --unit="$unit" --description='Wasmac on the tailnet' \
  "${environment[@]}" "${server:?}" "$site"

# Wait up to ten seconds for the server to accept requests.
ready=false
for _ in $(seq 50); do
  if curl -fsS -o /dev/null "$local_url/" 2>/dev/null; then ready=true; break; fi
  sleep 0.2
done
if [ "$ready" != true ]; then
  echo "The server did not start. Recent log:" >&2
  journalctl --user -u "$unit" -n 20 --no-pager >&2 || true
  exit 1
fi

mkdir -p "$state_dir"
printf '%s\n' "$port" > "$state"
tailscale serve --bg --https="$port" "$local_url" >/dev/null
# Verify through the tailnet name with certificate checking on.
curl -fsS -o /dev/null "$origin/"
echo "Serving $site"
if [ -n "$disks" ]; then echo "Offering the disks in $disks"; fi
echo "$origin"
