import { useSyncExternalStore } from 'react';

const subscribe = (cb: () => void) => {
  addEventListener('popstate', cb);
  return () => removeEventListener('popstate', cb);
};
export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname);

export function go(path: string) {
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}
