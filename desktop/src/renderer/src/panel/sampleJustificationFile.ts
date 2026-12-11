import { text } from '../lang/useText'
import { course } from './roster'

export function downloadSampleJustification(name: string, when: string): void {
  const note = [
    text('panel.marks.sampleNoteTitle'),
    name,
    when,
    course.name,
    text('panel.marks.sampleNoteWarning')
  ].join('\n')
  const url = URL.createObjectURL(new Blob([note], { type: 'text/plain' }))
  const link = document.createElement('a')
  const slug = `${name}-${when}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
  link.href = url
  link.download = text('panel.marks.sampleNoteFile', { slug })
  link.click()
  URL.revokeObjectURL(url)
}