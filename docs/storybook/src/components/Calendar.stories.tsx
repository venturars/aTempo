import type { Meta, StoryObj } from '@storybook/react-vite'
import { DayPicker } from 'react-day-picker'
import { es } from 'react-day-picker/locale'
import 'react-day-picker/style.css'
import { Frame, Section } from '../gallery'
const meta = {
  title: 'Entrada/Calendar'
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const month = new Date(2026, 10, 1)

const range = { from: new Date(2026, 10, 2), to: new Date(2026, 10, 6) }

const days = [
  new Date(2026, 10, 3),
  new Date(2026, 10, 5),
  new Date(2026, 10, 10),
  new Date(2026, 10, 12)
]

export const Gallery: Story = {
  render: () => (
    <Frame>
      <Section title="Intervalo">
        <DayPicker
          className="react-day-picker"
          locale={es}
          mode="range"
          hideNavigation
          defaultMonth={month}
          selected={range}
        />
      </Section>
      <Section title="Varias fechas sueltas">
        <DayPicker
          className="react-day-picker"
          locale={es}
          mode="multiple"
          hideNavigation
          defaultMonth={month}
          selected={days}
        />
      </Section>
    </Frame>
  )
}
