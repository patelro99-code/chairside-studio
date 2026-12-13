/** Hands a dropped video from the Studio home to the Video studio within one client session. */
let pending: File | null = null;
export const setPendingVideo = (f: File | null) => {
  pending = f;
};
export const takePendingVideo = (): File | null => {
  const f = pending;
  pending = null;
  return f;
};
