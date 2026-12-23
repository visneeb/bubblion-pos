import { useUrlDialog } from "@/shared/hooks/useUrlDialog";

/** Open-state of both dialogs lives in the URL (?adjust=<variantId> / ?history=<variantId>). */
export function useInventoryActions() {
  const adjust = useUrlDialog("adjust");
  const history = useUrlDialog("history");
  return { openAdjust: adjust.open, openHistory: history.open };
}
