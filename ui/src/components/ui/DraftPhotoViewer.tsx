import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useSwipe } from "../../hooks/useSwipe";
import { moveDraftPhotoFirst, removeDraftPhoto, rotateDraftPhoto, type DraftPhoto } from "../../lib/itemDraft";

interface DraftPhotoViewerProps {
  photos: DraftPhoto[];
  startIndex: number;
  onClose: () => void;
}

const ACTION =
  "min-h-12 flex-1 rounded-lg border border-on-solid/30 px-2 text-sm font-semibold text-on-solid disabled:text-on-solid/40 disabled:cursor-not-allowed";

/** The photos of an item that is not saved yet, full screen, with what can be done to each. */
export function DraftPhotoViewer({ photos, startIndex, onClose }: DraftPhotoViewerProps) {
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

  async function rotate() {
    setRotating(true);
    try {
      await rotateDraftPhoto(photo.id);
    } finally {
      setRotating(false);
    }
  }

  function remove() {
    removeDraftPhoto(photo.id);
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
      <div {...swipe} className="flex min-h-0 flex-1 items-center justify-center">
        <img src={photo.url} alt={`Photo ${index + 1}`} draggable={false} className="max-h-full max-w-full object-contain" />
      </div>
      <div className="flex shrink-0 gap-2.5 px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))]">
        <button
          type="button"
          disabled={index === 0 || rotating}
          onClick={() => {
            moveDraftPhotoFirst(photo.id);
            setWanted(0);
          }}
          className={ACTION}
        >
          Make main
        </button>
        <button type="button" disabled={rotating} onClick={() => void rotate()} className={ACTION}>Rotate</button>
        <button type="button" disabled={rotating} onClick={remove} className={ACTION}>Remove</button>
      </div>
    </div>
  );
}
