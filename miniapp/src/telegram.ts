/**
 * Typed access to the subset of `window.Telegram.WebApp` this app uses.
 * Outside Telegram (plain browser during development) everything degrades gracefully:
 * the main button is rendered inside the page instead.
 */

interface BottomButton {
  setParams(p: { text?: string; is_active?: boolean; is_visible?: boolean }): void;
  show(): void;
  hide(): void;
  enable(): void;
  disable(): void;
  showProgress(leaveActive?: boolean): void;
  hideProgress(): void;
  onClick(cb: () => void): void;
  offClick(cb: () => void): void;
}

interface WebApp {
  initData: string;
  initDataUnsafe: { user?: { language_code?: string } };
  platform: string;
  colorScheme: 'light' | 'dark';
  ready(): void;
  expand(): void;
  MainButton: BottomButton;
  BackButton: {
    show(): void;
    hide(): void;
    onClick(cb: () => void): void;
    offClick(cb: () => void): void;
  };
  HapticFeedback: {
    selectionChanged(): void;
    impactOccurred(style: 'light' | 'medium' | 'heavy'): void;
    notificationOccurred(type: 'success' | 'error' | 'warning'): void;
  };
  openInvoice(url: string, cb: (status: 'paid' | 'cancelled' | 'failed' | 'pending') => void): void;
  showConfirm(message: string, cb: (ok: boolean) => void): void;
  showAlert(message: string, cb?: () => void): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: WebApp };
  }
}

const webApp: WebApp | undefined = window.Telegram?.WebApp;

/** True when running inside a Telegram client (initData is only present there). */
export const insideTelegram = Boolean(webApp && webApp.initData && webApp.platform !== 'unknown');

export function initTelegram(): void {
  webApp?.ready();
  webApp?.expand();
  document.documentElement.dataset.scheme = webApp?.colorScheme ?? 'light';
  if (!insideTelegram) document.documentElement.classList.add('outside-telegram');
}

export const initData = (): string => webApp?.initData ?? '';
export const userLanguage = (): string | undefined => webApp?.initDataUnsafe.user?.language_code;

export const haptic = {
  select: () => webApp?.HapticFeedback.selectionChanged(),
  success: () => webApp?.HapticFeedback.notificationOccurred('success'),
  error: () => webApp?.HapticFeedback.notificationOccurred('error'),
};

// ------------------------------------------------------------------ main button

let mainHandler: (() => void) | null = null;
const fallbackButton = document.createElement('button');
fallbackButton.className = 'fallback-main-button';
fallbackButton.hidden = true;
fallbackButton.addEventListener('click', () => mainHandler?.());

export const mainButton = {
  show(text: string, onClick: () => void): void {
    this.hide();
    mainHandler = onClick;
    if (insideTelegram && webApp) {
      webApp.MainButton.hideProgress();
      webApp.MainButton.setParams({ text, is_active: true, is_visible: true });
      webApp.MainButton.onClick(onClick);
    } else {
      fallbackButton.textContent = text;
      fallbackButton.disabled = false;
      fallbackButton.classList.remove('loading');
      fallbackButton.hidden = false;
      if (!fallbackButton.isConnected) document.body.append(fallbackButton);
    }
  },
  loading(on: boolean): void {
    if (insideTelegram && webApp) {
      if (on) webApp.MainButton.showProgress(false);
      else webApp.MainButton.hideProgress();
    } else {
      fallbackButton.disabled = on;
      fallbackButton.classList.toggle('loading', on);
    }
  },
  hide(): void {
    if (mainHandler && webApp) webApp.MainButton.offClick(mainHandler);
    mainHandler = null;
    webApp?.MainButton.hide();
    fallbackButton.hidden = true;
  },
};

// ------------------------------------------------------------------ back button

let backHandler: (() => void) | null = null;

export const backButton = {
  set(onBack: (() => void) | null): void {
    if (backHandler && webApp) webApp.BackButton.offClick(backHandler);
    backHandler = onBack;
    if (!webApp) return;
    if (onBack) {
      webApp.BackButton.onClick(onBack);
      webApp.BackButton.show();
    } else {
      webApp.BackButton.hide();
    }
  },
};

export function confirmDialog(message: string): Promise<boolean> {
  if (insideTelegram && webApp)
    return new Promise((resolve) => webApp.showConfirm(message, resolve));
  return Promise.resolve(window.confirm(message));
}

export function alertDialog(message: string): void {
  if (insideTelegram && webApp) webApp.showAlert(message);
  else window.alert(message);
}

export function openInvoice(url: string): Promise<'paid' | 'cancelled' | 'failed' | 'pending'> {
  if (!insideTelegram || !webApp) return Promise.resolve('pending');
  return new Promise((resolve) => webApp.openInvoice(url, resolve));
}
