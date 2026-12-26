# Voice and media

For one of your agents:

- **It hears your voice notes.** What you said becomes your message, and you see at once what was heard.
- **It answers by voice** if you like, with the text beside it.
- **It makes and changes pictures** through a service, if you connect one.
- **It converts, cuts and resizes** sound and pictures with the ffmpeg of your machine.

What hears, speaks and draws is up to you: a program on your machine, which costs nothing and sends nothing away, or a service. Choosing another is one line. **No service was ever tried for real**, only pretend ones. Local engines were. [What was tried](#what-was-tried) has the list.

Pictures that you send are seen by the agent's own model if it can (`pictures yes`). That needs nothing from here.

## Set it up

You need Python 3.11 or newer in `/usr`, and better also ffmpeg (tried with 6.1). Without ffmpeg only Ogg and plain WAV can be heard, only by a service, and silence isn't noticed.

### With a program on your machine

Any program does that takes a WAV file and prints what it heard. Here is Whisper through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), and [Piper](https://github.com/rhasspy/piper) to speak, which are what was tried:

```sh
mkdir -p ~/speech && cp packs/voice/engines/sherpa.py ~/speech/
pip install --target ~/speech/lib sherpa-onnx numpy          # 102 MB
# From the releases of k2-fsa/sherpa-onnx, asr-models: sherpa-onnx-whisper-tiny, unpacked as ~/speech/whisper
# From the releases of rhasspy/piper: 2023.11.14-2 as ~/speech/piper, and the voice en-us-lessac-medium of v0.0.2 beside it

packs/voice/setup.py program ada own hear  -- python3 ~/speech/sherpa.py ~/speech/whisper {wav} {language}
packs/voice/setup.py program ada own speak -- ~/speech/piper/piper --model ~/speech/en-us-lessac-medium.onnx --output_file {out}
```

Then put `programs /home/me/speech` at the **top** of the harness's `settings`, so that the sandbox sees that folder, and `harness restart`.

`{wav}` is the recording, `{language}` what you set or `auto`, and `{out}` where a voice goes. The text to speak stands on the program's input. The words go to the program one by one and never through a shell. It runs without a network. For whisper.cpp it would be `-- whisper-cli -m /opt/speech/ggml-base.bin -nt -np -l {language} -f {wav}`. I couldn't get its models here, so that line was never tried.

### With a service

```sh
packs/voice/setup.py service ada cloud --url https://api.openai.com/v1 --hear gpt-transcribe=PRICE --languages --draw gpt-image-2.6-flare=PRICE
harness restart
```

It asks for the key. **Never give a key to the agent in a message.** `PRICE` is what a minute, a character (`--speak`) or a picture costs in dollars. Look it up at the provider: nothing here knows prices, and a service without one isn't used. Write 0 for a server of your own.

It works with everything that has `/v1/audio/transcriptions`, `/v1/audio/speech` or `/v1/images/generations` as OpenAI describes them. **At OpenAI itself these come and go.** Their own description of the API (openai/openai-openapi, version 2.3.0, read on 26 December 2026) says:

| | |
| --- | --- |
| Hearing | `gpt-transcribe`, with `--languages`. `whisper-1` and `gpt-4o-transcribe` end on 26 February 2027 |
| Speaking | **All models end on 6 January 2027.** What takes their place is no plain request, and can't be used from here. Take a program or another service |
| Pictures | `gpt-image-2.6-flare` or `gpt-image-2.6-sunburst`. `gpt-image-1` and DALL·E have ended |

The harness shows what the part may do, and asks for your yes. Mind the line about **hearing**: what the service says you said counts as your words. So take one that you believe.

## Use it

Send a voice note in Telegram. You get:

> Heard as: “Remind me tomorrow at 9 to call the dentist.”

and then her answer. `/media` shows what is chosen, and what it cost today.

She has three tools: `transcribe` for a recording that somebody sent, `speak`, and `picture`. What they make goes to you with `send_file`, which needs `send_files yes` in her settings.

### Settings

`harness part set media NAME VALUE`, and it holds from the next message on.

| | Without it | |
| --- | --- | --- |
| `hear`, `speak`, `draw` | the first that can | which one. `off` is none |
| `answers` | `never` | `spoken` answers by voice when you spoke, and `always` always |
| `echo` | `true` | `false` shows only what couldn't be heard |
| `asks` | `outside` | before she does something that rests on heard words, you are asked: for what others notice and for forgetting. `everything` also for files, programs, reminders and workers. `nothing` never |
| `hears` | `known` | `owner` leaves the voice notes of the other people you know alone |
| `language` | any | `en`, or several as `nl en`. If it sounds like another one, she says so and doesn't take it |
| `ask_above` | 0.10 | dollars. What can cost more isn't done before your yes |
| `price_hear`, `price_speak`, `price_draw` | as set up | dollars for a minute, a character, a picture |
| `most_minutes` | 10 | of a recording, up to 25 |
| `most_characters` | 800 | a longer answer isn't spoken |

### Sound and pictures in her work area

`packs/voice/setup.py skill ada` gives her a program for size, crop, turn, format, cut and join. It uses your ffmpeg, in the sandbox. Nothing is ever written over.

## Whose words are they

| | |
| --- | --- |
| A voice note that you recorded for her | **Your words**, also if somebody else speaks in it. Nobody can tell voices apart here. That is what the echo and the question before anything of weight are for |
| One from someone you know | Theirs, as if they had written it. They get the echo |
| One that was passed on, by anybody | Nobody's. It isn't heard by itself. If she uses `transcribe`, a reader goes first, a model without tools |
| A recording that is sent as a file | The same. Anybody can have made it |
| One from a stranger | The same. It costs nothing until you or she ask for it |

- What a file is called is never used for anything. What it is, its first bytes say, and ffmpeg may open it only as that. So a playlist that calls itself music leads nowhere.
- The key is in `keys/voice-NAME`, which only you can read. The broker puts it on. Neither the agent, nor this part, nor a program ever sees it.

## What it may cost

- **What a call can cost at most is set aside before it leaves**, on disk, in the agent's own `daily_limit` and `total_limit`. If it isn't there, nothing is sent. Afterwards what it did cost is counted, as far as the service says, and otherwise the most.
- The length is measured here and not believed. What is sent is what was measured, packed anew. A second is counted for each one begun, as they do.
- If the harness is killed in the middle, the most stays counted. A voice note then comes again, is heard again and may be paid twice. She tells you that. A spoken answer isn't tried again: you have the words.
- `harness usage` has it all, under `reads for it`. `/media` has it by kind, for what you said and asked for yourself.

Measured on this machine, 26 December 2026, with a pretend model and pretend services:

| | |
| --- | --- |
| In every request to the model | 985 bytes, or 560 without pictures, so 140 to 250 tokens if one is four bytes |
| A voice note | no request to a model more. One to the service, with 16 KB for 5 seconds |
| At rest | one Python program with 20 MB, which ends after some minutes without use |
| Time, beside the service's own | about 1 s more than a text, while other work kept the machine busy |

And the engines, with 2 threads:

| | Processor time | Memory at most |
| --- | --- | --- |
| Whisper tiny, 6.6 s of speech | 1.9 s | 271 MB |
| Whisper tiny, 163 s of speech | 35 s | 487 MB |
| Piper, one sentence | 1.0 s | 135 MB |

## How well it hears

Whisper tiny, the smallest there is, in English. The first two rows are 20 everyday sentences, packed as a voice note is. Wrong words are those taken for others, added or left out.

| | Wrong words | Without a mistake |
| --- | --- | --- |
| Spoken by Piper | 5 of 202 (2.5%) | 17 of 20 |
| Spoken by espeak-ng, which sounds like a machine | 51 of 202 (25.2%) | 5 of 20 |
| People reading aloud (3 pieces of LibriSpeech, from the model's own archive) | 6 of 77 (7.8%) | 1 of 3 |

These are small numbers, with clean sound and mostly made voices. Nobody spoke into a phone on a street. **A wrong word can turn the meaning around:** “Cancel the meeting” was heard as “It can't solve the meeting”. A larger model hears better.

## When something goes wrong

| | |
| --- | --- |
| Silence, a hum or the noise of a room | "nobody speaks in it". It is noticed before anything is sent, because such models make up words then. Whisper tiny heard "[SUSCUS]" in silence |
| What was heard is only `[Music]` and the like, or the same words over and over | Not taken as words |
| It isn't sound, or is broken | She says so. Nothing is sent |
| Longer than `most_minutes`, or larger than 8 MB | The same. Nothing of it is heard |
| Another language than you set | Not taken, where the service names the language |
| The service doesn't take the key, is busy, is down | She says which, and that it cost nothing, or that it may have |
| No voice for an answer | You have the words. `harness part log media` has why |

A voice note that couldn't be heard is still there, and she can try it again with `transcribe`.

## What it can't do

- **Know who speaks.** Not in your own notes either.
- **Notice a note that you pass on with the sender's name hidden**, which Telegram offers. As far as I know a bot then sees a note of your own. I couldn't try that. Look at the echo.
- Calls, or anything live. Voices that sound like someone.
- Recordings over 8 MB or 25 minutes. Cut them first.
- **A reminder that she sets while you speak to her** acts later without the question that a heard word gets. `asks everything` asks when she sets it.
- Send a file from her work area to be transcribed. Only what came with a message can be.
- While a voice note is being heard, the agent does nothing else, and a stop only works after it. With a slow engine that can be a minute.

## Add a service of your own

A file with one function for each thing it can do. `media/kit.py` says what it gets:

```python
import json
def hear(job):
    data, kind, end = job.recording()
    got = job.send("/listen", data, kind).json()        # the only way out. The broker adds the key, and the cost is set aside
    return {"text": got["words"], "language": "en"}
```

```sh
packs/voice/setup.py service ada mine --url https://speech.example.com --hear best=0.004 --like mine --file mine.py
```

`speak(job)` gives back a recording of `job.text`, and `draw(job)` a picture of it. With other needs, write [a part](../../docs/parts.md) of your own: the words `hear`, `give`, `beside` and `costs` are there for everyone.

## Take it away

```sh
packs/voice/setup.py drop ada cloud      # one service, with its key
packs/voice/setup.py remove ada          # everything
harness restart
```

Every file in the harness's home is then as it was, byte for byte. What is new and stays is what the agent has lived: what was heard is in her conversation, and recordings are where all files are that came with messages. `harness remove ada` erases those. Your engines are where you put them. Then withdraw the key at the provider.

## What was tried

| | Pretend service | Real engine, on this machine | Real provider |
| --- | --- | --- | --- |
| Hearing through a service | yes | – | **never** |
| Hearing with a program | yes | Whisper tiny (int8) with sherpa-onnx 2.0.4 | – |
| Speaking through a service | yes | – | **never** |
| Speaking with a program | yes | Piper 2023.11.14-2. espeak-ng 1.51 only beside the harness | – |
| Pictures, made and changed | yes | – | **never** |
| Voice notes in Telegram, both ways | a stand-in for Telegram | – | **never** |
| Limits, a kill in the middle, no answer, no key, no money | yes | – | **never** |
| Languages other than English | what the service names | – | **never** |

The pretend services are in `tests/standins.py`. They refuse what OpenAI's description doesn't allow, and a test fails if that happens.

```sh
export HARNESS_BIN=$PWD/bin/small                  # from the folder blood, after make
python3 packs/voice/tests/test.py                  # the whole, through the real harness and a pretend model
python3 packs/voice/tests/test_sound.py            # length, silence and formats alone
VOICE_REAL=~/speech python3 packs/voice/tests/real.py   # real speech, really heard. It says what it needs
```
