import { formatBaht } from '@/shared/lib/money'
import { ThemeToggle } from '@/shared/ui/ThemeToggle'

// M0 placeholder shell: proves tokens, fonts, glass and theming. Replaced from M2 on.
export default function App() {
  return (
    <div className="min-h-dvh">
      <header className="glass sticky top-0 flex items-center justify-between px-4 py-3">
        <h1 className="text-xl font-bold">Comic Square POS</h1>
        <ThemeToggle />
      </header>
      <main className="mx-auto max-w-xl space-y-4 p-4">
        <section className="rounded-lg bg-card p-4 shadow-ambient">
          <h2 className="text-lg font-semibold">Sticker pin set</h2>
          <p className="font-mono text-sm text-muted-foreground">CS-PIN-04</p>
          <p className="tabular text-2xl font-bold text-primary">{formatBaht(8500)}</p>
          <span className="mt-2 inline-block rounded-full bg-success-container px-3 py-1 text-sm font-semibold text-success">
            12 in stock
          </span>
        </section>
      </main>
    </div>
  )
}
