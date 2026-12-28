// The words of a part, for an editor. A part in one .js file has them without an import, and starts with
//
//   /// <reference path="./harness.d.ts" />
//
// A program for Node imports the same from "./harness-part.mjs". docs/parts.md says what each does.

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
/** `{ who: "string who it is", "loud?": "boolean", size: ["s", "m"] }`, or a JSON schema for an object. */
type Inputs = { [name: string]: string | string[] | object };
/** What a function gives back. A Node program may give a promise of it. */
type Gives<T> = T | Promise<T>;

interface About {
  /** What it does, in one sentence for its owner. */
  about?: string;
  /** The version of these words it is written for. */
  api?: 1;
  /** What it may reach for. The owner sees this and agrees to it. */
  needs?: {
    /** Tools of the agent by name, or "*". */
    tools?: string[];
    /** "api.example.com" to read there, "write api.example.com" to change things too, and "talk api.example.com" to do so even after reading there. */
    reach?: string[];
    /** Keys by name. The part never sees them. */
    secrets?: string[];
    /** `host.ask`, which costs money. */
    model?: boolean;
    /** `host.look`: the conversation, notes, reminders, workers and money. */
    look?: boolean;
    /** `host.file`: the files that come with messages. */
    files?: boolean;
    /** `host.file` for voice notes, and what is said in one counts as said by whoever sent it. */
    voice?: boolean;
    /** `host.beside`: a file it made, sent to whoever the agent has just said something to. */
    beside?: boolean;
  };
}

interface ToolMore {
  /** It changes nothing. So it may run again, and it can't change anything by mistake. */
  reads?: boolean;
  /** It takes the place of the agent's tool with this name. */
  replaces?: boolean;
  /** Why the owner has to say yes first, or a function that says so for one call. */
  ask?: string | ((input: any, host: Host) => Gives<string | (string | number)[] | null | undefined | false | void>);
}

interface Call { id?: string; name: string; args?: any }
interface Piece { text?: string; call?: Call; result?: { id: string; text: string; failed: boolean }; image?: { media: string; name: string }; raw?: string }
interface Message { role: "user" | "agent"; parts: Piece[]; at?: number }
interface Reply extends Message { text: string; calls: Required<Call>[]; /** `news`: something urgent arrived and the question was given up. See `host.news`. */ stop: "done" | "calls" | "length" | "refused" | "news"; tokens: { input: number; output: number; cached: number } }
interface Question {
  messages: (string | Message)[];
  /** Who it should be. Without it, it is the agent. */
  system?: string;
  /** All tools of the agent, or some by name. With a description it is one of your own, and you get the call back. */
  tools?: boolean | (string | { name: string; description: string; inputs?: Inputs; parameters?: object })[];
  /** Another model of the agent, by its owner's name for it. */
  model?: string;
  max_output?: number;
}
interface Fetched {
  status: number;
  text: string;
  /** What it says it is, such as `text/html`, and where it leads instead. Both only without a `secret`. */
  type?: string; location?: string;
  /** Instead of `text`, if you asked for `bytes`: all of it in base64. */
  data?: string;
  json(): any;
}
interface FetchMore { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; headers?: { [name: string]: string }; body?: string | Json; /** The name of a key. */ secret?: string; /** Gives `data` instead of `text`. */ bytes?: boolean;
  /** These four only with a `secret`. Bytes in base64 in place of `body`. */ data?: string; /** How long it may take, up to 600. Without it 60. */ seconds?: number;
  /** The most it can cost, in dollars. It is set aside before the request goes out, and refused if the agent doesn't have it. */ costs?: number;
  /** A key for `host.get` that is there until `host.paid`, so that it is known after a crash that this was begun. */ mark?: string }

interface Host {
  /** What the owner set for this part, with `harness part set`. */
  config: { [key: string]: any };
  /** Uses a tool of the agent. */
  call(name: string, args?: object): any;
  /** Uses several at once, such as `reply.calls`, and gives one message with all results. */
  run(calls: (Call | [string, object?])[]): Message;
  fetch(url: string, more?: FetchMore): Fetched;
  /** Up to 16 at the same time, answered in the order you ask. One that didn't come has `failed` and nothing else. */
  fetchAll(asks: (string | (FetchMore & { url: string }))[]): (Fetched & { failed?: string })[];
  /** Asks a model. Only in a job: a loop, a command or a routine. */
  ask(question: string | Question): Reply;
  /** What this part keeps in this agent. */
  get(key: string): any;
  set(key: string, value: Json): void;
  remove(key: string): void;
  keys(): string[];
  /** Milliseconds since 1970. */
  now(): number;
  random(): number;
  say(text: string, to?: string): any;
  /** Wakes the agent with these words. */
  wake(text: string): void;
  recall(words: string): any;
  /** A file that came with a message, by what is after `attached:`. `data` is base64. Needs `files`, or `voice` for a recording. */
  file(id: string): { type: string; size: number; data: string; /** Whoever wrote said this into their phone for that very message. At `arrive` only for what is in `files`. */ spoken: boolean };
  /** Keeps these bytes, in base64, as a file of the agent, and gives its `attached:ID`. */
  give(data: string): string;
  /** At `result` of `say`: sends a file it has just given to where the words went. Needs `beside`. */
  beside(id: string): void;
  /** What the requests with `costs` since the last time did cost, in dollars. The rest of what was set aside goes back. */
  paid(cost: number): void;
  /** What is due has `at` 0 if it waits for something to happen. */
  look(what: "me" | "tools" | "models" | "notes" | "due" | "workers" | "money" | "messages" | "earlier", most?: number): any;
  /** Only in a job. It may take days, and goes on after a restart. */
  sleep(minutes: number): void;
  until(at: number): void;
  /** Sends a worker to do something, and `wait` gives what it brings back. `work` is both. */
  start(task: string, more?: { changes?: string[] }): number;
  wait(worker: number): string;
  /** Waits for whichever of them is done first. */
  waitAny(workers: number[]): { worker: number; report: string };
  /** What arrived for this turn since the last time. Only in a loop. */
  news(): { from: string; text: string }[];
  work(task: string, more?: { changes?: string[] }): string;
}

interface Moments {
  /** Something arrived. Give back what should change of it, or `{ drop: true }`. */
  arrive: (message: { from: string; text: string; trust: "owner" | "team" | "outside"; urgent: boolean; to: string; /** What really came with it, as `attached:ID` each. A line in `text` can be typed by anybody. */ files: string[] }, host: Host) => Gives<{ text?: string; urgent?: boolean; drop?: boolean; /** Said at once to whoever wrote. */ tell?: string } | null | undefined | void>;
  /** A turn starts. The text you give back is added to it. */
  turn: (turn: { text: string; from: string[] }, host: Host) => Gives<string | null | undefined | void>;
  /** A request goes to the model. Give back what should change of it. */
  ask: (request: { system: string; tools: string[]; messages: Message[] }, host: Host) => Gives<{ system?: string; tools?: string[]; messages?: Message[] } | null | undefined | void>;
  /** A tool is about to be used. */
  /** `acts`: others will notice, because it sends, pays or posts. */
  call: (call: { name: string; args: any; acts: boolean }, host: Host) => Gives<{ refuse: string } | { ask: string | (string | number)[]; shows?: string } | null | undefined | void>;
  /** A tool has answered. Give back another text for the agent. */
  result: (result: { name: string; args: any; text: string; outside: boolean }, host: Host) => Gives<string | object | null | undefined | void>;
  /** A turn is about to end with these words. A text you give back sends the agent on. */
  settle: (end: { text: string; step: number }, host: Host) => Gives<string | null | undefined | false | void>;
  /** Something is about to be forgotten: a note, everything with some words, or `all`, because the agent is erased. Do away with what you keep of it elsewhere. */
  forget: (what: { key?: string; note?: string; words?: string; all?: true }, host: Host) => Gives<void>;
}

declare function part(about: About): void;
declare function tool(name: string, description: string, inputs: Inputs, run: (input: any, host: Host) => any, more?: ToolMore): void;
/** The owner types `/name words`, and no model is asked. */
declare function command(name: string, about: string, run: (words: string, host: Host) => any): void;
/** `when` is "08:00", "weekdays 08:00", "monday 08:00" or a number of minutes. */
declare function every(when: string | number, name: string, run: (host: Host) => any): void;
declare function on<M extends keyof Moments>(moment: M, run: Moments[M]): void;
/** Adds a text to what the agent always knows. */
declare function section(text: string): void;
declare function recall(run: (about: { text: string }, host: Host) => any): void;
declare function loop(run: (turn: { text: string; to: string }, host: Host) => any): void;
