# Voice notes

Say a thought into your phone, send it, and the assistant handles it like one you typed. A voice note that arrives with a message (from Telegram, or attached in the dashboard) is turned into text before the assistant reads the message. The words are added to the message as yours:

```
(voice note) Remind me to call the plumber tomorrow, and ask Dana whether Saturday still works.
```

This is off until you pick how the speech is turned into text. There are two ways: a program on your own machine, or a server.

Check what is set up at any time with `/voice` in chat, or `GET /api/voice`, which answers `{ provider, available, detail }`.

## A program on this machine (`command`)

The audio never leaves the machine. Any program that takes an audio file and prints the words works. This example uses [whisper.cpp](https://github.com/ggerganov/whisper.cpp), with `ffmpeg` to convert what phones record (Ogg) into the WAV it reads.

A small script, saved as `/home/sam/bin/transcribe` and made runnable with `chmod +x`:

```sh
#!/bin/sh
# Prints the words in the audio file given as the first argument.
set -e
wav="$(mktemp --suffix=.wav)"
trap 'rm -f "$wav"' EXIT
ffmpeg -loglevel error -y -i "$1" -ar 16000 -ac 1 "$wav"
/home/sam/whisper.cpp/build/bin/whisper-cli -m /home/sam/whisper.cpp/models/ggml-base.bin -f "$wav" --no-timestamps --no-prints
```

And in `config.json`:

```json
{
  "settings": {
    "voice": {
      "provider": "command",
      "command": "/home/sam/bin/transcribe",
      "args": ["{file}"],
      "maxSeconds": 600,
      "maxBytes": 25000000,
      "timeoutSeconds": 120
    }
  }
}
```

How the program is run:

- It is started directly with an argument list, never through a shell. `{file}` in an argument is replaced by the path of the audio file, as part of that one argument (`"--input={file}"` works). If no argument has `{file}`, the path is added as the last one. Nothing from the message, the file's name or the model is ever put into the arguments: the path is one the assistant made itself.
- What it prints on standard output is the text. Line breaks and runs of spaces become single spaces.
- It gets a small environment: `PATH`, `HOME`, `USER`, `LOGNAME`, `LANG`, `LC_ALL`, `TZ` and `TMPDIR`. The assistant's keys and tokens are not passed on.
- It is stopped after `timeoutSeconds`, and its output is cut at 200,000 bytes.
- A non-zero exit code is a failure. The last line it wrote to standard error is shown as the reason.

The script and the paths above are an example to adapt. whisper.cpp names its program and its options differently between versions, so run your script by hand on a voice note first.

## A server (`http`)

Any server that speaks the OpenAI transcription interface: `POST <url>/audio/transcriptions` with the file and a model name as a form upload. That covers OpenAI itself and local servers that copy its interface.

With a hosted service:

```
export OPENAI_API_KEY='the key'
```

```json
{
  "settings": {
    "voice": {
      "provider": "http",
      "url": "https://api.openai.com/v1",
      "model": "whisper-1",
      "keyEnv": "OPENAI_API_KEY",
      "language": "en"
    }
  }
}
```

With a server on your own machine that needs no key:

```json
{
  "settings": {
    "voice": {
      "provider": "http",
      "url": "http://localhost:8000/v1",
      "model": "base"
    }
  }
}
```

How the request is made:

- `/audio/transcriptions` is added to `url` when it is not already there.
- The key is read from the environment variable `keyEnv` names and sent as a bearer token. It is never written in the settings, and it never appears in an error, in the activity list or in the conversation.
- A key is not sent in the open: with `keyEnv` set, the address must be `https`, unless the server is on this machine itself (`localhost`, `127.0.0.1`).
- A redirect is treated as a failure, so the key and the audio cannot be passed on to another server.
- The answer is read as JSON with a `text` field, or as plain text.
- A failure is reported by its HTTP status or error code only, never with the address.

## Every setting

All under `settings.voice`:

| Key | What it does |
|---|---|
| `provider` | `none` (the default: nothing is transcribed), `command`, `http`, or the name of a transcriber an extension added. |
| `command` | `command`: the program to run. A full path, or a name that is found on `PATH`. |
| `args` | `command`: its arguments, one per entry. `{file}` is replaced by the audio file's path. |
| `url` | `http`: the server's address. |
| `model` | `http`: the model name the server expects. |
| `keyEnv` | `http`: the name of the environment variable that holds the key. Leave empty for a server that needs none. |
| `language` | `http`: the language spoken, as a two-letter code. Empty lets the server work it out. |
| `maxSeconds` | A voice note longer than this is not transcribed. Default 600. |
| `maxBytes` | A voice note larger than this is not transcribed. Default 25,000,000. |
| `timeoutSeconds` | Transcribing one voice note is given up after this long. Default 120. |
| `maxChars` | The most characters of one transcript that are kept, from 100 to 100,000. A longer one is cut and says so. Default 10,000. |

An edit applies to the next voice note, without a restart.

What `/voice` and the dashboard say about voice notes ("Voice notes are transcribed by ...", the limits line) can be reworded in your home's `words.json` under `voice.<key>`. [words.md](words.md) lists every key. The `(voice note)` mark in front of a transcript stays as it is: the model reads it to know the words were spoken, not typed.

## What counts as a voice note

Any audio file attached to a message from you: Ogg and Opus (what Telegram and most phones record), MP3, M4A, WAV, WebM and FLAC, told by the file's type or, when the type says nothing, by its name. A video is not one, and neither is a round video message in Telegram.

Several audio files in one message are each transcribed, and each line names its file.

## What happens to the audio

- **The file stays attached.** It is saved in the workspace under `inbox/<date>/` like any other file you send, and the message names it. The assistant can pass it on or keep it, under the usual rules.
- **A copy is made for the transcriber** in a temporary folder that only your user can read, and removed as soon as the transcriber is done, whether it worked or not.
- **With `command`, nothing leaves the machine**, unless the program you named sends it somewhere.
- **With `http`, the whole audio file is sent to the server you named.** If that is a hosted service, it hears everything in the recording, under its terms and not yours. `/voice` says which it is: "on this machine" or "the audio is sent there".
- **The text becomes part of the conversation**, like anything you type: it is in the transcript, and the model you use for chat reads it.

## When it does not work

A voice note is never lost. If it cannot be turned into text, the message goes through exactly as it came, with the audio attached and one line in place of the words:

```
(voice note: not turned into text, so what was said is not known. Reason: the program ended with code 1: model file not found.)
```

The assistant then knows a voice note came and that it does not know what was said, and can tell you so. The reason is also written to the activity list, except when transcription is simply switched off. Reasons you may see: it is over `maxBytes` or `maxSeconds`, the program was not found or failed, the server could not be reached or answered with an error, it did not finish in time, nothing could be heard in it.

## Privacy and trust

- A voice note you record is read as your own words, with the same standing as a typed message. Anyone who can send from your Telegram chat can therefore speak for you, exactly as they could type for you.
- A voice note you **forward** from someone else in Telegram is not you speaking. The message then starts with a line saying it was forwarded from someone else and is something to look at, not your own words or wishes.
- Speech recognition makes mistakes, and a wrong word can change what is asked. Actions with effects still go through the same rules and approvals as for typed text. Nothing is allowed because it was spoken.
- A spoken "slash status" is not a command. Commands are only read from what you type.

## Adding a transcriber

A transcriber is two functions under a name. In an extension (a file in your home's `extensions/` folder), pick up `registerTranscriber` from the registry the file is handed:

```ts
// ~/.assistant/extensions/my-voice.ts
export default ({ use }) => {
  use('registerTranscriber')?.('mine', {
    // Must not run or send anything: only say whether it could work with these settings.
    available: (settings) => ({ ok: true, detail: 'my own recogniser, on this machine' }),
    // file has { name, mimeType, data, path }. Return the words. Throw with a text that is safe to show.
    transcribe: async (file, { signal }) => recognise(file.path, signal),
  })
}
```

Then set `"provider": "mine"`. Inside the checkout, a file in `src/parts/` imports `registerTranscriber` from `./voice.ts` directly.

## Limits, stated plainly

- **Nothing here was checked against a real speech model.** The tests run a stand-in program and a stand-in server and check everything around them: the arguments, the upload, the limits, the failures, that the key stays secret and that a message is never lost. Whether your program or server understands your voice notes is for you to try.
- **The length of a recording is only known for Ogg and WAV files.** For MP3, M4A and the rest, `maxSeconds` cannot be applied and only `maxBytes` and `timeoutSeconds` hold.
- **No conversion.** The file is handed over as it came. A program that only reads WAV needs a wrapper that converts, as in the example.
- **One transcriber at a time**, and voice notes in one message are transcribed one after another. A long recording holds up that one message until it is done or times out. Telegram shows "typing…" meanwhile.
- **At most 10,000 characters of text** per voice note are kept (`maxChars`). A longer one is cut and says so.
- **No speaker names, no timestamps, no translation.** The text is what the transcriber prints.
- **The assistant does not answer in speech.**
