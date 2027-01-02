// Runs before the first paint, so the page never flashes the wrong theme.
// The choice ("light", "dark", or nothing for "follow the system") is kept in localStorage
// under "theme"; app.js changes it through window.assistantTheme.
;(() => {
  const system = matchMedia('(prefers-color-scheme: dark)')
  const choice = () => {
    try {
      const saved = localStorage.getItem('theme')
      return saved === 'light' || saved === 'dark' ? saved : 'system'
    } catch {
      return 'system'
    }
  }
  const apply = () => {
    const chosen = choice()
    document.documentElement.dataset.theme = chosen === 'system' ? (system.matches ? 'dark' : 'light') : chosen
  }
  apply()
  system.addEventListener('change', apply)
  window.assistantTheme = {
    get: choice,
    set(value) {
      try {
        if (value === 'system') localStorage.removeItem('theme')
        else localStorage.setItem('theme', value)
      } catch {
        // Private windows may refuse storage: the theme then lasts for this visit only.
      }
      apply()
      if (value !== 'system') document.documentElement.dataset.theme = value
    },
  }
})()
