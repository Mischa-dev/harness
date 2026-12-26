---
name: media
description: Resize, crop, turn and convert pictures, and convert, cut and join recordings, in your work area.
---
# Pictures and recordings

Run `/skills/media/media` with the program tool. Paths are in your work area. Nothing is ever written over: give a new name.

| `args` | |
| --- | --- |
| `["about", "a.jpg"]` | what it is: size, length, format |
| `["picture", "a.jpg", "b.webp", "width=800"]` | converts by the ending of the new name: png, jpg, webp. Any of `width=`, `height=` (one alone keeps the shape), `crop=WIDTHxHEIGHT+LEFT+TOP`, `turn=90` (or 180, 270), `quality=80` |
| `["sound", "a.wav", "b.mp3", "from=0:30", "to=1:45"]` | converts by the ending: mp3, ogg, wav, flac, m4a. `from` and `to` are optional |
| `["join", "all.mp3", "a.mp3", "b.wav"]` | one after the other |

First crop, then resize, then turn: that is the order it works in. A file you were sent goes into the work area with `write` and `text: "attached:ID"`, which your owner is asked about. What you make goes out with `send_file`. To see a picture, use `look`.
