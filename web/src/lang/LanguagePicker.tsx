import { Button, ButtonGroup } from 'atempo-ui'
import { useLanguageStore } from './languageStore'
import { languages, messages } from './messages'
import { useText } from './useText'

export function LanguagePicker({ size = 'sm' }: { size?: 'sm' | 'xs' }): React.JSX.Element {
  const t = useText()
  const lang = useLanguageStore((state) => state.lang)
  const choose = useLanguageStore((state) => state.choose)
  return (
    <ButtonGroup role="group" aria-label={t('language.title')}>
      {languages.map((language) => (
        <Button
          type="button"
          key={language}
          lang={language}
          aria-pressed={lang === language}
          size={size}
          tone={lang === language ? 'primary' : undefined}
          className={size === 'xs' ? undefined : 'min-w-24'}
          onClick={() => choose(language)}
        >
          {messages[language].language.name}
        </Button>
      ))}
    </ButtonGroup>
  )
}
