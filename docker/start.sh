#!/usr/bin/env bash

set -u

engine_pid=''
next_pid=''

stop_services() {
    trap '' TERM INT
    local pid

    for pid in "$engine_pid" "$next_pid"; do
        if [[ -n "$pid" ]]; then
            kill -TERM "$pid" 2>/dev/null || true
        fi
    done
    for pid in "$engine_pid" "$next_pid"; do
        if [[ -n "$pid" ]]; then
            wait "$pid" 2>/dev/null || true
        fi
    done
}

trap 'stop_services; exit 143' TERM
trap 'stop_services; exit 130' INT

export PORT="${PORT:-3000}"
export HOSTNAME=0.0.0.0
export NARRATOR_ENGINE_PORT="${NARRATOR_ENGINE_PORT:-8765}"

/usr/local/bin/python /app/muxa/story_server.py --port "$NARRATOR_ENGINE_PORT" &
engine_pid=$!
/usr/local/bin/node /app/server.js &
next_pid=$!

status=0
if ! kill -0 "$engine_pid" 2>/dev/null; then
    wait "$engine_pid" || status=$?
elif ! kill -0 "$next_pid" 2>/dev/null; then
    wait "$next_pid" || status=$?
else
    wait -n "$engine_pid" "$next_pid" || status=$?
fi
stop_services
printf 'A required service exited with status %s.\n' "$status" >&2
if (( status == 0 )); then
    exit 1
fi
exit "$status"
