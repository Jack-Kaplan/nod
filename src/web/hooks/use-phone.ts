import { useSnapshot } from '../lib/view';
const phoneQuery = '(max-width: 720px)';
function subscribe(change: () => void) {
  const media = window.matchMedia?.(phoneQuery);
  media?.addEventListener('change', change);
  return () => media?.removeEventListener('change', change);
}
export function usePhone() {
  return useSnapshot(subscribe, () => window.matchMedia?.(phoneQuery).matches ?? false);
}
