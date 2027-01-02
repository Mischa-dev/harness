/// <reference path="../../../sdk/typescript/harness.d.ts" />
// Searching the web with Brave's search, which has a free tier. To read what it finds, give the agent the server
// `harness page` too. The key stays with the broker, in broker.settings:
//
//   route search
//   upstream https://api.search.brave.com
//   key_header x-subscription-token
//   key_file /home/you/.harness/search.key
part({ about: "Searches the web", needs: { reach: ["api.search.brave.com"], secrets: ["search"] } });

const plain = s => String(s || "").replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

tool("search", "Search the web. Gives titles, addresses and a few words of each. Ask one thing at a time, in the words a good page would use.", {
  words: "string", "age?": ["day", "week", "month", "year"], "most?": "integer how many, up to 10",
}, ({ words, age, most }, host) => {
  const fresh = age ? `&freshness=p${age[0]}` : "";
  const r = host.fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(words)}&count=${Math.min(Math.max(most || 6, 1), 10)}${fresh}`, { secret: "search" });
  if (r.status === 429) throw new Error("too many searches for now. Try again in a minute");
  if (r.status !== 200) throw new Error(`the search answered with ${r.status}`);
  const found = (r.json().web || {}).results || [];
  return found.length ? found.map(f => `${plain(f.title)}\n${f.url}${f.age ? `\n${f.age}` : ""}\n${plain(f.description)}`).join("\n\n") : "Nothing was found.";
}, { reads: true });
