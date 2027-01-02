"""Says how likely rain is. The place comes from the owner: harness part set rain city Berlin"""
from harness_part import part, tool, host, serve, Failed

part(about="Says how likely rain is", needs={"reach": ["wttr.in"]})


@tool("rain", "How likely it is to rain, in percent for each part of a day",
      {"day": ["today", "tomorrow"], "city?": "string only if it isn't the usual one"}, reads=True)
def rain(input, host):
    city = input.get("city") or host.config.get("city")
    if not city: raise Failed("I don't know where. The owner can say it with `harness part set rain city Berlin`")
    page = host.fetch(f"https://wttr.in/{city.replace(' ', '+')}?format=j1")
    if page.status != 200: raise Failed(f"the weather service answers with {page.status}")
    day = page.json()["weather"][0 if input["day"] == "today" else 1]
    # Only numbers and words of its own leave this part. So nobody has to read them first.
    return {name: int(day["hourly"][at]["chanceofrain"]) for name, at in {"morning": 3, "afternoon": 5, "evening": 7}.items()}


serve()
