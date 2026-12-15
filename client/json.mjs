// Decode untrusted text only after checking grammar, nesting and object keys.
// JSON.parse alone discards earlier fields when names repeat.
export function decode(input) {
  const text =
    typeof input === 'string'
      ? input
      : new TextDecoder('utf-8', { fatal: true }).decode(input)
  const invalid = () => {
    throw Object.assign(new Error('Invalid JSON'), { code: 'invalid_json' })
  }
  let result
  try {
    result = JSON.parse(text)
  } catch {
    invalid()
  }
  const stack = []
  const tokens = /"(?:[^"\\]|\\.)*"|[{}[\]:]/g
  let last
  for (const [token] of text.matchAll(tokens)) {
    if (token === '{' || token === '[') {
      if (stack.length >= 48) invalid()
      stack.push(token === '{' ? new Set() : null)
    } else if (token === '}' || token === ']') stack.pop()
    else if (token === ':') {
      const key = JSON.parse(last)
      const keys = stack.at(-1)
      if (keys.has(key)) invalid()
      keys.add(key)
    }
    last = token
  }
  return result
}
