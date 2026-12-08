/**
 * The Ruby conversions Tools::InteractiveKey relies on, so the port answers
 * exactly as TaxonWorks does: `"%g" % value`, `String#to_i`, `String#to_f`,
 * `String#split` and integer division.
 */

/**
 * `"%g" % value`: 6 significant digits, trailing zeros dropped, exponent form
 * below 1e-4 and from 1e6 on.
 *
 * @param {number|string} value
 */
export function formatG(value) {
  const n = Number(value)

  if (Number.isNaN(n)) return 'NaN'
  if (!Number.isFinite(n)) return n > 0 ? 'Inf' : '-Inf'
  if (n === 0) return Object.is(n, -0) ? '-0' : '0'

  const [mantissa, exponent] = n.toExponential(5).split('e')
  const exp = Number(exponent)

  if (exp < -4 || exp >= 6) {
    const sign = exp < 0 ? '-' : '+'
    return `${stripZeros(mantissa)}e${sign}${String(Math.abs(exp)).padStart(2, '0')}`
  }

  return stripZeros(n.toFixed(5 - exp))
}

function stripZeros(text) {
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text
}

/** `String#to_i`: the leading integer, 0 when there is none. */
export function toI(value) {
  if (typeof value === 'number') return Math.trunc(value)
  const match = /^\s*[+-]?\d+/.exec(String(value ?? ''))
  return match ? Number(match[0]) : 0
}

/** `String#to_f`: the leading number, 0 when there is none. */
export function toF(value) {
  if (typeof value === 'number') return value
  const match = /^\s*[+-]?(\d+(\.\d+)?|\.\d+)([eE][+-]?\d+)?/.exec(String(value ?? ''))
  return match ? Number(match[0]) : 0
}

/** `String#split(separator)`: trailing empty pieces dropped. */
export function split(text, separator) {
  const parts = String(text).split(separator)
  while (parts.length && parts[parts.length - 1] === '') parts.pop()
  return parts
}

/** Integer division, as Ruby does between two integers (operands here are never negative). */
export function idiv(a, b) {
  return Math.floor(a / b)
}

/** `value.blank?` for a request parameter. */
export function isBlank(value) {
  return value === undefined || value === null || String(value).trim() === ''
}
