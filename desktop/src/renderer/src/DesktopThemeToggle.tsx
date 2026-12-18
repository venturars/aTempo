import { useState } from 'react'
import { ThemeToggle } from '@web/shared/ThemeToggle'
import { useText } from './lang/useText'
import { saveTheme } from './theme'

const darkTheme = 'atempo-oscuro'
const lightTheme = 'atempo-claro'

function currentTheme(): string {
  return document.documentElement.getAttribute('data-theme') ?? darkTheme
}

export function DesktopThemeToggle(): React.JSX.Element {
  const t = useText()
  const [theme, setTheme] = useState(currentTheme)

  function toggleTheme(): void {
    const next = theme === lightTheme ? darkTheme : lightTheme
    document.documentElement.setAttribute('data-theme', next)
    saveTheme(next)
    setTheme(next)
  }

  return <ThemeToggle dark={theme === darkTheme} label={t('theme.dark')} onToggle={toggleTheme} />
}
