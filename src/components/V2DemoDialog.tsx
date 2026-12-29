import { useEffect, useRef } from "react";
import { LuArrowUpRight as ArrowUpRight } from "react-icons/lu";
import { v2Origin } from "../domain/v2Transfer";

const storageKey = "webcoordsfinder.v2-demo-seen";

export function V2DemoDialog() {
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(storageKey)) return;
    } catch {
      // Browsers that block local storage can still show the prompt.
    }
    dialog.current?.showModal?.();
  }, []);

  function rememberChoice() {
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // The current dialog still closes when storage is unavailable.
    }
  }

  return (
    <dialog
      ref={dialog}
      className="v2-demo-dialog"
      aria-labelledby="v2-demo-title"
      aria-describedby="v2-demo-description"
      onClose={rememberChoice}
    >
      <h2 id="v2-demo-title">Try WebCoordsFinder v2</h2>
      <p id="v2-demo-description">
        V2 is an early demo that automatically detects blocks in your screenshot. You can try
        it now or stay here on WebCoordsFinder v1.
      </p>
      <form method="dialog" className="v2-demo-actions">
        <button className="secondary-button" autoFocus onClick={rememberChoice}>
          Stay on v1
        </button>
        <a className="primary-button" href={v2Origin} onClick={rememberChoice}>
          Go to v2 <ArrowUpRight size={16} aria-hidden="true" />
        </a>
      </form>
    </dialog>
  );
}
