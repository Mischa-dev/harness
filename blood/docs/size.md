# Size and start

How small the programs are, what was tried to get there, and what is in the way of less. Everything is built with `make small` for x86-64 with Blood 0.0.19 and LLVM 18, and nothing is packed.

## Where it stands

| Bytes | At first | With the new store | The same, made small | With search in the past | Now | Goal |
| --- | --- | --- | --- | --- | --- | --- |
| `tiny` | 900,088 | 1,015,008 | 617,280 | 656,992 | **742,792** | 250,000 |
| `harness` | 2,039,080 | 2,167,216 | 1,786,096 | 1,856,928 | **1,949,544** | |
| `hook` | 311,448 | 311,448 | in `harness` | in `harness` | in `harness` | |
| `page` | 443,432 | 443,432 | in `harness` | in `harness` | in `harness` | |
| `broker` | 205,080 | 204,968 | 171,464 | 171,464 | **171,768** | |
| Everything installed | 2,999,040 | 3,127,064 | 1,957,560 | 2,028,392 | **2,121,312** | 1,500,000 |

The first two columns are commits 3e3c400 and 7f0242b. The third also has some later parts, such as waking many agents at once. In the fourth, commit fca9e09 gave each turn what it needs from before. That added 40 KB to `tiny` and 71 KB to `harness`, and it is all new code. The last is the program as it is now: agents that wait without a thread, a better lookup, and marks sorted by word. The rest of this page, and all times, are about the third column.

For ARM, before the last two changes to the flags, `tiny` was 566,336 bytes and `harness` with `broker` 1,769,440. Those were built and never run, because there is no such machine here.

**Both goals for size are missed.** [What is in the way](#what-is-in-the-way) says why.

| Start, in µs | Fastest | A quarter are under | Median |
| --- | --- | --- | --- |
| An empty C program, static | 622 | 750 | 886 |
| An empty C program with the C library | 743 | 909 | 1,012 |
| An empty Blood program | 778 | 896 | 991 |
| `tiny` with nothing to do, before | 990 | 1,183 | 1,362 |
| `tiny` with nothing to do, now | 983 | 1,123 | 1,302 |
| `tiny` opens its agent, finds no input and ends, before | 1,173 | 1,492 | 1,746 |
| The same, now | 1,249 | 1,544 | 1,751 |
| `harness` takes calls, before | 1,734 | 2,187 | 2,436 |
| `harness` takes calls, now | 1,556 | 1,911 | 2,053 |
| `broker` takes calls, now | 1,486 | 1,773 | 1,958 |

There were two rounds of 400 starts, or of 60 for the last three rows, on a machine with 4 cores and a load of 3 from other work. Each number is the lower one of the two. Rounds differ by up to 15%, so the rows for `tiny` say that nothing changed.

**The goal of 1 ms is met only by the fastest starts.** An empty program takes most of that time here. `tiny` adds about 0.3 ms to a C program that uses the same library.

## Look for yourself

```sh
cd tiny && blood build harness.tiny.main --release --opt z --lto full --symbols -o ../bin/tiny.sym
python3 tools/size.py bin/tiny.sym                 # sections, packages, the largest functions
python3 tools/size.py bin/old.sym bin/tiny.sym     # what changed between two builds

cc -O2 -o bin/start tools/start.c
bin/start 400 exit bin/tiny                                    # until it has ended

export HARNESS_HOME=/tmp/try && bin/harness init http://127.0.0.1:9 none && echo none > /tmp/try/keys/main
bin/start 60 listens /tmp/try/harness.sock bin/harness start   # until it takes calls
```

For the shipped flags, set `BLOOD_CC` to the full path of `tools/small-clang` first.

## Kept

Sizes were measured right before and after each change, so they don't add up across the arrival of new parts.

| Idea | Result |
| --- | --- |
| Blood asks for speed in places even with `--opt z`: it copies the code that drops a value to every place that may drop it, and starts functions with loops at 64 bytes. LLVM can also turn repeated code into functions, but does so only on ARM unless told | `tiny` 900,088 to 685,352, `hook` 311,448 to 286,024, `page` 443,432 to 391,672, `broker` 205,080 to 177,944 |
| `tiny` has one thread, so it doesn't need std's thread pool for its calls to a model | `tiny` 685,352 to 592,488 |
| A checksum with 4 KB of tables, not 24 | 22 KB less in `tiny`. 0.8 ms more for each megabyte that is read |
| Splitting two long functions that read settings | 2.6 KB less in `tiny` |
| One small heap sort for short lists. The standard library has a way for each kind of list, and each kind of item got all of them | `tiny` 792,800 to 760,432 |
| A store for programs with one thread | `tiny` 760,432 to 670,608 |
| `hook` and `page` in the file of `harness` | 2,438,192 to 1,891,864 for the three. `page` starts about 0.1 ms later, and has 2.9 MB in memory at most, not 1.9, counting what it shares with `harness` |
| The small sort and checksum everywhere | `harness` 1,891,864 to 1,812,792 |
| Looking a second time for repeated code | `harness` 7,440 less, `tiny` 2,528 |
| `optsize` next to `minsize`. Without it LLVM starts every function at 16 bytes | `harness` 19,888 less, `tiny` 8,384 |
| Names of functions without their hashes | About 62 KB less in `harness` and 26 in `tiny`. A crash is reported as before, with a name that is easier to read |
| Shared pieces only from 8 bytes on | 27,760 **more** in `harness` and 8,128 in `tiny`. Opening an agent with 1,100 turns takes 2.7 ms, not 3.6 |
| A remainder of our own instead of `fmod` | `harness` no longer loads the C library's mathematics: 107 page faults at the start are now 91, and it runs with glibc 2.34 instead of 2.38 |
| Asking every 0.2 ms if the broker is up, not every 2 | From start to a first call and the end again 4.7 ms, not 5.6 |

### What it costs

The same source, built by Blood alone and with `tools/small-clang`, taking turns. The machine was busy, so these are the best medians of 8 rounds and of 5 more:

| In µs | Blood alone | With it |
| --- | --- | --- |
| A turn with a tool call, the first 100 | 243, 183 | 212, 201 |
| The next 1,000 | 269, 205 | 222, 224 |
| A new agent | 43, 38 | 43, 40 |
| Opening an agent with 1,100 turns | 2,396, 2,326 | 3,191, 2,968 |

The first three are the same as far as this machine can tell. **Opening an old agent is almost a third slower.** `make` without `small` builds for speed and has none of this.

### One file for three programs

The keys are safe because the broker is a process of its own that the agents can't read. That hasn't changed: it is a file of its own too, and only it loads OpenSSL.

`harness hook` and `harness page` are processes of their own as before, and share no memory with the agents. What changed is that the code which checks a webhook's signature is now in the file that the agents run from. It isn't used there. The secret of a webhook is read only by the process that takes webhooks. Someone who could run code of their own in the agents' process gains nothing by it: they could bring that code along. `harness` already had SHA-256 in it, to notice when a server changes its tools.

## Dropped

| Idea | Result |
| --- | --- |
| Folding all functions that are the same, even if their addresses are compared | 48 to 752 bytes. Not worth the doubt |
| The highest level of optimization in the linker | No change |
| The lowest | `tiny` 840,424 instead of 900,088, but only because it copied less. Taking out the cause gave more |
| LLVM's own passes for size in the linker, `lto<Oz>` | 687,032, and 685,352 with the usual ones |
| A list of passes of our own, with and without copying small functions | 699,672 and 717,448, against 685,352 |
| Never copying a function unless it gets smaller | 224 bytes less in `tiny`, and more in the other three |
| Merging similar functions | 96 bytes |
| Agreeing on registers between functions | 2,896 bytes in `harness`. Too little for one more flag |
| Leaving out frame pointers | 4 KB more, because addresses get longer |
| Leaving out the check for stack overflow | 0.1 KB, and it is a safety check |
| An older or a plain processor as the target | 2 and 16 KB more |
| `--opt s`, and `--opt z` without `--lto full` | 98 and 42 KB more |
| Looking for repeated code four times instead of twice | 2,128 bytes less in `harness` |
| Fixed addresses instead of random ones | Not tried. It makes attacks easier |
| Binding functions of the C library when they are first called | Not tried. The table would stay writable |
| A static C library | 0.12 ms less at the start, and 770 KB more |
| `--strip-blame`, which leaves out where a crash happened | Would save the rest of the names, 45 KB in `harness`. Errors have to stay readable |
| A lock that `tiny` and `harness` share, which waits only in `harness` | Blood can't pass on a closure that takes something with it. A second way into the store was simpler |
| Packing the program | Not allowed, and it would only move the cost to the start |

## What is in the way

Of the 1,786,096 bytes in `harness`, by where the source of the code is:

| | KB |
| --- | --- |
| `script`, the interpreter for small programs | 169 |
| `full`, the command line, the browser and Telegram | 132 |
| `hands` and `mcp` | 130 |
| `core`, `store`, `host` and `agent` | 201 |
| `page` and `hook` | 45 |
| The other parts | 144 |
| The standard library | 370 |
| Blood's runtime: memory, threads and tasks | 148 |
| Closures, drops and shared pieces, which can't be told apart | 71 |
| Texts and tables | 245 |
| Names for crash reports | 45 |

There is no single large waste left. The largest function is 3% of the program, with everything that was copied into it.

**`tiny` can't get to 250 KB with what it does.** An empty Blood program is 31 KB, and one that prints a line is 50. Of the code in `tiny`, 248 KB are its own, 176 come from the standard library and 63 from the runtime, and there are 80 KB of texts and tables. So its own code alone is as large as the goal. It would need a compiler that makes half the code from the same source, or an agent without half of its parts.

**Everything in 1.5 MB needs 458 KB less,** and 621 with the newest parts. These are the largest pieces that the compiler could leave out. Those that could be counted are some 110 KB, so that isn't enough either. The rest would have to come from features.

## What Blood could do

Nothing in the compiler was changed for this. These are the findings, with what they cost here.

- **Code for size that is written for speed.** With `--opt z` drop glue and `@inline(always)` are still `alwaysinline`, and functions with loops get `align 64`. `tools/small-clang` takes both out: a quarter of `tiny`. *Fix:* leave them out for `z`.
- **`minsize` without `optsize`.** LLVM 18 looks only at `optsize` when it aligns functions. *Fix:* write both, as clang does.
- **Adding text is always done in place.** `"$a/some text"` becomes a check for room, the copy, and a call for when there is no room: about 105 bytes, where a call takes 25. `harness` has 785 of them, up to 60 KB. The same goes for 653 places that add to a list, which aren't counted. *Fix:* for `z`, always call.

  ```blood
  @inline(never)
  fn path(folder: str) -> str { "$folder/some folder" }    // 145 bytes
  ```

- **A check before each drop.** Whether a text has memory to give back is checked before the call that checks it again: 17 KB in `harness`. *Fix:* for `z`, only call.
- **The thread pool comes with everything that can wait.** `with_mutex`, `Poll.wait`, `Clock.sleep`, every read from a child process and most of `std.sys.Net` call `pool_block_hint` directly. A program that sleeps once is 157 KB of code instead of 44. *Fix:* call it through a pointer that the pool sets when it starts, as `enter_blocking` does.
- **24 KB of tables for CRC-32C,** also where the processor has an instruction for it. *Fix:* for `z`, one table or the instruction.
- **Names with hashes.** The names for crash reports end in one or two hashes. The code that prints them cuts off the last one again. *Fix:* don't write them. 62 KB in `harness`.
- **Tools for developers in every program.** The profiler and the search for deadlocks are 20 KB in a release build. *Fix:* a flag.
- **Three ways to compute SHA-256** with AVX2 are 14 KB. *Fix:* for `z`, only the plain one.
- **`%` on decimals calls `fmod`,** which makes the program load `libm` and need glibc 2.38.
- **Flags for the linker can't be passed.** `ld_flags` takes only a few, so this needs a compiler of our own in `BLOOD_CC`. Blood also takes GNU's linker unless that has `clang` in its name, which made `page` 592 KB.
