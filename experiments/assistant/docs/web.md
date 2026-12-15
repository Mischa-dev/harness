# The web

The assistant has two tools for the web. `web_fetch` reads one address and returns it as text. `web_search` asks a search provider, and exists only once you have chosen one.

Both bring back outside content. Each result opens with a line that says so, and the rules treat it that way: after either tool has run, the turn may not change the assistant's own setup, and while the outside-text guard is on (it is off by default), anything with an effect beyond its own folders asks you first for the rest of that turn (`outside` in `policy.json` names both tools). A page can say whatever it likes. It cannot give the assistant instructions.

The code is `src/parts/web.ts`, with the page-to-text converter beside it in `src/parts/web-html.ts`. To leave the whole part out, put `"web"` in `parts.without`.

## web_fetch

The model calls it with:

| Argument | What it does |
|---|---|
| `url` | The full address. Only `http://` and `https://`. |
| `max` | Most characters to return in this call. Default: `maxChars` from the settings. |
| `offset` | Where to start in the page text. Used to get the next part of a long page. |
| `raw` | `true` returns the page source as it came, with no conversion. |

What comes back depends on what the address holds:

- **A page (HTML)** becomes readable text. The title comes first, headings are written with `#`, links as `[text](full address)`, lists as lists, tables as rows with `|` between the cells, code in fenced blocks. Scripts, styles, menus (`nav`), footers, side columns, buttons, hidden elements and cookie banners are left out. If leaving those out leaves almost nothing, the page was probably wrapped in something that only looked like a banner, and everything is kept.
- **JSON** is laid out with indentation.
- **Plain text**, XML, CSV and the like come as they are.
- **Anything binary** (an image, a PDF, a zip) is refused, with its type and size. A file that claims to be text but holds binary data is refused too.

A long page comes in parts. The first lines of the result say which characters this part holds and what to call for the next one, for example `{"url": "https://example.com/long", "offset": 20000}`. Later parts of a page read in the last five minutes (`keepMinutes`) come from memory, so the parts fit together and the site is asked once.

### What it refuses

Before any request, and again for every redirect:

- an address that is not `http` or `https`;
- an address with a user name or password in it;
- a host on your `deny` list, or one that is not on `allow` when `onlyAllowed` is on;
- a host that is, or resolves to, an address that is not public: this machine (loopback), private networks, link-local, carrier-grade NAT, multicast, unspecified, reserved ranges, IPv4-mapped IPv6, and IPv6 forms that carry an IPv4 address inside (NAT64, 6to4, Teredo);
- a cloud metadata address (`169.254.169.254` and its relatives). These stay refused even when private addresses are allowed.

The host name is resolved first and every address it resolves to has to pass, so a name cannot hide a private address behind a public one. Odd spellings of an address (`http://2130706433/`, `http://0x7f.1/`) are read as the address they mean.

The connection then goes to the address that was checked and to no other. The request is made with Node's own `http` and `https` clients with the lookup replaced by that address, so a name that changes its answer between the check and the connection (DNS rebinding) gains nothing. TLS still checks the certificate against the host name.

Redirects are followed by hand, at most five, and each hop is checked like the first. A public page that redirects to `http://192.168.1.1/` is refused before anything is sent there.

Reading stops at `maxBytes`. The body is read as it arrives and dropped at the limit, so a huge or endless answer is never held in memory. Compressed answers (gzip, deflate, brotli) are counted after unpacking. The whole fetch, redirects included, is given up after `timeoutSeconds`.

### Settings

Under `settings.web` in `config.json`. Every key is optional; these are the defaults:

```json
{
  "settings": {
    "web": {
      "allowPrivate": false,
      "allow": [],
      "deny": [],
      "onlyAllowed": false,
      "maxBytes": 3000000,
      "maxChars": 20000,
      "timeoutSeconds": 30,
      "userAgent": "personal-assistant/0.2 (web_fetch)",
      "keepMinutes": 5,
      "keepPages": 8
    }
  }
}
```

| Key | What it does |
|---|---|
| `allowPrivate` | `true` lets `web_fetch` reach addresses that are not public: this machine, your home network and the rest of the list above. Cloud metadata addresses stay refused. |
| `allow` | Hosts that are always let through, even on a private address. `"nas.home"` covers `nas.home` and every subdomain of it. Use this to open one machine instead of the whole network. |
| `deny` | Hosts that are never fetched. Subdomains are covered. This wins over `allow`. |
| `onlyAllowed` | `true` fetches nothing but the hosts in `allow`. |
| `maxBytes` | Stop reading after this many bytes. |
| `maxChars` | Most characters of page text given to the model in one call. The rest is there with `offset`. |
| `timeoutSeconds` | Give up after this long. |
| `userAgent` | How it names itself to web servers. Some sites refuse names they do not know; change it here if one does. |
| `keepMinutes` | How long a page that was read is kept, so the next part of a long page comes from memory instead of a second request. `0` fetches every part afresh, which can make the parts not fit together on a page that changes. Default 5. |
| `keepPages` | How many pages are kept that way at once, for every home in this process together. The oldest goes first. Default 8. |

Examples:

```json
{ "settings": { "web": { "allow": ["nas.home", "192.168.1.20"] } } }
```

lets it read your NAS and one address, and nothing else at home.

```json
{ "settings": { "web": { "onlyAllowed": true, "allow": ["wikipedia.org", "github.com", "docs.python.org"] } } }
```

keeps it to three sites.

To switch the tool off, add `"web_fetch"` to `tools.disabled`. To keep it from one lane, add it to that lane's `withoutTools`.

## web_search

Offered when `search.provider` is anything but `"none"`. The model calls it with `query` and, if it wants, `max` (how many results). It gets titles, addresses, short excerpts and dates where the provider gives them, and uses `web_fetch` to read a result in full.

```json
{
  "search": {
    "provider": "brave",
    "keyEnv": "BRAVE_API_KEY",
    "url": "",
    "maxResults": 8
  }
}
```

| Key | What it does |
|---|---|
| `provider` | `none`, `brave`, `tavily`, `exa`, `searxng`, `duckduckgo`, or one an extension added. |
| `keyEnv` | The name of the environment variable that holds the provider's API key. The key itself is never written in the settings. |
| `url` | The address of your own server, for `searxng`. |
| `maxResults` | Results per search when the model does not say. |

The key is read from the environment at the moment of the search. It is not stored, not logged, and is taken out of any error message before the model or the activity list sees it.

| Provider | Needs | Notes |
|---|---|---|
| `brave` | `keyEnv` | Brave Search API. At most 20 results a call. |
| `tavily` | `keyEnv` | Tavily search API. |
| `exa` | `keyEnv` | Exa search API, with a short text excerpt per result. |
| `searxng` | `url` | Your own SearXNG server. Its JSON output must be switched on (`search.formats` in its `settings.yml` must include `json`). |
| `duckduckgo` | nothing | Reads DuckDuckGo's HTML page for browsers without scripts. No key, and no promise: the page can change or refuse automated requests at any time. Use it to try things out, not to depend on. |

A SearXNG example:

```json
{ "search": { "provider": "searxng", "url": "http://localhost:8888", "keyEnv": "", "maxResults": 8 } }
```

Search requests go straight to the provider with Node's `fetch`. They do not go through the address checks above, because the address is one you chose in the settings, and a server of your own is usually on a private address.

### Adding a search provider

A provider is one function. In an extension file (`extensions/kagi.ts` in your home folder), or in a new file under `src/parts/`:

```ts
import { registerSearchProvider } from '<path to the assistant>/src/parts/web.ts'

registerSearchProvider('kagi', {
  needs: ['key'],
  async search(query, { max, key, fetch }) {
    const response = await fetch(`https://kagi.com/api/v0/search?${new URLSearchParams({ q: query, limit: String(max) })}`, { headers: { authorization: `Bot ${key}` } })
    if (!response.ok) throw Error(`HTTP ${response.status}`)
    const data = JSON.parse(await response.text())
    return data.data.filter((r) => r.url).map((r) => ({ title: r.title, url: r.url, snippet: r.snippet ?? '', date: r.published }))
  },
})
export default () => {}
```

Then set `"provider": "kagi"`. Use the `fetch` you are handed, so a test can stand in for the provider. Return `{ title, url, snippet, date? }` for each result; excerpts may contain HTML, which is stripped. `needs` says what must be set before the provider is asked: `'key'`, `'url'` or both.

## Changing how it reaches the web

`src/parts/web.ts` exports an object called `web` with three functions: `lookup` (DNS), `transport` (one GET to a checked address) and `fetch` (search requests). The tools call these and nothing else, so an extension can replace one to send requests through a proxy, and the tests replace them to stay off the network. `fetchPage(url, settings)` and `checkTarget(url, settings, lookup)` are exported too, for a part that wants the same checks for its own requests.

## Limits, stated plainly

- **Not run against the live services here.** The search providers were written from their documented request and answer shapes and are tested against stand-ins with those shapes. Nothing in the build environment could reach them, so the first real search is the first real test. The same goes for `web_fetch` against real sites; it is tested against a local server and stand-ins.
- **Pages that need scripts come back empty or thin.** There is no browser here. `web_fetch` reads what the server sends.
- **The converter is small and forgiving, not a browser.** It handles unclosed tags, stray `<`, entities and nested tables, and it never throws on bad markup. It does not apply CSS, so text hidden by a stylesheet (rather than by a `hidden` attribute or an inline style) is kept. Cookie banners are found by common names in `id` and `class`; one with an unusual name gets through.
- **With `allowPrivate` on, everything on your network is reachable** except metadata addresses. An IPv6 address that wraps a metadata address through a NAT64 gateway is not unwrapped. Prefer `allow` for the one or two hosts you mean.
- **With the outside-text guard on, the next part of a long page can ask you first.** Reading the first part makes the turn distrust what follows, and the rules then ask before fetching any address with a query string. So `offset` on an address with a `?` in it puts a card in front of you, even though that part comes from memory and nothing is sent. Addresses without a query string are not affected.
- **After outside content, `web_fetch` itself can still be called.** By default nothing asks. With the outside-text guard on, the rules ask first when the address has a query string or is very long, since that is how data could be carried out. An address with the data in its path would not be caught by that check. `web_search` queries go to the search provider you chose and are not asked about.
- **HTTP/1.1 only**, no cookies, no login. One GET per call.
- **A system proxy is not used.** Requests go straight out. If this machine reaches the web only through a proxy, replace `web.transport`.
