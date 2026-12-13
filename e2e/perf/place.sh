#!/bin/sh
# Puts the window of a process we started on workspace 4 (monitor DP-5), floating at a fixed size,
# without taking focus, as soon as it appears. Touches only windows of the given pids.
#   e2e/perf/place.sh <pid> [pid...]      (run it right after starting the app, in the background)
# Uses Hyprland's Lua dispatch (`hyprctl dispatch`), always with an address: target.
for pid in "$@"; do
  for _ in $(seq 1 400); do
    addr=$(hyprctl clients -j | python3 -c "import json,sys
for c in json.load(sys.stdin):
    if c['pid']==$pid: print(c['address']); break")
    [ -n "$addr" ] && break
    sleep 0.05
  done
  [ -z "$addr" ] && { echo "no window for pid $pid" >&2; continue; }
  w="address:$addr"
  hyprctl dispatch "hl.dsp.window.move({ workspace = \"4\", follow = false, window = \"$w\" })" >/dev/null
  hyprctl dispatch "hl.dsp.window.float({ action = \"enable\", window = \"$w\" })" >/dev/null
  hyprctl dispatch "hl.dsp.window.resize({ x = 1000, y = 700, exact = true, window = \"$w\" })" >/dev/null
  hyprctl dispatch "hl.dsp.window.move({ x = 2660, y = 180, window = \"$w\" })" >/dev/null
  echo "placed pid $pid ($addr) on workspace 4"
done
