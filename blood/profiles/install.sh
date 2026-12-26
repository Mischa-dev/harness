#!/bin/sh
# Puts an archive of the harness into a folder of yours, brings it up to date, and takes it away again. It needs no root and no
# network, and writes nowhere else.
#
#   sh install.sh ARCHIVE [FOLDER]      ~/harness unless you name another. The same again with a newer archive is the update
#   sh FOLDER/install.sh --remove       takes away what it put there. Your agents are in ~/.harness and stay
set -eu
LC_ALL=C; export LC_ALL
no() { echo "$*" >&2; exit 1; }
# Programs of this folder that run now, also those whose file was replaced since.
running() { readlink /proc/[0-9]*/exe 2>/dev/null | (while IFS= read -r e; do case $e in "$1"/bin/*) exit 0 ;; esac; done; exit 1); }
# Whether a file is as this put it there. After an end in the middle there are two lists, and it is one of them.
ours() { cat "$to/FILES" "$to/FILES.new" 2>/dev/null | grep -qxF "$(sha256sum < "$to/$1" | cut -c1-64)  $1"; }
# Files that somebody changed since.
changed() { (cd "$to" && sha256sum -c FILES 2>/dev/null || :) | sed -n 's/: FAILED$//p' | while IFS= read -r f; do ours "$f" || echo "$f"; done; }
# The paths in a list of sums.
paths() { cut -c67- "$1"; }
# Folders that are empty now, from the deepest up.
sweep() { while IFS= read -r f; do d=$f; while case $d in */*) true ;; *) false ;; esac; do d=${d%/*}; echo "$d"; done; done | sort -ru | while IFS= read -r d; do
    rm -rf "$1/$d/__pycache__"; rmdir "$1/$d" 2>/dev/null || :; done; }

if [ "${1:-}" = --remove ]; then
    [ $# = 1 ] || no "It goes like this: sh FOLDER/install.sh --remove"
    to=$(cd "$(dirname "$0")" && pwd -P)
    [ -f "$to/FILES" ] && [ -f "$to/VERSION" ] || no "$to isn't a folder that this put there. Nothing was changed."
    for u in "${XDG_CONFIG_HOME:-$HOME/.config}"/systemd/user/*.service; do
        [ -f "$u" ] && grep -qF "$to/bin/" "$u" && no "It is started with the machine: $u. First: $to/bin/harness service remove. Nothing was changed."
    done
    # One that was stopped just now takes a moment.
    for n in 1 2 3; do ! running "$to" || sleep 1; done
    ! running "$to" || no "It is running. First: $to/bin/harness stop. Nothing was changed."
    rm -rf "$to/.new"; yours="
$(changed)
"; all=$(cat "$to/FILES" "$to/FILES.new" 2>/dev/null | cut -c67- | sort -u)
    # What you changed is yours, and stays.
    echo "$all" | while IFS= read -r f; do case $yours in *"
$f
"*) echo "Stays, because you changed it: $to/$f" ;; *) rm -f "$to/$f" ;; esac; done
    echo "$all" | sweep "$to"
    rm -f "$to/FILES" "$to/FILES.new"
    if rmdir "$to" 2>/dev/null; then echo "$to is gone."; else echo "What isn't from here is still in $to."; fi
    home=${HARNESS_HOME:-$HOME/.harness}
    [ ! -d "$home" ] || echo "Your agents and all they know are still in $home. To erase them for good: rm -r $home"
    exit 0
fi

case ${1:-} in ''|-*) no "It goes like this: sh install.sh ARCHIVE [FOLDER]" ;; esac
[ $# -le 2 ] || no "It goes like this: sh install.sh ARCHIVE [FOLDER]"
archive=$1; to=${2:-$HOME/harness}
[ "$(uname -s)" = Linux ] || no "The harness runs on Linux so far, and this is $(uname -s). docs/install.md says what there is for macOS and Windows."
[ -f "$archive" ] || no "There is no file $archive."
for t in tar gzip sha256sum; do command -v $t >/dev/null || no "This needs \`$t\`, and it isn't here."; done

# The sum of the archive. It is in the file that came with it.
name=${archive##*/}; case $archive in */*) at=${archive%/*} ;; *) at=. ;; esac
want=; for f in "$at/$name.sha256" "$at/SHA256SUMS"; do [ -z "$want" ] && [ -f "$f" ] && want=$(grep -F "  $name" "$f" | grep -x "[0-9a-f]\{64\}  $(printf %s "$name" | sed 's/[.[\*^$]/\\&/g')" | cut -c1-64) || :; done
[ -n "$want" ] || no "There is no checksum for $name. The file SHA256SUMS that came with it has to lie beside it."
[ "$(sha256sum < "$archive" | cut -c1-64)" = "$want" ] || no "$name isn't what its checksum says. It may have been cut off. Get it again. Nothing was changed."

# Only an empty folder, or one that this made.
case $to in /*) ;; *) to=$PWD/$to ;; esac
if [ -e "$to" ] || [ -L "$to" ]; then
    [ -d "$to" ] || no "$to is there and isn't a folder."
    to=$(cd "$to" && pwd -P)
    [ -f "$to/FILES" ] && [ -f "$to/VERSION" ] || [ -z "$(ls -A "$to")" ] || no "$to has other things in it. Name an empty folder, or one that isn't there yet."
fi
# Somebody's home in there would go with it one day.
case ${HARNESS_HOME:-$HOME/.harness}/ in "$to"/*) no "Your agents live in ${HARNESS_HOME:-$HOME/.harness}. The programs need another folder." ;; esac
mkdir -p "$to" 2>/dev/null && [ -w "$to" ] || no "You can't write to $to. Name a folder of yours."
to=$(cd "$to" && pwd -P); new=$to/.new; rm -rf "$new"; mkdir "$new"
trap 'rm -rf "$new"; rmdir "$to" 2>/dev/null || :' EXIT
trap 'exit 1' INT TERM HUP
tar xzf "$archive" -C "$new" --strip-components=1 --no-same-owner || no "$name can't be unpacked. Is the disk full? Nothing was changed."
(cd "$new" && sha256sum -c --quiet --strict FILES >/dev/null 2>&1) || no "A file in $name isn't what it should be. Nothing was changed."
[ "$(cd "$new" && find . ! -type d ! -path ./FILES | sed 's/^..//' | sort)" = "$(paths "$new/FILES" | sort)" ] || no "There is something in $name that isn't in its list. Nothing was changed."
read -r what version platform build < "$new/VERSION"
machine=$(uname -m); case $machine in aarch64) machine=arm64 ;; esac
[ "$platform" = "linux-$machine" ] || no "This archive is for $platform, and this machine is linux-$machine. Nothing was changed."
if [ -f "$new/bin/harness" ]; then
    said=$("$new/bin/harness" --version 2>&1) || no "The programs don't run here:
$said
They need glibc $(sed -n 's/^glibc //p' "$new/NEEDS") or newer, and a processor like Intel's Haswell, AMD's Zen, or a Raspberry Pi 5. Nothing was changed."
fi

old=; if [ -f "$to/FILES" ]; then read -r _ _ _ old < "$to/VERSION"; old=${old:-unknown}; fi
if [ "$old" = "$build" ] && [ ! -f "$to/FILES.new" ] && (cd "$to" && sha256sum -c --status FILES 2>/dev/null); then echo "$to has $what $version ($build) already. Nothing was changed."; exit 0; fi
# From here to the last line an end in the middle leaves a mixture, and the same command again puts that right.
if [ -n "$old" ]; then
    changed | while IFS= read -r f; do mv "$to/$f" "$to/$f.yours"; echo "You changed $f. Yours is $f.yours now."; done
fi
cp "$new/FILES" "$to/FILES.new"
paths "$new/FILES" | while IFS= read -r f; do case $f in */*) mkdir -p "$to/${f%/*}" ;; esac; mv -f "$new/$f" "$to/$f"; done
if [ -n "$old" ]; then
    paths "$to/FILES" | sort > "$new/was"; paths "$to/FILES.new" | sort > "$new/is"
    comm -23 "$new/was" "$new/is" > "$new/gone"; while IFS= read -r f; do rm -f "$to/$f"; done < "$new/gone"; sweep "$to" < "$new/gone"
fi
rm -rf "$new"; mv "$to/FILES.new" "$to/FILES"; trap - EXIT

echo "${old:+Updated: }$what $version ($build) is in $to."
if [ -n "$old" ]; then if running "$to"; then echo "The old one is still running. Now: harness restart"; fi; exit 0; fi
# What this machine lacks. Everything else works without.
lacks=; while read -r word thing package why; do
    [ "$word" = wants ] || continue
    case $thing in
        /*) [ -e "$thing" ] && continue ;;
        *.so.*) for d in /lib /usr/lib /lib64 /usr/lib64 "/lib/$(uname -m)-linux-gnu"; do [ -e "$d/$thing" ] && continue 2; done ;;
        python3.*) python3 -c "import sys; sys.exit(sys.version_info < (3, ${thing#python3.}))" 2>/dev/null && continue ;;
        *) command -v "$thing" >/dev/null && continue ;;
    esac
    echo "  Not here: $package, for $why"; lacks="$lacks $package"
done < "$to/NEEDS"
[ -z "$lacks" ] || echo "Everything else works without. On Debian and Ubuntu: sudo apt install$lacks"
if [ -f "$to/bin/harness" ]; then
    case :$PATH: in *":$to/bin:"*) ;; *) echo "
So that you can type \`harness\`, now and after you sign in again:

  export PATH=\"$to/bin:\$PATH\"
  echo 'export PATH=\"$to/bin:\$PATH\"' >> ~/.profile" ;; esac
    echo "
Then: harness"
fi
[ ! -f "$to/profile" ] || echo "What its packs can do for an agent: $to/profile show $(basename "$what" | sed 's/^harness-//')"
