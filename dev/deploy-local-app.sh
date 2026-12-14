#!/bin/sh
# Copy the repository into the local apps folder of a Supervisor, where it
# shows up as the app "local_ha_workbench".
#
#   dev/deploy-local-app.sh /path/to/supervisor/data/apps/local
#
# First time:  ha apps install local_ha_workbench && ha apps start local_ha_workbench
# Afterwards:  ha apps rebuild local_ha_workbench
set -eu

target="${1:?Usage: $0 <local apps folder>}/ha_workbench"
source="$(cd "$(dirname "$0")/.." && pwd)"

rm -rf "$target"
mkdir -p "$target"
tar -C "$source" -c \
  --exclude=./.git --exclude=./.venv --exclude=node_modules \
  --exclude=__pycache__ --exclude=./.pytest_cache --exclude=./.ruff_cache \
  --exclude=./dist --exclude=./src/ha_workbench/static . |
  tar -C "$target" -x

ha store reload
