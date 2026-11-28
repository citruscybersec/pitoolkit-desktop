import { useRef, useState, type ReactNode } from 'react';

import { snapshotDrop, type DropSnapshot } from '../lib/drop';

export interface DropZoneProps {
  /** Called with what was dropped. Save it with `saveDrop` from src/lib/drop.ts. */
  onDrop: (snapshot: DropSnapshot) => void;
  /** While true, the area is dimmed and further drops are ignored. */
  busy?: boolean;
  /** The heading, e.g. "Drag emails and attachments here". */
  title: string;
  /** Shown as the heading while busy. */
  busyTitle?: string;
  /** Explanation and buttons (for example "Add files…", for those who cannot drag). */
  children?: ReactNode;
}

/**
 * An area that accepts files dragged from Outlook or File Explorer. It
 * copies the drop's data straight away, because the browser empties it as
 * soon as the event ends. Always offer a button alternative in `children`.
 */
export function DropZone({ onDrop, busy = false, title, busyTitle = 'Saving…', children }: DropZoneProps) {
  const [over, setOver] = useState(false);
  // Counts nested dragenter/dragleave pairs so the highlight does not flicker
  // as the pointer crosses the area's children.
  const depth = useRef(0);

  return (
    <div
      className={`dropzone${over ? ' dropzone-over' : ''}${busy ? ' dropzone-busy' : ''}`}
      onDragEnter={(event) => {
        event.preventDefault();
        depth.current += 1;
        setOver(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = busy ? 'none' : 'copy';
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        depth.current = 0;
        setOver(false);
        if (busy) return;
        // Must happen now; the event's data is cleared once this handler returns.
        onDrop(snapshotDrop(event.dataTransfer));
      }}
    >
      <h2>{busy ? busyTitle : title}</h2>
      {children}
    </div>
  );
}
