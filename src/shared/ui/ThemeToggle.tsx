import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/shared/hooks/useTheme";

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const nextTheme = theme === "dark" ? "light" : "dark";
  const Icon = nextTheme === "dark" ? Moon : Sun;

  return (
    <button
      type="button"
      aria-label={`Switch to ${nextTheme} theme`}
      title={`Switch to ${nextTheme} theme`}
      onClick={() => setTheme(nextTheme)}
      className="glass grid size-11 place-items-center rounded-full text-muted-foreground transition-colors duration-100 ease-out hover:bg-accent hover:text-foreground"
    >
      <Icon className="size-5" aria-hidden="true" />
    </button>
  );
}
