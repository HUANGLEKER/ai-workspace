import { motion } from 'motion/react'
import { useSyncExternalStore } from 'react'

const preference =
  typeof window === 'undefined'
    ? undefined
    : window.matchMedia?.('(prefers-reduced-motion: reduce)')

function subscribe(onChange: () => void) {
  preference?.addEventListener('change', onChange)
  return () => preference?.removeEventListener('change', onChange)
}

const reduceMotion = () => preference?.matches ?? true

export function SelectionIndicator({ id, className }: { id: string; className: string }) {
  const reduced = useSyncExternalStore(subscribe, reduceMotion, () => true)
  const props = {
    'aria-hidden': true,
    'data-selection': id,
    className: `pointer-events-none absolute ${className}`,
  }
  if (reduced) return <span {...props} />
  return (
    <motion.span
      {...props}
      layoutId={id}
      initial={false}
      transition={{ layout: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } }}
    />
  )
}
