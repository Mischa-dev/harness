#!/bin/sh
# Puts an archive of the harness into a folder of yours, brings it up to date, goes back, and takes it away again. It needs no root
# and no network, and writes only there and right beside it.
#
#   sh install.sh ARCHIVE [FOLDER]    ~/harness unless you name another. The same again with a newer archive is the update: what runs
#                                     is started again and looked at, and if it isn't well, the programs of before are back
#   sh FOLDER/install.sh --back       the programs from before the last update. They are in FOLDER.last
#   sh FOLDER/install.sh --remove     takes away what it put there. Your agents are in ~/.harness and stay
#
# FOLDER.swap is a set of programs that is coming or going. The two folders change places in one step, so there is always a whole set
# at FOLDER, and TRIAL in it says that these programs haven't shown yet that they work. After an end in the middle any of the first
# two goes on from there before it does anything else.
set -eu
LC_ALL=C; export LC_ALL
no() { echo "$*" >&2; exit 1; }
how="It goes like this: sh install.sh ARCHIVE [FOLDER], sh FOLDER/install.sh --back, or sh FOLDER/install.sh --remove"
units=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
# Whoever came by `su` or `cron` isn't told where their systemd is.
[ -n "${XDG_RUNTIME_DIR:-}" ] || [ ! -S "/run/user/$(id -u)/bus" ] || export XDG_RUNTIME_DIR="/run/user/$(id -u)"

# Whether this put that folder there.
is_set() { [ -f "$1/FILES" ] && [ -f "$1/VERSION" ]; }
called() { read -r a b _ c < "$1/VERSION"; echo "$a $b ($c)"; }
# The programs of these folders that run now, also those that were replaced since: the number of each, and its path.
running() { ls -l /proc/[0-9]*/exe 2>/dev/null | sed -n 's|.* /proc/\([0-9]*\)/exe -> \(.*\)|\1 \2|p' | while read -r p e; do for d; do case $e in "$d"/bin/*) echo "$p $e" ;; esac; done; done; }
told() { tr '\0' '\n' 2>/dev/null < "/proc/$1/environ" | sed -n "s/^$2=//p" | sed 1q; }
# The homes in which a harness of these folders runs, with the HOME and PATH it was started with.
homes() { running "$@" | while read -r p e; do
    case $e in */bin/harness|*"/bin/harness (deleted)") ;; *) continue ;; esac
    [ "$(tr '\0' '\n' 2>/dev/null < "/proc/$p/cmdline" | sed -n 2p)" = start ] || continue
    h=$(told "$p" HARNESS_HOME); u=$(told "$p" HOME); h=$(cd "${h:-$u/.harness}" 2>/dev/null && pwd -P) && printf '%s\t%s\t%s\n' "$h" "$u" "$(told "$p" PATH)"
done | sort -u; }
# Whether a file is as this put it there. An older one of these scripts may have left two lists when it was cut off.
ours() { cat "$1/FILES" "$1/FILES.new" 2>/dev/null | grep -qxF "$(sha256sum < "$1/$2" | cut -c1-64)  $2"; }
# Files that somebody changed since, and files that aren't from here.
changed() { (cd "$1" && sha256sum -c FILES 2>/dev/null || :) | sed -n 's/: FAILED$//p' | while IFS= read -r f; do ours "$1" "$f" || echo "$f"; done; }
foreign() { (cd "$1" && find . -name __pycache__ -prune -o -path ./TRIAL -prune -o -path ./.new -prune -o ! -type d -print) | sed 's/^..//' | sort > "$2"; { cat "$1/FILES" "$1/FILES.new" 2>/dev/null | cut -c67-; echo FILES; echo FILES.new; } | sort -u | comm -23 "$2" -; }
# Brings what is yours in one set along into the other.
bring() {
    foreign "$1" "$2/.names" | while IFS= read -r f; do
        case $f in *.yours) ! cmp -s "$1/$f" "$2/${f%.yours}" || continue ;; esac
        mkdir -p "$(dirname "$2/$f")"
        if [ -e "$2/$f" ] && ours "$2" "$f"; then cmp -s "$1/$f" "$2/$f" || cp -pP "$1/$f" "$2/$f.yours"; else cp -pP "$1/$f" "$2/$f"; fi
    done
    rm -f "$2/.names"
    changed "$1" | while IFS= read -r f; do
        ! cmp -s "$1/$f" "$2/$f" || continue
        mkdir -p "$(dirname "$2/$f")"; cp -pP "$1/$f" "$2/$f.yours"; echo "You changed $f. Yours is $f.yours now."
    done
}
# Away with a set that isn't whole or isn't wanted. What says that it is one of those goes last.
drop() { if [ -d "${1:?}" ]; then : > "$1/.coming"; find "${1:?}" -mindepth 1 -maxdepth 1 ! -name .coming -exec rm -rf {} +; rm -f "$1/.coming"; rmdir "${1:?}"; fi; }

# What is wrong in a home, by the programs of one set, if it is something that programs can be the reason of. They only look.
wrong() {
    s=$(HARNESS_HOME=$2 "$1/bin/harness-keep" health --json 2>&1 || :)
    case $s in *'"health":'*) ;; *) echo "health 	it says nothing about how it is: $(echo "$s" | tail -n 3 | cut -c1-300)"; return ;; esac
    echo "$s" | tr '{' '\n' | sed -n 's/^"check":"\([a-z]*\)","level":"critical",\("who":"\([^"]*\)",\)\{0,1\}"what":"\(.*\)"}.*/\1 \3	\4/p' | grep -E '^(running|broker|settings|store|beside) ' || :
}
# The same without what was wrong before.
worse() { wrong "$1" "$2" | while IFS='	' read -r a b; do grep -qxF "bad $a" "$3" || echo "  $b"; done; }
systemd() { systemctl --user "$@" > /dev/null 2>&1; }
# Units that `harness service install` wrote for a home.
units_of() { for u in "$units"/harness*.service; do [ ! -f "$u" ] || [ "$(sed 1q "$u")" != "# Written by \`harness service install\` for $1" ] || echo "${u##*/}"; done; }
# The homes that a trial is about. Each has a file with a number.
trials() { ls "$1/TRIAL" 2>/dev/null | grep -x '[0-9]*' | sort -n || :; }
# How new the way is in which a set writes a store, and in which one is written.
kind_of() { sed -n 's/^store //p' "$1/NEEDS" 2>/dev/null | grep -x '[0-9]*' || echo 1; }
format_of() { sed 1q "$1/store/format" 2>/dev/null | grep -x '[0-9]*' || echo 1; }

# Two folders change places. In one step, where the file system knows that. Where it doesn't, there is an instant with nothing at the
# first name, and the next command puts that right.
turn() {
    i=$(ls -di "$to")
    for k in "$1" "$to"; do "$k/bin/harness-keep" exchange "$to" "$1" > /dev/null 2>&1 || :; [ "$(ls -di "$to")" = "$i" ] || return 0; done
    mv "$to" "$to.turn" || no "$to can't be moved, so nothing was changed. It has to be a folder that you may rename."
    mv "$1" "$to" && mv "$to.turn" "$1"
}
# The programs of a set take the place of those that are there. Before that nothing is stopped: they look at each home as it is, and
# if they can't read it, they don't get there.
switch() {
    other=$1; refuse() { rm -rf "${other:?}/TRIAL"; no "$@"; }
    [ ! -e "$to.last" ] || is_set "$to.last" || no "$to.last is there and isn't from here. The programs of before go there, so move it away. Nothing was changed."
    rm -rf "${other:?}/TRIAL"; mkdir "$other/TRIAL"; echo "${other##*.}" > "$other/TRIAL/other"
    if [ -f "$other/bin/harness-keep" ] && [ -f "$to/bin/harness-keep" ]; then
        homes "$to" "$to.last" > "$other/TRIAL/homes"; n=0
        while IFS='	' read -r h u p; do
            n=$((n + 1)); t=$other/TRIAL/$n; printf '%s\n' "$h" "$u" "$p" > "$t"
            for s in $(units_of "$h"); do
                systemd show-environment || refuse "systemd looks after $h, and it can't be reached from here. Sign in as yourself and try again. Nothing was changed."
                ! systemd is-active "$s" || echo "unit $s" >> "$t"
            done
            wrong "$to" "$h" | sed 's/	.*//; s/^/bad /' >> "$t"
        done < "$other/TRIAL/homes"
        # One that rests is looked at too, and isn't started.
        h=$(cd "${HARNESS_HOME:-$HOME/.harness}" 2>/dev/null && pwd -P) || h=
        if [ -n "$h" ] && [ -f "$h/settings" ] && ! cut -f1 "$other/TRIAL/homes" | grep -qxF "$h"; then { echo "$h"; echo "bad running "; wrong "$to" "$h" | sed 's/	.*//; s/^/bad /'; } > "$other/TRIAL/rests"; fi
        for n in $(trials "$other") rests; do
            t=$other/TRIAL/$n; [ -f "$t" ] || continue
            h=$(sed 1q "$t"); [ "$(format_of "$h")" -le "$(kind_of "$other")" ] || refuse "$h/store is from a newer version. It is of format $(format_of "$h"), and $(called "$other") knows $(kind_of "$other"). docs/install.md says how to go back by a backup. Nothing was changed."
            w=$(worse "$other" "$h" "$t"); [ -z "$w" ] || refuse "With $(called "$other") this would be wrong in $h, and now it isn't:
$w
Nothing was changed."
            [ "$(kind_of "$other")" -gt "$(format_of "$h")" ] || continue
            b=$h/before-$(called "$other" | cut -d' ' -f2).tar
            HARNESS_HOME=$h "$to/bin/harness" backup "$b" --with-keys --with-files > /dev/null || refuse "$(called "$other") writes the store in a way that the programs of before can't read, so a backup has to come first, and it failed. Nothing was changed."
            echo "backup $b" >> "$t"; echo "The programs of before can't read what these will write in $h. All of it as it is now, with the keys, is in $b."
        done
    elif [ -n "$(homes "$to" "$to.last")" ]; then refuse "It is running, and $(called "$other") has nothing to run it with. First: $to/bin/harness stop. Nothing was changed."; fi
    bring "$to" "$other"
    # From here on nobody is told to stop: in the middle an agent might not be there.
    trap - EXIT; trap 'echo "It is in the middle, and comes to an end by itself."' INT TERM HUP
    sync; turn "$other"
}
# Starts everyone in a home again with the programs that are there now. 9 is the lock, which is nobody else's.
again() {
    h=$(sed 1q "$1"); u=$(sed -n 2p "$1"); p=$(sed -n 3p "$1")
    HARNESS_HOME=$h HOME=${u:-$HOME} PATH=${p:-$PATH} "$to/bin/harness" restart > "$1.said" 2>&1 9>&- || :
    for s in $(sed -n 's/^unit \(harness-.*\)/\1/p' "$1"); do systemd restart "$s" || :; done
}
# Why a home isn't as well as it was. Nothing, if it is.
unwell() {
    h=$(sed 1q "$1"); homes "$to" | cut -f1 | grep -qxF "$h" || echo "  these programs don't run there"
    for s in $(sed -n 's/^unit //p' "$1"); do systemd is-active "$s" || echo "  systemd says that $s doesn't run"; done
    worse "$to" "$h" "$1"
}
# Whether all is as well as it was, and still is three seconds later. `w` is why not.
well() {
    end=$(($(date +%s) + ${HARNESS_TRIAL:-40}))
    while :; do
        w=$(unwell "$1"); if [ -z "$w" ]; then sleep 3; w=$(unwell "$1"); [ -n "$w" ] || return 0; fi
        [ "$(date +%s)" -lt "$end" ] || return 1
        sleep 0.5
    done
}
# The trial of what is at its place now. It ends with everyone well, with these programs or with those of before.
finish() {
    ran=
    for n in $(trials "$to"); do t=$to/TRIAL/$n; h=$(sed 1q "$t"); again "$t"
        if well "$t"; then ran="$ran
It runs again in $h, and is well."; else
            { echo "$h isn't well with $(called "$to"):"; echo "$w"; sed 's/^/  /' "$t.said"; } >&2
            : > "$to/TRIAL/failed"; undo; return 1
        fi
    done
    # The set of before that one goes into what is thrown away as a whole.
    if [ "$(cat "$to/TRIAL/other" 2>/dev/null)" = swap ] && is_set "$to.swap"; then { [ ! -d "$to.last" ] || mv "$to.last" "$to/TRIAL/gone"; } && mv "$to.swap" "$to.last" || no "The programs of before are in $to.swap and can't be renamed."; fi
}
# The trial ends in one step, after it was said how it ended. Whoever was told nothing can type the same again.
over() { rm -rf "${to:?}/.new"; mv "$to/TRIAL" "$to/.new"; rm -rf "${to:?}/.new"; trap - INT TERM HUP; }
# The programs of before come back, and everyone with them.
undo() {
    if [ -f "$to/TRIAL/failed" ]; then other=$to.$(cat "$to/TRIAL/other"); turn "$other"; fi
    lost=
    for n in $(trials "$other"); do t=$other/TRIAL/$n; h=$(sed 1q "$t"); b=$(sed -n 's/^backup //p' "$t")
        if [ -n "$b" ] && [ "$(format_of "$h")" -gt "$(kind_of "$to")" ]; then
            for s in $(sed -n 's/^unit //p' "$t"); do systemd stop "$s" || :; done
            HARNESS_HOME=$h "$to/bin/harness" stop > /dev/null 2>&1 || :
            if cp "$b" "$t.tar" && HARNESS_HOME=$h "$to/bin/harness" restore "$t.tar" --replace > "$t.back" 2>&1 9>&-; then
                echo "The programs of before can't read what was written in $h since, so it is as it was before the update. What came in between is only in the one that was put aside:"
            else
                lost=1; echo "The programs of before can't read what was written in $h since, and the backup from before the update couldn't be put back. It is still there: $b. Make room, copy it out of $h, and then: $to/bin/harness restore COPY --replace"
            fi
            [ ! -f "$t.back" ] || sed 's/^/  /' "$t.back"
        fi
        again "$t"
        if well "$t"; then echo "It runs again in $h with the programs of before."; else lost=1; { echo "$h isn't well with $(called "$to") either:"; echo "$w"; sed 's/^/  /' "$t.said"; } >&2; fi
    done
    if [ "$other" = "$to.swap" ]; then drop "$other"; else rm -rf "${other:?}/TRIAL"; fi
    trap - INT TERM HUP
    [ -z "$lost" ] || echo "Look at it with: harness doctor" >&2
    echo "The programs of before are back: $(called "$to") is in $to." >&2
}
# Goes on with what was cut off. `went` is what came of it: these programs are there after an update or after going back, or it was
# taken back.
settle() {
    went=
    if [ -d "$to.turn" ]; then
        if [ ! -d "$to" ]; then mv "$to.turn" "$to"; [ -d "$to.last/TRIAL" ] || went=undone; else mv "$to.turn" "$to.$(cat "$to/TRIAL/other" 2>/dev/null || cat "$to.turn/TRIAL/other")"; fi
    fi
    if [ -d "$to/TRIAL" ]; then echo "The last change of programs was cut off. It goes on first."; went=$(cat "$to/TRIAL/other"); if [ -f "$to/TRIAL/failed" ]; then undo; went=undone; elif finish; then over; else went=undone; fi; fi; rm -rf "${to:?}/.new"
    for other in "$to.swap" "$to.last"; do [ ! -f "$other/TRIAL/failed" ] || { echo "Going back was cut off. It goes on first."; undo; went=undone; }; done
    [ ! -e "$to.swap" ] || rmdir "${to:?}.swap" 2>/dev/null || { is_set "$to.swap" || [ -f "$to.swap/.coming" ] || no "$to.swap is there and isn't from here. New programs are put together there, so move it away. Nothing was changed."; drop "$to.swap"; went=${went:-undone}; }
}
# Only one of these at a time, where there is `flock`.
alone() { exec 9< "$(dirname "$to")"; ! command -v flock > /dev/null || flock -n 9 || no "Another one of these is at work on $to."; }
# What runs with the other set, and that nobody here starts again.
others() { l=$(running "$to.last" | sed 's/^\([0-9]*\) .*\/bin\/\([^ ]*\).*/\2 (\1)/' | sort -u | tr '\n' ' '); [ -z "$l" ] || echo "These still run with the other programs, until you start them again: $l"; }
here() { to=$(cd "$(dirname "$0")" && pwd -P); case $to in *.last) ! is_set "${to%.last}" || to=${to%.last} ;; *.turn) [ -e "${to%.turn}" ] || to=${to%.turn} ;; esac; is_set "$to" || is_set "$to.turn" || no "$to isn't a folder that this put there. Nothing was changed."; }

if [ "${1:-}" = --back ]; then
    [ $# = 1 ] || no "$how"
    here; alone; settle
    # Somebody who types this again after an end in the middle doesn't want to be where they came from.
    case $went in last|undone) echo "$(called "$to") is in $to. What was cut off is settled with that. To go back from here, type it again."; exit 0 ;; esac
    is_set "$to.last" || no "There are no programs from before in $to.last. Nothing was changed."
    switch "$to.last"; finish || exit 1
    echo "Back: $(called "$to") is in $to, and $(called "$to.last") in $to.last.$ran"; others; over
    exit 0
fi

if [ "${1:-}" = --remove ]; then
    [ $# = 1 ] || no "$how"
    here
    for u in "$units"/*.service; do
        [ -f "$u" ] && grep -qF "$to/bin/" "$u" && no "It is started with the machine: $u. First: $to/bin/harness service remove. Nothing was changed."
    done
    # One that was stopped just now takes a moment.
    for n in 1 2 3; do [ -z "$(running "$to" "$to.last" "$to.swap")" ] || sleep 1; done
    [ -z "$(running "$to" "$to.last" "$to.swap")" ] || no "It is running. First: $to/bin/harness stop. Nothing was changed."
    # A set that was coming or going has nothing of yours that isn't in the one at its place.
    if is_set "$to.swap" || [ -f "$to.swap/.coming" ]; then drop "$to.swap"; fi
    for d in "$to.last" "$to"; do
        is_set "$d" || continue
        rm -rf "${d:?}/.new" "${d:?}/TRIAL"
        # What is yours in the set of before is in the one at its place too, so it needn't stay twice.
        if [ "$d" != "$to" ] && is_set "$to"; then
            { foreign "$d" "$d/.names"; changed "$d"; } | while IFS= read -r f; do if cmp -s "$d/$f" "$to/$f" || cmp -s "$d/$f" "$to/$f.yours"; then rm -f "${d:?}/${f:?}"; fi; done
            rm -f "${d:?}/.names"; find "$d" -mindepth 1 -type d -empty -delete
        fi
        yours="
$(changed "$d")
"; all=$(cat "$d/FILES" "$d/FILES.new" 2>/dev/null | cut -c67- | sort -u)
        # What you changed is yours, and stays.
        echo "$all" | while IFS= read -r f; do case $yours in *"
$f
"*) echo "Stays, because you changed it: $d/$f" ;; *) rm -f "${d:?}/${f:?}" ;; esac; done
        # Folders that are empty now, from the deepest up.
        echo "$all" | while IFS= read -r f; do while case $f in */*) true ;; *) false ;; esac; do f=${f%/*}; echo "$f"; done; done | sort -ru | while IFS= read -r f; do
            rm -rf "${d:?}/${f:?}/__pycache__"; rmdir "${d:?}/${f:?}" 2>/dev/null || :; done
        rm -f "${d:?}/FILES" "${d:?}/FILES.new"
        if rmdir "${d:?}" 2>/dev/null; then echo "$d is gone."; else echo "What isn't from here is still in $d."; fi
    done
    home=${HARNESS_HOME:-$HOME/.harness}
    [ ! -d "$home" ] || echo "Your agents and all they know are still in $home. To erase them for good: rm -r $home"
    exit 0
fi

case ${1:-} in ''|-*) no "$how" ;; esac
[ $# -le 2 ] || no "$how"
archive=$1; to=${2:-$HOME/harness}
[ "$(uname -s)" = Linux ] || no "The harness runs on Linux so far, and this is $(uname -s). docs/install.md says what there is for macOS and Windows."
machine=$(uname -m); case $machine in aarch64) machine=arm64 ;; esac
for t in tar gzip sha256sum; do command -v $t >/dev/null || no "This needs \`$t\`, and it isn't here."; done
# In a folder with archives it is the one of the profile that is there.
if [ -d "$archive" ] && ! is_set "$archive"; then
    is_set "$to" || no "$archive is a folder. Name the archive in it, since nothing here says yet which profile you want."
    read -r what _ < "$to/VERSION"; set -- "$archive/$what"-*-linux-"$machine".tar.gz
    [ -f "$1" ] || no "There is no archive of $what for linux-$machine in $archive. Nothing was changed."
    [ $# = 1 ] || no "There are several of $what in $archive. Name the one that you want. Nothing was changed."
    archive=$1
fi
[ -e "$archive" ] || no "There is no file $archive."

# The sum of the archive. It is in the file that came with it. One that was unpacked has only those of its files.
name=${archive##*/}
if [ ! -d "$archive" ]; then
    case $archive in */*) at=${archive%/*} ;; *) at=. ;; esac
    want=; for f in "$at/$name.sha256" "$at/SHA256SUMS"; do [ -z "$want" ] && [ -f "$f" ] && want=$(grep -F "  $name" "$f" | grep -x "[0-9a-f]\{64\}  $(printf %s "$name" | sed 's/[.[\*^$]/\\&/g')" | cut -c1-64) || :; done
    [ -n "$want" ] || no "There is no checksum for $name. The file SHA256SUMS that came with it has to lie beside it."
    [ "$(sha256sum < "$archive" | cut -c1-64)" = "$want" ] || no "$name isn't what its checksum says. It may have been cut off. Get it again. Nothing was changed."
fi

# Only an empty folder, or one that this made.
case $to in /*) ;; *) to=$PWD/$to ;; esac
if [ -e "$to" ] || [ -L "$to" ]; then
    [ -d "$to" ] || no "$to is there and isn't a folder."
    to=$(cd "$to" && pwd -P)
    is_set "$to" || [ -z "$(ls -A "$to")" ] || no "$to has other things in it. Name an empty folder, or one that isn't there yet."
fi
# Somebody's home in there would go with it one day.
case ${HARNESS_HOME:-$HOME/.harness}/ in "$to"/*|"$to.last"/*|"$to.swap"/*) no "Your agents live in ${HARNESS_HOME:-$HOME/.harness}. The programs need another folder." ;; esac
mkdir -p "$(dirname "$to")" 2>/dev/null || no "You can't write to $to. Name a folder of yours."
to=$(cd "$(dirname "$to")" && pwd -P)/${to##*/}; new=$to.swap
# It is put together beside its place. An empty folder of yours may be somewhere where nothing else is yours.
if [ -d "$to" ] && ! is_set "$to"; then new=$to/.new; [ -w "$to" ] || no "You can't write to $to. Name a folder of yours."; else
    [ -w "$(dirname "$to")" ] || no "The new programs are put together beside $to, and you can't write there. Programs that came with an image or with Nix are brought up to date in the same way that they came. Nothing was changed."
    alone; settle
fi
old=; if is_set "$to"; then read -r _ _ _ old < "$to/VERSION"; old=${old:-unknown}; fi
trap 'drop "$new"' EXIT; trap 'exit 1' INT TERM HUP
mkdir "$new"; : > "$new/.coming"
if [ -d "$archive" ]; then cp -RP "$archive/." "$new" || no "$archive can't be copied. Is the disk full? Nothing was changed."; else
    tar xzf "$archive" -C "$new" --strip-components=1 --no-same-owner || no "$name can't be unpacked. Is the disk full? Nothing was changed."
fi
(cd "$new" && sha256sum -c --quiet --strict FILES >/dev/null 2>&1) || no "A file in $name isn't what it should be. Nothing was changed."
[ "$(cd "$new" && find . ! -type d ! -path ./FILES ! -path ./.coming | sed 's/^..//' | sort)" = "$(cut -c67- "$new/FILES" | sort)" ] || no "There is something in $name that isn't in its list. Nothing was changed."
read -r what version platform build < "$new/VERSION"
[ "$platform" = "linux-$machine" ] || no "This archive is for $platform, and this machine is linux-$machine. Nothing was changed."
if [ -f "$new/bin/harness" ]; then
    said=$("$new/bin/harness" --version 2>&1) || no "The programs don't run here:
$said
They need glibc $(sed -n 's/^glibc //p' "$new/NEEDS") or newer, and a processor like Intel's Haswell, AMD's Zen, or a Raspberry Pi 5. Nothing was changed."
fi

if [ -n "$old" ]; then
    if [ "$old" = "$build" ] && [ ! -f "$to/FILES.new" ] && (cd "$to" && sha256sum -c --status FILES 2>/dev/null); then echo "$to has $what $version ($build) already. Nothing was changed."; exit 0; fi
    rm "$new/.coming"; switch "$new"; finish || exit 1
    echo "Updated: $what $version ($build) is in $to, and $(called "$to.last") in $to.last.$ran"; others
    [ ! -f "$to/bin/harness-keep" ] || echo "If it is worse: harness update back"
    over
    exit 0
fi
sync
if [ "$new" = "$to.swap" ]; then rm "$new/.coming"; mv "$new" "$to"; else
    # What makes it one of ours comes last.
    for f in "$new"/*; do case $f in */FILES) ;; *) mv "$f" "$to" ;; esac; done; mv "$new/FILES" "$to"; drop "$new"
fi
trap - EXIT INT TERM HUP
echo "$what $version ($build) is in $to."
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
