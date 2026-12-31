#!/usr/bin/env bash
# Installs (or removes) the gauge-web BeamNG mod into a BeamNG.drive user
# folder as mods/unpacked/gaugeweb. Run with --help for options.
set -euo pipefail

MOD_NAME="gaugeweb"
STEAM_APP_ID="284160"
DEFAULT_HOST="127.0.0.1"
DEFAULT_PORT="4445"
# The files that send, each with its own TARGET_HOST and TARGET_PORT lines
SENDER_FILES=("lua/vehicle/protocols/gaugeweb.lua" "lua/ge/extensions/gaugewebNav.lua")

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
mod_src="$repo_root/mods/$MOD_NAME"

usage() {
  cat <<EOF
Usage: scripts/install-mod.sh [options]

Copies the gauge-web mod to <BeamNG user folder>/mods/unpacked/$MOD_NAME,
replacing an earlier install of this mod. Nothing else is touched.

Options:
  --user-dir <path>  BeamNG.drive user folder (default: search common places)
  --host <addr>      where the mod sends packets (default $DEFAULT_HOST)
  --port <n>         UDP port to send to; must match gauge-web's --mod-port
                     (default $DEFAULT_PORT)
  --uninstall        remove the mod instead of installing it
  --dry-run          only print what would be done
  -h, --help         show this help

The user folder is the one the game launcher opens with "Manage User Folder".
EOF
}

die() {
  echo "error: $*" >&2
  exit 1
}

user_dir=""
host="$DEFAULT_HOST"
port="$DEFAULT_PORT"
uninstall=0
dry_run=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --user-dir) [[ $# -ge 2 ]] || die "--user-dir needs a path"; user_dir="$2"; shift 2 ;;
    --host) [[ $# -ge 2 ]] || die "--host needs an address"; host="$2"; shift 2 ;;
    --port) [[ $# -ge 2 ]] || die "--port needs a number"; port="$2"; shift 2 ;;
    --uninstall) uninstall=1; shift ;;
    --dry-run) dry_run=1; shift ;;
    -h | --help) usage; exit 0 ;;
    *) usage >&2; die "unknown option: $1" ;;
  esac
done

valid_host() {
  local h="$1" octet
  [[ ${#h} -ge 1 && ${#h} -le 253 ]] || return 1
  [[ "$h" =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]] || return 1
  [[ "$h" != *..* ]] || return 1
  if [[ "$h" =~ ^[0-9.]+$ ]]; then
    [[ "$h" =~ ^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$ ]] || return 1
    IFS=. read -r -a octets <<<"$h"
    for octet in "${octets[@]}"; do
      ((10#$octet <= 255)) || return 1
    done
  fi
  return 0
}

valid_host "$host" || die "invalid --host '$host' (expected an IPv4 address or host name)"
if ! [[ "$port" =~ ^[0-9]{1,5}$ ]] || ((10#$port < 1 || 10#$port > 65535)); then
  die "invalid --port '$port' (expected 1-65535)"
fi
port=$((10#$port))

# --- user folder detection ---------------------------------------------------

# Prints the user folder inside a BeamNG base folder: "current" if present,
# else the highest version-numbered subfolder, else the folder itself.
pick_in_base() {
  local base="$1" best="" d name
  if [[ -d "$base/current" ]]; then
    echo "$base/current"
    return
  fi
  for d in "$base"/*/; do
    [[ -d "$d" ]] || continue
    name="$(basename "$d")"
    [[ "$name" =~ ^[0-9]+(\.[0-9]+)+$ ]] || continue
    if [[ -z "$best" ]] || [[ "$(printf '%s\n%s\n' "$best" "$name" | sort -V | tail -n 1)" == "$name" ]]; then
      best="$name"
    fi
  done
  if [[ -n "$best" ]]; then
    echo "$base/$best"
  else
    echo "$base"
  fi
}

# Steam library folders: the Steam roots plus extra libraries listed in
# steamapps/libraryfolders.vdf.
steam_libraries() {
  local root vdf line lib
  for root in "$HOME/.local/share/Steam" "$HOME/.steam/steam" "$HOME/.var/app/com.valvesoftware.Steam/.local/share/Steam"; do
    [[ -d "$root" ]] || continue
    echo "$root"
    vdf="$root/steamapps/libraryfolders.vdf"
    [[ -f "$vdf" ]] || continue
    while IFS= read -r line; do
      if [[ "$line" =~ ^[[:space:]]*\"path\"[[:space:]]+\"(.*)\"[[:space:]]*$ ]]; then
        lib="${BASH_REMATCH[1]//\\\\/\\}"
        [[ -d "$lib" ]] && echo "$lib"
      fi
    done <"$vdf"
  done
}

# The location is decided inside the game, so these are educated guesses:
# the native Linux build under XDG data, and the Windows build under Proton.
candidate_bases() {
  local data="${XDG_DATA_HOME:-$HOME/.local/share}" lib local_app
  echo "$data/BeamNG.drive"
  echo "$data/BeamNG/BeamNG.drive"
  while IFS= read -r lib; do
    local_app="$lib/steamapps/compatdata/$STEAM_APP_ID/pfx/drive_c/users/steamuser/AppData/Local"
    echo "$local_app/BeamNG.drive"
    echo "$local_app/BeamNG/BeamNG.drive"
  done < <(steam_libraries)
}

detect_user_dirs() {
  local base dir real
  declare -A seen=()
  while IFS= read -r base; do
    [[ -d "$base" ]] || continue
    dir="$(pick_in_base "$base")"
    real="$(cd "$dir" && pwd -P)"
    [[ -z "${seen[$real]:-}" ]] || continue
    seen[$real]=1
    echo "$dir"
  done < <(candidate_bases)
}

if [[ -z "$user_dir" ]]; then
  mapfile -t found < <(detect_user_dirs)
  if [[ ${#found[@]} -eq 0 ]]; then
    cat >&2 <<EOF
error: no BeamNG.drive user folder found.

Looked for the native Linux build under \${XDG_DATA_HOME:-~/.local/share}
and for the Windows build under Steam/Proton (app $STEAM_APP_ID) in all Steam
libraries. Open the game launcher, choose "Manage User Folder" to see where
yours is, and pass it with --user-dir <path>.
EOF
    exit 1
  fi
  if [[ ${#found[@]} -gt 1 ]]; then
    echo "error: found several BeamNG.drive user folders:" >&2
    printf '  %s\n' "${found[@]}" >&2
    echo "Choose one with --user-dir <path> (the game launcher's \"Manage User Folder\" shows which is in use)." >&2
    exit 1
  fi
  user_dir="${found[0]}"
  echo "Using BeamNG.drive user folder: $user_dir"
else
  [[ -d "$user_dir" ]] || die "user folder does not exist: $user_dir"
fi

user_dir="$(cd "$user_dir" && pwd)"
dest="$user_dir/mods/unpacked/$MOD_NAME"

run() {
  if ((dry_run)); then
    printf '[dry-run]'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@"
  fi
}

remove_old() {
  [[ -e "$dest" || -L "$dest" ]] || return 0
  [[ "$dest" == */mods/unpacked/"$MOD_NAME" ]] || die "refusing to remove unexpected path: $dest"
  if command -v trash >/dev/null 2>&1; then
    run trash "$dest"
  else
    run rm -rf -- "$dest"
  fi
}

if ((uninstall)); then
  if [[ ! -e "$dest" && ! -L "$dest" ]]; then
    echo "Nothing to remove: $dest does not exist."
    exit 0
  fi
  remove_old
  ((dry_run)) && exit 0
  echo "Removed $dest"
  echo "Restart the game (or press Ctrl+L in it) to unload the mod."
  echo "The game option for third-party UDP protocols stays as it is; turn it off in the options if you no longer need it."
  exit 0
fi

for file in "${SENDER_FILES[@]}"; do
  [[ -f "$mod_src/$file" ]] || die "mod source not found: $mod_src/$file"
done

remove_old
run mkdir -p "$dest"
run cp -R "$mod_src/." "$dest/"

for file in "${SENDER_FILES[@]}"; do
  target="$dest/$file"
  if ((dry_run)); then
    echo "[dry-run] set TARGET_HOST = \"$host\" and TARGET_PORT = $port in $target"
    continue
  fi

  tmp="$target.tmp"
  sed -e "s/^local TARGET_HOST = .*/local TARGET_HOST = \"$host\"/" \
    -e "s/^local TARGET_PORT = .*/local TARGET_PORT = $port/" "$target" >"$tmp"
  mv "$tmp" "$target"
  if ! grep -qx "local TARGET_HOST = \"$host\"" "$target" || ! grep -qx "local TARGET_PORT = $port" "$target"; then
    die "could not set the destination in $target"
  fi
done
((dry_run)) && exit 0

cat <<EOF
Installed the gauge-web mod to $dest
  sends to $host:$port (UDP)

Next steps:
  1. Restart the game, or press Ctrl+L in it to reload Lua and respawn the car.
  2. The mod turns on the game option for third-party UDP protocols when it
     is activated. If no data arrives, check that option in the game's
     options (protocols / UDP output) and that the mod is active.
  3. Start gauge-web (npm start -- --mod-port $port) and open the debug page:
     it should show "source: mod" while you drive.
EOF
