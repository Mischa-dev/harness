// Copy to context.js in nib's folder, then run: hearth set context own
//
// Runs before each message. Available: brief(), notes({limit}),
// messages({limit}), search({words, limit}). Return the references you want.
// A passage looks like { id, kind, at, day, text, days: [from, to] | undefined }.

const { question, now } = await brief();
const saved = await notes({ limit: 200 });

// Whatever was said about today comes first, then notes that share a word.
const today = saved.filter(n => n.days && n.days[0] <= now.day && now.day <= n.days[1]);
const related = (await search({ words: question + " " + today.map(n => n.text).join(" "), limit: 8 }));
const recent = await messages({ limit: 6 });

return { use: [...today, ...related, ...recent].map(p => p.id) };
