part({ about: "The loop, written again", needs: { model: true, tools: ["*"] } })
loop((turn, host) => {
  const talk = [turn.text]
  for (;;) {
    const r = host.ask({ messages: talk, tools: true })
    if (!r.calls.length) return r.text
    talk.push(r, host.run(r.calls))
  }
})
