import { useLanguageStore } from './languageStore'
import { languages, messages } from './messages'
import { useText } from './useText'

export function LanguagePicker({ size = 'sm' }: { size?: 'sm' | 'xs' }): React.JSX.Element {
  const t = useText()
  const lang = useLanguageStore((state) => state.lang)
  const choose = useLanguageStore((state) => state.choose)
  return (
    <div className="join" role="group" aria-label={t('language.title')}>
      {languages.map((language) => (
        <button
          type="button"
          key={language}
          lang={language}
          aria-pressed={lang === language}
          className={`btn join-item ${size === 'xs' ? 'btn-xs' : 'btn-sm min-w-24'} ${lang === language ? 'btn-primary' : ''}`}
          onClick={() => choose(language)}
        >
          {messages[language].language.name}
        </button>
      ))}
    </div>
  )
}
