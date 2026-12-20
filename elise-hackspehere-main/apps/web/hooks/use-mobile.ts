import { useSyncExternalStore } from 'react'

const query = '(max-width: 767px)'

/** True below the md breakpoint; matchMedia is an external store, so subscribe instead of mirroring it into state. */
export function useIsMobile() {
  return useSyncExternalStore(
    onChange => {
      const mql = window.matchMedia(query)
      mql.addEventListener('change', onChange)
      return () => mql.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}
