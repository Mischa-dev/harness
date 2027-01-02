// /research takes a question apart, sends a worker after each piece, and puts together what they bring back. It may take an
// hour, and goes on where it was when the harness was stopped in between.
import { part, command, serve, Failed } from "./harness-part.mjs";

part({ about: "Answers a big question with several workers", needs: { model: true, tools: ["delegate", "say"] } });

/** Asks for a list, and once more if there is none in the answer. */
function questions(host: Host, about: string): string[] {
  const messages: (string | Message)[] = [`${about}\n\nWhich two to four smaller questions have to be answered first? Give a JSON list of texts, and nothing else.`];
  for (let tries = 0; tries < 2; tries++) {
    const reply = host.ask({ messages, max_output: 1000 });
    try {
      const all = JSON.parse(reply.text.slice(reply.text.indexOf("["), reply.text.lastIndexOf("]") + 1));
      if (Array.isArray(all) && all.length && all.every(q => typeof q === "string")) return all.slice(0, 4);
    } catch {}
    messages.push(reply, "That isn't a JSON list of texts. Only the list, please.");
  }
  throw new Failed("I couldn't take the question apart");
}

command("research", "Looks into a question with several workers", (question, host) => {
  if (!question) return "What should I look into? Write /research and your question.";
  const all = questions(host, question);
  host.say(`I look into ${all.length} things:\n${all.map(q => `- ${q}`).join("\n")}`);
  // They work at the same time. Waiting for one doesn't hold up the others.
  const workers = all.map(q => host.start(`Find out: ${q}\nAnswer in a few sentences, and say how sure you are.`));
  const found = workers.map((w, i) => `${all[i]}\n${host.wait(w)}`);
  return host.ask(`${question}\n\nThis was found out:\n\n${found.join("\n\n")}\n\nAnswer the question from this, briefly, and say what is still open.`).text;
});

serve();
