import type { ReactNode } from "react";

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="space-y-3 rounded-lg border border-dashed border-border bg-card/60 p-8 text-center">
      <h2 className="text-lg font-bold">{title}</h2>
      {body && <p className="text-sm text-muted-foreground">{body}</p>}
      {action && <div className="flex justify-center">{action}</div>}
    </div>
  );
}
