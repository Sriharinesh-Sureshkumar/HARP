import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

const WIDE_PX = 290;
const EDGE_PX = 8;
const LEAVE_MS = 200; // time to move the mouse from the button to the note

/** A small "i". Hover, focus or click shows the note. A click keeps it open. */
export function Info({ about, children }: { about: string; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const note = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const [kept, setKept] = useState(false);
  const leaving = useRef(0);
  const id = useId();

  const show = () => {
    clearTimeout(leaving.current);
    const place = button.current!.getBoundingClientRect();
    const left = Math.max(EDGE_PX, Math.min(place.left - 20, window.innerWidth - WIDE_PX - EDGE_PX));
    setAt(place.top < window.innerHeight * 0.6 ? { left, top: place.bottom + 6 } : { left, bottom: window.innerHeight - place.top + 6 });
  };
  const hide = () => {
    clearTimeout(leaving.current);
    setAt(null);
    setKept(false);
  };
  const leave = () => {
    clearTimeout(leaving.current);
    if (!kept) leaving.current = window.setTimeout(hide, LEAVE_MS);
  };

  const open = at !== null;
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const there = event.target as Node;
      if (!button.current?.contains(there) && !note.current?.contains(there)) hide();
    };
    const key = (event: KeyboardEvent) => event.key === "Escape" && hide();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("scroll", outside, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("scroll", outside, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  useEffect(() => () => clearTimeout(leaving.current), []);

  return (
    <>
      <button ref={button} type="button" className="info" aria-label={`About ${about}`} aria-expanded={open} aria-describedby={open ? id : undefined}
        onPointerEnter={(event) => event.pointerType === "mouse" && show()} onPointerLeave={(event) => event.pointerType === "mouse" && leave()}
        onFocus={(event) => event.target.matches(":focus-visible") && show()} onBlur={leave}
        onClick={() => {
          if (kept) return hide();
          show();
          setKept(true);
        }}>i</button>
      {at && createPortal(
        <div ref={note} id={id} role="note" className="info-note" style={{ ...at, maxWidth: WIDE_PX }}
          onPointerEnter={() => clearTimeout(leaving.current)} onPointerLeave={leave}>
          {children}
        </div>, document.body)}
    </>
  );
}

/** What is assumed, in red, under a heading. Shows nothing when nothing is. */
export function Assumed({ things }: { things: (string | false | null | undefined)[] }) {
  const words = things.filter(Boolean) as string[];
  if (!words.length) return null;
  return <span className="assumed">Assumed: {words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0]}.</span>;
}

/** A part of the panel that opens, with its assumptions and its "i" always in sight. */
export function Section({ title, assumed = [], info, children }: {
  title: string; assumed?: (string | false | null | undefined)[]; info?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="section">
      <details>
        <summary><span className="section-title">{title}</span><Assumed things={assumed} /></summary>
        {children}
      </details>
      {info && <Info about={title.toLowerCase()}>{info}</Info>}
    </div>
  );
}
