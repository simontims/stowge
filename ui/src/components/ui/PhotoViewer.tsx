import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useSwipe } from "../../hooks/useSwipe";

export interface ViewerPhoto {
  id: string | number;
  url: string;
  /** A turn that is not saved in the file yet: 0, 90, 180 or 270 degrees clockwise. */
  rotation?: number;
}

interface PhotoViewerProps {
  photos: ViewerPhoto[];
  startIndex: number;
  onClose: () => void;
  /** Leave out to only look. */
  actions?: {
    /** Puts the photo first. */
    makeMain: (index: number) => void;
    rotate: (index: number) => void | Promise<void>;
    remove: (index: number) => void;
  };
}

const ACTION =
  "min-h-12 flex-1 rounded-lg border border-on-solid/30 px-2 text-sm font-semibold text-on-solid disabled:text-on-solid/40 disabled:cursor-not-allowed";

/** An item's photos, full screen on a phone. The owner gives it its own history entry, so Back closes it. */
export function PhotoViewer({ photos, startIndex, onClose, actions }: PhotoViewerProps) {
  const [wanted, setWanted] = useState(startIndex);
  const [rotating, setRotating] = useState(false);
  const index = Math.min(wanted, photos.length - 1);
  const photo = photos[index];
  const swipe = useSwipe({
    onPrev: () => setWanted(Math.max(0, index - 1)),
    onNext: () => setWanted(Math.min(photos.length - 1, index + 1)),
  });
  const closeButton = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!photo) return null;

  const rotation = photo.rotation ?? 0;
  const sideways = rotation % 180 !== 0;

  async function rotate() {
    setRotating(true);
    try {
      await actions?.rotate(index);
    } finally {
      setRotating(false);
    }
  }

  function remove() {
    actions?.remove(index);
    if (photos.length === 1) onClose();
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-50 flex flex-col bg-scrim">
      <div className="flex h-14 shrink-0 items-center justify-between pl-4 pr-1.5 text-on-solid">
        <span role="status">{index + 1} / {photos.length}</span>
        <button ref={closeButton} type="button" aria-label="Close photo" onClick={onClose} className="grid size-12 place-items-center">
          <X size={24} aria-hidden />
        </button>
      </div>
      <div {...swipe} className="flex min-h-0 flex-1 items-center justify-center overflow-hidden [container-type:size]">
        <img
          src={photo.url}
          alt={`Photo ${index + 1}`}
          draggable={false}
          // Turned a quarter, its width has to fit the height of the screen, and the other way round.
          className={`object-contain ${sideways ? "max-h-[100cqw] max-w-[100cqh]" : "max-h-[100cqh] max-w-[100cqw]"}`}
          style={rotation ? { transform: `rotate(${rotation}deg)` } : undefined}
        />
      </div>
      {actions && (
        <div className="flex shrink-0 gap-2.5 px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            disabled={index === 0 || rotating}
            onClick={() => {
              actions.makeMain(index);
              setWanted(0);
            }}
            className={ACTION}
          >
            Make main
          </button>
          <button type="button" disabled={rotating} onClick={() => void rotate()} className={ACTION}>Rotate</button>
          <button type="button" disabled={rotating} onClick={remove} className={ACTION}>Remove</button>
        </div>
      )}
    </div>
  );
}
