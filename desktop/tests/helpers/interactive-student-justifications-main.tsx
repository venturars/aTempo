import '@renderer/styles/app.css'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { useLanguageStore } from '@renderer/lang/languageStore'
import { StudentJustifications } from '@renderer/panel/StudentJustifications'
import { studentJustificationRows } from './studentJustificationRows'

useLanguageStore.setState({ choice: 'es', lang: 'es', region: 'es-ES' })

const main = document.querySelector('main')
if (main === null) {
  throw new Error('Missing <main> mount point')
}

createRoot(main).render(createElement(StudentJustifications, { entries: studentJustificationRows }))
