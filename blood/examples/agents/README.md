# Agents in Git

A repository with three agents that share what they have in common. [docs/agents.md](../../docs/agents.md) explains all of it.

| | |
| --- | --- |
| [news](news/agent.md) | reads papers, wakes by itself on weekdays, has a skill |
| [coder](coder/agent.md) | changes code, and isn't done before your tests hold |
| [notes.md](notes.md) | a whole agent in one file |
| [shared/careful](shared/careful/agent.md) | what news and coder are based on |
| [shared/parts/shelf.js](shared/parts/shelf.js) | a reading list. news and coder both have it |
| [check.yml](check.yml) | how GitHub looks at all of this with each change, without a key. [checks/agents](../../checks/agents/README.md) asks for more |

```sh
harness agent validate .
harness agent plan news
harness agent run ./news
```
