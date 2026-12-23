"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";

const Ctx = createContext<{ unsaved: boolean; set: (v: boolean) => void }>({ unsaved: false, set: () => {} });

/** Lets an editor tell the buttons around it that the words on screen aren't the saved words. */
export function UnsavedEdits({ children, initial = false }: { children: React.ReactNode; initial?: boolean }) {
  const [unsaved, set] = useState(initial);
  const value = useMemo(() => ({ unsaved, set }), [unsaved]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useUnsavedEdits = () => useContext(Ctx).unsaved;

export function useReportUnsaved(dirty: boolean) {
  const { set } = useContext(Ctx);
  useEffect(() => {
    set(dirty);
    return () => set(false);
  }, [dirty, set]);
}
