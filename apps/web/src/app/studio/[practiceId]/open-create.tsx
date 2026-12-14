"use client";

import { useEffect } from "react";

function openCreate(scroll: boolean) {
  const el = document.getElementById("create");
  if (!(el instanceof HTMLDetailsElement)) return;
  el.open = true;
  if (scroll) el.scrollIntoView({ behavior: "smooth", block: "start" });
}

/** Header button that opens the collapsed "Create something new" panel, not just jumps to it. */
export function OpenCreateLink({ className, children }: { className?: string; children: React.ReactNode }) {
  useEffect(() => {
    if (window.location.hash === "#create") openCreate(true);
  }, []);
  return (
    <a
      href="#create"
      className={className}
      onClick={(e) => {
        e.preventDefault();
        history.replaceState(null, "", "#create");
        openCreate(true);
      }}
    >
      {children}
    </a>
  );
}
