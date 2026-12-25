import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  defaultDropAnimationSideEffects,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { JaPhrase } from "@/components/JaPhrase.tsx";
import { t, type Locale } from "../i18n.ts";
import { PHOTO_MAX_COUNT } from "../photo-list.ts";
import { playbackPositions } from "../timeline.ts";
import {
  getPhotoThumbsHandlers,
  getPhotoThumbsState,
  subscribePhotoThumbs,
  type ThumbPhoto,
} from "../photo-thumbs-store.ts";

/** タッチは長押しして浮かせてから。スクロールとぶつからないようにする。 */
export const THUMB_LONG_PRESS_MS = 400;

const dropAnimation = {
  duration: 180,
  easing: "ease",
  sideEffects: defaultDropAnimationSideEffects({
    styles: { active: { opacity: "0.28" } },
  }),
};

export function PhotoThumbs({ locale }: { locale: Locale }) {
  const { photos, locked } = useSyncExternalStore(
    subscribePhotoThumbs,
    getPhotoThumbsState,
    getPhotoThumbsState,
  );
  const [items, setItems] = useState<ThumbPhoto[]>(() => [...photos]);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    setItems([...photos]);
  }, [photos]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: THUMB_LONG_PRESS_MS, tolerance: 8 },
    }),
  );

  const ids = useMemo(() => items.map((photo) => photo.id), [items]);
  const activePhoto = items.find((photo) => photo.id === activeId);
  const activeIndex = activePhoto ? items.findIndex((photo) => photo.id === activeId) : -1;
  const empty = items.length === 0;
  const atCap = items.length >= PHOTO_MAX_COUNT;

  const moveBy = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = arrayMove(items, from, to);
    setItems(next);
    getPhotoThumbsHandlers().onReorder(next.map((photo) => photo.id));
  };

  const onDragStart = (event: DragStartEvent) => {
    if (locked) return;
    setActiveId(String(event.active.id));
    try {
      navigator.vibrate?.(15);
    } catch {
      // vibrate が拒否されても並べ替えは続ける
    }
  };

  const onDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    if (locked || !over || active.id === over.id) return;
    const from = items.findIndex((photo) => photo.id === active.id);
    const to = items.findIndex((photo) => photo.id === over.id);
    if (from < 0 || to < 0 || from === to) return;
    const next = arrayMove(items, from, to);
    setItems(next);
    getPhotoThumbsHandlers().onReorder(next.map((photo) => photo.id));
  };

  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setActiveId(null)}
      >
        <SortableContext items={ids} strategy={rectSortingStrategy}>
          <div
            className="thumbs"
            id="thumbs"
            hidden={empty}
            role="list"
            aria-label={t(locale, "makerThumbsLabel")}
            aria-describedby="thumbsHint"
          >
            {items.map((photo, index) => (
              <SortableThumb
                key={photo.id}
                photo={photo}
                index={index}
                photoCount={items.length}
                locale={locale}
                locked={locked}
                onRemove={() => getPhotoThumbsHandlers().onRemove(photo.id)}
                onMove={(delta) => moveBy(index, index + delta)}
              />
            ))}
            <AddThumbButton locale={locale} locked={locked} atCap={atCap} />
          </div>
        </SortableContext>
        <DragOverlay
          className="thumb-drag-overlay"
          adjustScale={false}
          dropAnimation={dropAnimation}
        >
          {activePhoto ? (
            <ThumbFace
              photo={activePhoto}
              index={activeIndex < 0 ? 0 : activeIndex}
              photoCount={items.length}
              locale={locale}
              floating
            />
          ) : null}
        </DragOverlay>
      </DndContext>
      <JaPhrase
        id="thumbsHint"
        className="thumbs-hint"
        locale={locale}
        hidden={empty}
        text={atCap ? t(locale, "makerThumbsHintFull", { n: PHOTO_MAX_COUNT }) : t(locale, "makerThumbsHint")}
      />
    </>
  );
}

function openPhotoPicker(): void {
  const picker = document.querySelector<HTMLInputElement>("#picker");
  if (!picker || picker.disabled) return;
  picker.click();
}

function AddThumbButton({
  locale,
  locked,
  atCap,
}: {
  locale: Locale;
  locked: boolean;
  atCap: boolean;
}) {
  return (
    <button
      type="button"
      className={atCap ? "thumb-add is-cap" : "thumb-add"}
      disabled={locked || atCap}
      aria-label={atCap ? t(locale, "makerPhotosAtCap", { n: PHOTO_MAX_COUNT }) : t(locale, "makerAddPhotos")}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onClick={() => {
        if (!locked && !atCap) openPhotoPicker();
      }}
    >
      {atCap ? (
        <span className="thumb-add-cap" aria-hidden="true">
          {PHOTO_MAX_COUNT}
        </span>
      ) : (
        <PlusIcon />
      )}
    </button>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M12 5v14M5 12h14"
        fill="none"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SortableThumb({
  photo,
  index,
  photoCount,
  locale,
  locked,
  onRemove,
  onMove,
}: {
  photo: ThumbPhoto;
  index: number;
  photoCount: number;
  locale: Locale;
  locked: boolean;
  onRemove: () => void;
  onMove: (delta: number) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: photo.id,
    disabled: locked,
  });

  return (
    <div
      ref={setNodeRef}
      className={isDragging ? "thumb is-placeholder" : "thumb"}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-photo-id={photo.id}
      data-photo-name={photo.name}
      aria-label={t(locale, "makerPhotoItem", { n: index + 1 })}
      {...attributes}
      {...listeners}
      tabIndex={locked ? -1 : 0}
      onKeyDown={(event) => {
        if (locked) return;
        if (event.target instanceof Element && event.target.closest(".thumb-remove")) return;
        const moveFocused = (delta: number) => {
          event.preventDefault();
          const cell = event.currentTarget;
          onMove(delta);
          // DOM の並べ替えだけでは、フォーカスが画面外に移っても自動でスクロールしない。
          requestAnimationFrame(() => {
            if (document.activeElement === cell) cell.scrollIntoView({ block: "nearest", inline: "nearest" });
          });
        };
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          // 列数は画像や画面の向きではなく、実際に折り返した位置から調べる。
          const list = event.currentTarget.parentElement;
          if (!list) return;
          const cells = [...list.querySelectorAll<HTMLElement>("[data-photo-id]")];
          const columns = cells.findIndex((cell) => cell.offsetTop !== cells[0].offsetTop);
          if (columns <= 0) return;
          moveFocused(event.key === "ArrowUp" ? -columns : columns);
          return;
        }
        if (event.key === "ArrowLeft") {
          moveFocused(-1);
          return;
        }
        if (event.key === "ArrowRight") {
          moveFocused(1);
          return;
        }
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          onRemove();
        }
      }}
    >
      <ThumbFace
        photo={photo}
        index={index}
        photoCount={photoCount}
        locale={locale}
        locked={locked}
        onRemove={onRemove}
      />
    </div>
  );
}

function ThumbFace({
  photo,
  index,
  photoCount,
  locale,
  locked = false,
  floating = false,
  onRemove,
}: {
  photo: ThumbPhoto;
  index: number;
  photoCount: number;
  locale: Locale;
  locked?: boolean;
  floating?: boolean;
  onRemove?: () => void;
}) {
  const face = (
    <>
      <img src={photo.thumbUrl} alt={photo.name.trim() || t(locale, "makerPhotoAlt", { n: index + 1 })} draggable={false} />
      <span className="thumb-indexes" aria-hidden="true">
        {playbackPositions(index, photoCount).map((position) => (
          <span key={position} className="thumb-index">
            {position}
          </span>
        ))}
      </span>
      {floating || !onRemove ? null : (
        <button
          type="button"
          className="thumb-remove"
          aria-label={t(locale, "makerRemovePhoto", { n: index + 1 })}
          disabled={locked}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!locked) onRemove();
          }}
        >
          ×
        </button>
      )}
    </>
  );
  if (floating) return <div className="thumb thumb-float">{face}</div>;
  return face;
}
