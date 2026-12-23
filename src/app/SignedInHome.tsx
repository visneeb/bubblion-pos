import { LogOut } from 'lucide-react'
import type { Profile } from '@/features/auth/api/useProfile'
import { useSignOut } from '@/features/auth/api/useSignOut'
import { cn } from '@/shared/lib/utils'
import { AppHeader } from '@/shared/ui/AppHeader'
import { Button } from '@/shared/ui/Button'

// M2 placeholder: proves the session end to end. The register replaces it in M4.
export function SignedInHome({ profile }: { profile: Profile }) {
  const signOut = useSignOut()
  return (
    <div className="flex min-h-dvh flex-col gap-6 p-4 sm:p-6">
      <AppHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 pb-8">
        <section className="shadow-ambient space-y-5 rounded-lg border border-border/40 bg-card p-6">
          <div className="flex items-center gap-4">
            <div
              aria-hidden
              className="grid size-12 shrink-0 place-items-center rounded-full bg-primary-container text-lg font-bold text-primary-container-foreground"
            >
              {profile.display_name.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-lg font-bold">{profile.display_name}</h2>
              <span
                className={cn(
                  'mt-1 inline-block rounded-full px-3 py-0.5 text-xs font-semibold',
                  profile.role === 'owner' ? 'bg-tertiary text-tertiary-foreground' : 'bg-secondary text-secondary-foreground',
                )}
              >
                {profile.role === 'owner' ? 'Owner' : 'Seller'}
              </span>
            </div>
          </div>
          <p className="text-sm text-muted-foreground">Signed in on this device. The register arrives in a later milestone.</p>
          <Button variant="secondary" onClick={() => signOut.mutate()} disabled={signOut.isPending} className="w-full">
            <LogOut className="size-4" aria-hidden /> Switch seller
          </Button>
        </section>
      </main>
    </div>
  )
}
