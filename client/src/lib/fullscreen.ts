type FullscreenDoc = Document & {
  webkitFullscreenElement?: Element | null;
  mozFullScreenElement?: Element | null;
  msFullscreenElement?: Element | null;
  webkitFullscreenEnabled?: boolean;
  mozFullScreenEnabled?: boolean;
  msFullscreenEnabled?: boolean;
  webkitExitFullscreen?: () => Promise<void> | void;
  mozCancelFullScreen?: () => Promise<void> | void;
  msExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
  webkitRequestFullScreen?: () => Promise<void> | void;
  mozRequestFullScreen?: () => Promise<void> | void;
  msRequestFullscreen?: () => Promise<void> | void;
};

export function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenDoc;
  return (
    doc.fullscreenElement ||
    doc.webkitFullscreenElement ||
    doc.mozFullScreenElement ||
    doc.msFullscreenElement ||
    null
  );
}

export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDoc;
  const el = document.documentElement as FullscreenElement;

  const hasMethod = Boolean(
    el.requestFullscreen ||
      el.webkitRequestFullscreen ||
      el.webkitRequestFullScreen ||
      el.mozRequestFullScreen ||
      el.msRequestFullscreen
  );
  if (!hasMethod) return false;

  if (
    doc.fullscreenEnabled === false &&
    doc.webkitFullscreenEnabled !== true &&
    doc.mozFullScreenEnabled !== true &&
    doc.msFullscreenEnabled !== true
  ) {
    return false;
  }

  return true;
}

export function requestAppFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined' || !isFullscreenSupported()) {
    return Promise.resolve(false);
  }
  if (getFullscreenElement()) {
    return Promise.resolve(true);
  }

  const el = document.documentElement as FullscreenElement;

  try {
    if (el.requestFullscreen) {
      let maybePromise: Promise<void>;
      try {
        maybePromise = el.requestFullscreen({ navigationUI: 'hide' });
      } catch {
        maybePromise = el.requestFullscreen();
      }
      return Promise.resolve(maybePromise)
        .then(() => Boolean(getFullscreenElement()))
        .catch(() => false);
    }

    const legacyReq =
      el.webkitRequestFullscreen ||
      el.webkitRequestFullScreen ||
      el.mozRequestFullScreen ||
      el.msRequestFullscreen;

    if (legacyReq) {
      return Promise.resolve(legacyReq.call(el))
        .then(() => true)
        .catch(() => false);
    }
  } catch {
    return Promise.resolve(false);
  }

  return Promise.resolve(false);
}

export function exitAppFullscreen(): void {
  if (typeof document === 'undefined' || !getFullscreenElement()) return;
  const doc = document as FullscreenDoc;

  try {
    if (doc.exitFullscreen) {
      Promise.resolve(doc.exitFullscreen()).catch(() => {});
      return;
    }
    const legacyExit =
      doc.webkitExitFullscreen || doc.mozCancelFullScreen || doc.msExitFullscreen;
    if (legacyExit) {
      Promise.resolve(legacyExit.call(doc)).catch(() => {});
    }
  } catch {
    // ignore exit failures
  }
}

export function subscribeFullscreenChange(onChange: (active: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => {};
  const handler = () => onChange(Boolean(getFullscreenElement()));
  const events = [
    'fullscreenchange',
    'webkitfullscreenchange',
    'mozfullscreenchange',
    'MSFullscreenChange',
  ] as const;
  for (const evt of events) {
    document.addEventListener(evt, handler);
  }
  return () => {
    for (const evt of events) {
      document.removeEventListener(evt, handler);
    }
  };
}
