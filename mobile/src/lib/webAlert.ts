import { Alert, Platform, type AlertButton } from 'react-native';

/**
 * react-native-web ships `Alert.alert` as an empty function, so on the web
 * build every `Alert.alert(...)` in the app did nothing: success and error
 * messages never appeared, and confirmation dialogs (delete account, delete
 * user, cancel appointment, ...) never ran the action behind their confirm
 * button — the button looked dead.
 *
 * This maps Alert.alert onto the browser's own dialogs, once, at startup:
 * - no buttons or one button → window.alert, then that button's onPress
 * - one action plus cancel    → window.confirm; OK runs the action
 * - several actions           → one window.confirm per action, in order;
 *                               the first one accepted runs, none → cancel
 *
 * Native platforms are untouched.
 */

type Btn = AlertButton | undefined;

export function webAlert(title: string, message?: string, buttons?: AlertButton[]): void {
  const text = [title, message].filter((s) => typeof s === 'string' && s.length > 0).join('\n\n');
  const list = (buttons ?? []).filter(Boolean);

  if (list.length <= 1) {
    window.alert(text);
    list[0]?.onPress?.();
    return;
  }

  // React Native's convention: the button styled 'cancel' (or, failing that,
  // the first of exactly two buttons) is the negative choice.
  let cancel: Btn = list.find((b) => b.style === 'cancel');
  if (!cancel && list.length === 2) cancel = list[0];
  const actions = list.filter((b) => b !== cancel);

  if (actions.length === 1) {
    if (window.confirm(text)) actions[0].onPress?.();
    else cancel?.onPress?.();
    return;
  }

  for (const action of actions) {
    if (window.confirm(`${text}\n\n${action.text ?? ''}?`)) {
      action.onPress?.();
      return;
    }
  }
  cancel?.onPress?.();
}

let installed = false;

export function installWebAlert(): void {
  if (installed || Platform.OS !== 'web' || typeof window === 'undefined') return;
  installed = true;
  (Alert as unknown as { alert: typeof webAlert }).alert = webAlert;
}
