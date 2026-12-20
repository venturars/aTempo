export function StatWell({
  value,
  label,
  tone = 'plain',
  card = false,
  muteZero = true
}: {
  value: string
  label: string
  tone?: 'plain' | 'warning' | 'error'
  card?: boolean
  muteZero?: boolean
}): React.JSX.Element {
  const amount = Number(value.replace('%', '').trim())
  const quiet = muteZero && amount === 0
  const color = quiet
    ? 'text-base-content/30'
    : tone === 'warning'
      ? 'text-warning'
      : tone === 'error'
        ? 'font-semibold text-error'
        : 'text-base-content'

  return (
    <div
      className={
        card ? 'rounded-box bg-base-100 px-4 py-3 shadow-sm' : 'rounded-box bg-base-200 px-3 py-2'
      }
    >
      <p className={`text-base font-medium tabular-nums ${color}`}>{value}</p>
      <p className="text-xs text-base-content/60">{label}</p>
    </div>
  )
}
