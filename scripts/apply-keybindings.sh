#!/usr/bin/env bash
# Link this repo's keybindings.json into a Pi server's config folder.
#
# Usage:
#   scripts/apply-keybindings.sh [server-name]
#
# server-name defaults to $PI_SERVER_NAME, then "default". The target is
# ~/.config/pi/server/<server-name>/keybindings.json (override the root with
# $PI_CONFIG_ROOT). An existing keybindings.json is backed up first.

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source_file="$repo_root/keybindings.json"
server_name="${1:-${PI_SERVER_NAME:-default}}"
config_root="${PI_CONFIG_ROOT:-$HOME/.config/pi/server}"
config_dir="$config_root/$server_name"
target="$config_dir/keybindings.json"

if [[ ! -f "$source_file" ]]; then
	echo "Missing $source_file" >&2
	exit 1
fi

mkdir -p "$config_dir"

if [[ -L "$target" ]] && [[ "$(readlink "$target")" == "$source_file" ]]; then
	echo "Already linked: $target -> $source_file"
	exit 0
fi

if [[ -e "$target" && ! -L "$target" ]]; then
	backup="$target.bak.$(date +%Y%m%d%H%M%S)"
	mv "$target" "$backup"
	echo "Backed up existing keybindings to $backup"
elif [[ -L "$target" ]]; then
	rm "$target"
fi

ln -s "$source_file" "$target"
echo "Linked $target -> $source_file"
echo "Pi reads keybindings.json live; no restart or apply needed."
