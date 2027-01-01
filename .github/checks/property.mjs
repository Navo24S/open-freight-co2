/**
 * property.mjs: tests on random input that can be repeated from one number. No packages.
 * `make(random)` builds one value, `holds(value)` must not throw or return false.
 */
const number = (name, fallback) => {
  const raw = process.env[name]?.trim()
  const n = raw ? Number(raw) : fallback
  if (!Number.isSafeInteger(n)) throw new Error(`${name} must be a whole number, got "${raw}"`)
  return n
}
export const SEED = number('PROPERTY_SEED', 20_270_101)
export const RUNS = number('PROPERTY_RUNS', 300)

/** A generator with the same numbers for the same seed (mulberry32). */
function generator(seed) {
  let a = (seed % 4_294_967_296) | 0
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  const int = (min, max) => min + Math.floor(next() * (max - min + 1))
  const pick = (values) => values[int(0, values.length - 1)]
  const text = (max = 12, alphabet = 'ABCXYZabcxyz0189 -_/.:,\'"\\<>&%\n\t\u00e9\u4e2d') =>
    Array.from({ length: int(0, max) }, () => pick([...alphabet])).join('')
  return { next, int, pick, text, bool: () => next() < 0.5 }
}

/** Throws with the value that fails and the two numbers that repeat it. */
export function forAll(make, holds) {
  const random = generator(SEED)
  for (let run = 0; run < RUNS; run++) {
    const value = make(random)
    let why = null
    try {
      if (holds(value) === false) why = 'the rule returned false'
    } catch (error) {
      why = error instanceof Error ? error.message : String(error)
    }
    if (why !== null)
      throw new Error(
        `Fails for ${JSON.stringify(value)}\nRepeat it: PROPERTY_SEED=${SEED} PROPERTY_RUNS=${RUNS}\n${why}`
      )
  }
}
