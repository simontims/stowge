import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { RECONNECTED_EVENT, apiRequest } from "./api";

/** Fired in this tab when a change was made outside the page that shows the items. */
const ITEMS_CHANGED_EVENT = "stowge:items-changed";
const DELETE_TOAST_TIMEOUT_MS = 5000;

interface ItemEventHandlers {
  /** An item was added, changed or deleted, here or by someone else. */
  onChanged: (event: Event) => void;
  /** The connection is back. Changes made meanwhile were missed. */
  onReconnected: () => void;
}

/** Follow changes to the items while a page is open. */
export function useItemEvents(handlers: ItemEventHandlers): void {
  const current = useRef(handlers);
  current.current = handlers;

  useEffect(() => {
    let source: EventSource;
    const onChanged = (event: Event) => current.current.onChanged(event);
    const connect = () => {
      // Without the stream the page stays usable, it just does not update by itself.
      source = new EventSource("/api/events/items");
      source.addEventListener("items_changed", onChanged);
    };
    const disconnect = () => {
      source.removeEventListener("items_changed", onChanged);
      source.close();
    };
    // The browser gives up on a stream that was refused (signed out, server restarting).
    const onReconnected = () => {
      disconnect();
      connect();
      current.current.onReconnected();
    };

    connect();
    window.addEventListener(ITEMS_CHANGED_EVENT, onChanged);
    window.addEventListener(RECONNECTED_EVENT, onReconnected);
    return () => {
      window.removeEventListener(ITEMS_CHANGED_EVENT, onChanged);
      window.removeEventListener(RECONNECTED_EVENT, onReconnected);
      disconnect();
    };
  }, []);
}

/** "Item deleted", with Undo. It outlives the page it was deleted on. */
export function showItemDeleted(id: string, name: string): void {
  toast("Item deleted", {
    description: name,
    duration: DELETE_TOAST_TIMEOUT_MS,
    action: {
      label: "Undo",
      onClick: () => {
        apiRequest(`/api/items/${id}/restore`, { method: "POST" })
          .then(() => {
            toast.success("Item restored", { description: name });
            window.dispatchEvent(new Event(ITEMS_CHANGED_EVENT));
          })
          .catch((err: Error) => toast.error("Unable to restore item", { description: err.message }));
      },
    },
  });
}
