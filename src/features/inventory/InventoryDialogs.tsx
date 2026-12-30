import { useUrlDialog } from "@/shared/hooks/useUrlDialog";
import { Dialog } from "@/shared/ui/Dialog";
import { AdjustForm } from "./AdjustDialog";
import { HistoryList } from "./HistoryList";

// Mount once per screen that lists variants.
export function InventoryDialogs() {
  const adjust = useUrlDialog("adjust");
  const history = useUrlDialog("history");
  const historyId = adjust.id ? null : history.id; // one dialog at a time, even if both params were typed in
  return (
    <>
      <Dialog
        open={adjust.id !== null}
        onClose={adjust.close}
        title="Adjust stock"
      >
        {adjust.id && (
          <AdjustForm
            key={adjust.id}
            variantId={adjust.id}
            onDone={adjust.close}
          />
        )}
      </Dialog>
      <Dialog
        open={historyId !== null}
        onClose={history.close}
        title="Stock history"
      >
        {historyId && <HistoryList variantId={historyId} />}
      </Dialog>
    </>
  );
}
