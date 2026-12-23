import type { ReactNode } from "react";
import { AppHeader } from "@/shared/ui/AppHeader";

// Shared frame for every pre-register screen: glass header, centered content.
export function AuthScreen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col gap-6 p-4 sm:p-6">
      <AppHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 pb-8">
        {children}
      </main>
    </div>
  );
}
