from harness_part import part, tool, command, serve

# What it is for, and what it needs beyond its own code. The owner sees this before it counts.
part(about="Says hello")


# A tool the model can use. Write "string", "number", "integer", "boolean", "object" or "string[]", and then what it
# is. A `?` after the name makes it optional.
@tool("greet", "Greets someone by name", {"who": "string who to greet", "loud?": "boolean"})
def greet(input, host):
    return f"HELLO {input['who'].upper()}!" if input.get("loud") else f"Hello {input['who']}."


# A command for the owner, that needs no model: /greet Bo
@command("greet", "Says hello")
def greet_command(who, host):
    return f"Hello {who or 'you'}."


# More: @every("weekdays 08:00", "name"), @on("call"), @loop. They are in docs/parts.md.
serve()
