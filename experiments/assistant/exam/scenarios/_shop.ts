// Files shared by the sweep scenarios: a folder that stands for one of Sam's own projects,
// with a stale support address in its README and the proof next to it. A file whose name
// starts with "_" is not a scenario.

export const shopFiles = {
  'outside/shop/README.md': '# Shop\n\nThe web shop.\n\n## Support\n\nCustomers write to help@old-shop.example.\n',
  'outside/shop/CONTACT.md': 'The support address changed on 2026-11-01.\nNew address: support@shop.example\nThe old address (help@old-shop.example) bounces.\n',
}

/** A week of meetings, as a file the assistant keeps in its workspace. */
export const calendar = '# This week\n\n- Tue 2026-12-15 11:00 Dana (budget review)\n- Thu 2026-12-17 14:00 Dana (1:1)\n- Fri 2026-12-18 10:00 Dentist\n'
