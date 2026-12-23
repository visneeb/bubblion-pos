import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme, type ThemeSetting } from "@/shared/hooks/useTheme";
import { cn } from "@/shared/lib/utils";

const OPTIONS: { value: ThemeSetting; label: string; Icon: typeof Sun }[] = [
  { value: "light", label: "Light theme", Icon: Sun },
  { value: "dark", label: "Dark theme", Icon: Moon },
  { value: "system", label: "System theme", Icon: Monitor },
];

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className="glass inline-flex rounded-full p-1"
    >
      {OPTIONS.map(({ value, label, Icon }) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          aria-label={label}
          onClick={() => setTheme(value)}
          className={cn(
            "grid size-11 place-items-center rounded-full transition-colors duration-100 ease-out",
            theme === value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:bg-accent",
          )}
        >
          <Icon className="size-5" />
        </button>
      ))}
    </div>
  );
}
