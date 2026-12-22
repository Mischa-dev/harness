#!/bin/sh
# Copy the programs next to this file into ~/.local/bin. Changes nothing else.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
to="${1:-$HOME/.local/bin}"
mkdir -p "$to"
for program in nib hearth nib-code; do
  if [ -f "$here/$program" ]; then
    cp "$here/$program" "$to/.$program.new" && chmod 755 "$to/.$program.new" && mv "$to/.$program.new" "$to/$program"
    echo "Installed $to/$program"
  fi
done
case ":$PATH:" in *":$to:"*) ;; *) echo "Add $to to your PATH to run it by name." ;; esac
echo "To remove it, delete those files. Your data is separate, in ~/.nib."
