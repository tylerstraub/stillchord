const dayOf = (now) => Math.floor(now / 86400000)
export function reserve(previous, kind, now) {
  const day = dayOf(now)
  if (previous && previous.day > day) return null
  const next =
    previous?.day === day
      ? { ...previous, chunk: 64 }
      : { day, opens: 0, frames: 0, chunk: 64 }
  if (kind === 'open') next.opens++
  else next.frames += next.chunk
  return next.opens <= 1000 && next.frames <= 200000 ? next : null
}
export function consume(state, now, rate = 1) {
  if (now < state.last) return false
  if (state.day !== dayOf(now)) state.left = 0
  state.tokens = Math.min(
    Math.max(12, rate * 2),
    state.tokens + ((now - state.last) * rate) / 1000,
  )
  state.last = now
  return state.tokens-- >= 1
}
