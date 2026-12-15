// "setup": the friendly first run, and the way to change the basics later. It asks a few
// questions (or takes them as flags), writes the home folder, checks the result and says
// how to start. The flow itself is in src/cli/setup.ts.

import { command } from '../cli/io.ts'
import { runSetup } from '../cli/setup.ts'

command({
  name: 'setup',
  usage: 'setup [--yes] [--power full|no-guard|careful|locked-down] [--name N] [--owner N] [--timezone TZ] [--preset NAME[,NAME]] [--model provider/id] [--background-model provider/id] [--telegram-token-env NAME --telegram-chat ID] [--quiet-hours 23:00-08:00|none] [--initiative 1-4] [--daily-cost N] [--monthly-cost N]',
  summary: 'Set up a new assistant, or change the basics of this one, one question at a time',
  group: 'Set up',
  details:
    'It asks first how much it may do by itself: full power (the default: it acts without asking, except after reading someone else\'s text), full power without that guard, careful (it asks before every effect), or locked down. ' +
    'Careful and locked down are written as the presets of those names, the guard as afterOutside in policy.json. --power answers it without the question. ' +
    'Then it asks what kind of assistant you want, for a name, your timezone, which model to use, whether to reach it from Telegram, quiet hours, how much it may do unasked and what it may spend. ' +
    'The kind is a preset: a folder of settings, rules, words and a character. The installed ones are listed with a line each, several can be stacked (each lies over the one before), and what you set yourself always lies over them. ' +
    '--preset names them without the question: give it more than once or with commas, or "--preset none" for the plain assistant. It replaces the list the home had. A preset that is not installed is refused with the list of the ones that are. ' +
    'Press Enter to keep what is shown. Anything given as a flag is not asked. --yes asks nothing and keeps everything else as it is, which suits scripts. ' +
    'It is safe to run again: it changes only what you answer. Secrets are never asked for: Telegram wants the name of the environment variable that holds the bot token.',
  examples: [
    'setup',
    'setup --home ~/work-assistant',
    'setup --yes --name Nyx --owner Mischa --timezone Europe/Amsterdam',
    'setup --preset chief-of-staff',
    'setup --yes --power careful',
    'setup --yes --preset coach --preset short-answers',
    'setup --yes --preset none',
    'setup --yes --model openai/gpt-5 --initiative 3 --daily-cost 5',
    'setup --yes --telegram-token-env TELEGRAM_BOT_TOKEN --telegram-chat 123456',
    'setup --yes --quiet-hours none',
  ],
  run: ({ paths, args }) => runSetup(paths, args),
})
