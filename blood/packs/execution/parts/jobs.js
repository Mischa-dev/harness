/// <reference path="../../../sdk/typescript/harness.d.ts" />
// What runs in other places, for you: /jobs shows all, /jobs 3 one of them, and /jobs stop 3 ends it. No model is asked.
part({ about: "Shows you the jobs of the pack `execution`, and stops them", needs: { tools: ["*"] } });

command("jobs", "What runs in other places. /jobs 3 is one of them, and /jobs stop 3 ends it", (words, host) => {
  const at = String(host.config.server || "places"), m = /^(stop\s+)?(\d+)$/.exec(words.trim());
  if (words.trim() && !m) return "Say /jobs, /jobs 3 or /jobs stop 3.";
  return host.call(`${at}__${m && m[1] ? "stop" : "job"}`, m ? { number: Number(m[2]) } : {});
});
