import { useCallback } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";

// A dialog whose open state lives in the URL (?name=<id>): reload restores it and
// browser back/forward opens and closes it. Opening pushes a history entry.
// Closing goes back if this app pushed the entry, otherwise it removes the param in place.
export function useUrlDialog(name: string) {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const id = params.get(name);

  const open = useCallback(
    (value: string) => {
      const next = new URLSearchParams(location.search);
      next.delete("adjust");
      next.delete("history"); // one dialog at a time
      next.set(name, value);
      void navigate(
        { search: `?${next.toString()}` },
        { state: { pushedBy: name } },
      );
    },
    [location.search, name, navigate],
  );

  const close = useCallback(() => {
    if ((location.state as { pushedBy?: string } | null)?.pushedBy === name) {
      void navigate(-1);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete(name);
    setParams(next, { replace: true });
  }, [location.state, name, navigate, params, setParams]);

  return { id, open, close };
}
