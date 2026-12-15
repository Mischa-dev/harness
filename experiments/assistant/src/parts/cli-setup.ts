// "setup": the onboarding at the command line, and the way to change the basics later. It walks
// the same steps as the dashboard's Welcome (src/onboarding/steps.ts), takes any of them as
// flags, shows everything before it saves, and says how to start. The flow is in
// src/cli/setup.ts; the steps, and how each answer is written, are in src/onboarding/.

import { command } from '../cli/io.ts'
import { runSetup } from '../cli/setup.ts'

command({
  name: 'setup',
  usage:
    'setup [--yes] [--name N] [--owner N] [--timezone TZ] [--engine E] [--model provider/id] [--background-model provider/id] [--preset NAME[,NAME]] [--power full|guarded|careful|locked-down] [--ask KIND[,KIND]] [--never KIND[,KIND]] [--do KIND[,KIND]] [--initiative 1-4] [--quiet-hours 23:00-08:00|none] [--messages-per-day N] [--daily-cost N] [--monthly-cost N] [--telegram-token-env NAME --telegram-chat ID | --no-telegram] [--morning 08:15|off] [--watch-feed URL]',
  summary: 'Set up a new assistant, or go through the setup again: the same questions as Welcome on the dashboard',
  group: 'Set up',
  details:
    'It asks, one step at a time and most important first: its name, yours and your timezone; which model it thinks with (it checks the sign-in and says what to run if there is none); what kind of assistant you want (the presets, each with its line); how much it does by itself (full power, the default, with no approval cards at all; full power with the outside-text guard; careful; locked down); ' +
    'what it may do alone, per kind of action (run commands, delete, push and deploy, install, send as you, pay, browse, start coding agents, change itself, tune itself, act after reading other people\'s text), each "do it", "ask me first" or "never", preselected from the level; how much it starts on its own; quiet hours and how many messages a day; what it may spend; where it reaches you and the morning brief; and feeds to watch. ' +
    'Then it shows all of it in plain words, marking what differs from a new assistant, and writes nothing until you say yes. A choice that matches the level writes nothing extra; ask me first and never are written as rules in policy.json, the rest as settings. ' +
    '--ask, --never and --do take kinds of action by id: commands, delete, push, install, send, pay, browser, agents, self, tuning, outside. Any question given as a flag is not asked. --yes asks nothing and keeps everything else as it is, which suits scripts. ' +
    'It is safe to run again: it starts from this home\'s answers and changes only what you change. Secrets are never asked for: Telegram wants the name of the environment variable that holds the bot token. docs/onboarding.md has every step and how it is written.',
  examples: [
    'setup',
    'setup --home ~/work-assistant',
    'setup --yes --name Nyx --owner Sam --timezone Europe/Amsterdam',
    'setup --preset chief-of-staff',
    'setup --yes --power careful',
    'setup --yes --ask send,pay --never delete',
    'setup --yes --preset coach --preset short-answers',
    'setup --yes --preset none',
    'setup --yes --model openai/gpt-5 --initiative 3 --daily-cost 5',
    'setup --yes --telegram-token-env TELEGRAM_BOT_TOKEN --telegram-chat 123456 --morning 07:30',
    'setup --yes --quiet-hours none --messages-per-day 5',
    'setup --yes --watch-feed https://example.com/feed.xml',
  ],
  run: ({ paths, args }) => runSetup(paths, args),
})
