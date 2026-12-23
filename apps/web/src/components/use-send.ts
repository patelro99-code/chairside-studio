"use client";

import { type FormEvent, useActionState, useState, useTransition } from "react";

/** Runs a form action. If the connection drops, gives back `failed` instead of crashing the page. */
export async function sendOrKeep<S>(action: (prev: S, form: FormData) => Promise<S>, prev: S, form: FormData, failed: S): Promise<S> {
  try {
    return (await action(prev, form)) ?? failed;
  } catch {
    return failed;
  }
}

/**
 * Sends a public form without emptying it. React clears a form after its action runs, so with scripts on we
 * send it ourselves and every field stays as typed. Without scripts the browser posts it to `formAction`.
 */
export function useSend<S>(action: (prev: Awaited<S>, form: FormData) => Promise<S>, initial: Awaited<S>, failed: S) {
  const [server, formAction, posting] = useActionState<S, FormData>(action, initial);
  const [local, setLocal] = useState<{ result: S } | null>(null);
  const [sending, start] = useTransition();
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sending) return;
    const form = new FormData(e.currentTarget);
    start(async () => {
      const result = await sendOrKeep<S>(action as (prev: S, form: FormData) => Promise<S>, initial, form, failed);
      setLocal({ result });
    });
  };
  return { state: local ? local.result : (server as S), formAction, onSubmit, pending: posting || sending };
}
