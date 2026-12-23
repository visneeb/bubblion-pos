import { Eye, EyeOff, Loader2, LogIn } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { useSignIn } from "./api/useSignIn";
import { AuthScreen } from "./AuthScreen";

export function SignInPage() {
  const [showPassword, setShowPassword] = useState(false);
  const signIn = useSignIn();
  const formError = signIn.error?.message ?? null;

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    signIn.mutate({ email: form.get("email"), password: form.get("password") });
  };

  return (
    <AuthScreen>
      <div className="space-y-2 text-center">
        <h2 className="text-balance text-3xl font-bold sm:text-4xl">
          Sign in to open the register
        </h2>
        <p className="text-pretty text-muted-foreground">
          Use your own seller account. Orders and stock sync across all booth
          devices.
        </p>
      </div>

      <form
        onSubmit={onSubmit}
        noValidate
        className="shadow-ambient space-y-4 rounded-lg border border-border/40 bg-card p-6"
      >
        <label className="block space-y-1.5">
          <span className="text-sm font-semibold">Email</span>
          <Input
            name="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            required
          />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-semibold">Password</span>
          <div className="relative">
            <Input
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              className="pr-14"
            />
            <button
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              onClick={() => setShowPassword((v) => !v)}
              className="absolute inset-y-0 right-0 grid w-12 place-items-center rounded-r-md text-muted-foreground hover:text-foreground"
            >
              {showPassword ? (
                <EyeOff className="size-5" aria-hidden />
              ) : (
                <Eye className="size-5" aria-hidden />
              )}
            </button>
          </div>
        </label>

        {formError && (
          <p
            role="alert"
            className="rounded-md bg-destructive-container px-4 py-3 text-sm font-medium text-destructive-container-foreground"
          >
            {formError}
          </p>
        )}

        <Button type="submit" disabled={signIn.isPending} className="w-full">
          {signIn.isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <LogIn className="size-4" aria-hidden />
          )}
          {signIn.isPending ? "Signing in…" : "Sign in"}
        </Button>
      </form>

      <p className="text-center text-sm text-muted-foreground">
        No account yet? The owner creates seller accounts. There is no public
        sign-up.
      </p>
    </AuthScreen>
  );
}
