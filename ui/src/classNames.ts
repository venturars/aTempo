// Une las clases que llegan, sin las vacías: classNames('btn', isSmall && 'btn-sm', className).
export function classNames(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}
