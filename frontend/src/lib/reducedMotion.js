/** Whether the user asked their system for less animation (false where matchMedia is unavailable). */
export function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}
