/** How well a search text fits a name. Higher is better, and 0 means not at all. */
export function score(query: string, name: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return 1
  const n = name.toLowerCase()
  const shorter = 1 / (n.length + 1)
  if (n === q) return 6
  if (n.startsWith(q)) return 5 + shorter
  const at = n.indexOf(q)
  // The start of a word, such as Service in OrderService.
  if (at > 0 && (/[^\p{L}\p{N}]/u.test(name[at - 1]) || /\p{Lu}/u.test(name[at]))) return 4 + shorter
  const capitals = [...name].filter((c, i) => i === 0 || /\p{Lu}/u.test(c)).join('').toLowerCase()
  if (q.length > 1 && capitals.startsWith(q)) return 3 + shorter
  if (at > 0) return 2 + shorter
  if (q.includes(' ')) return q.split(/\s+/).every((word) => n.includes(word)) ? 1.5 + shorter : 0
  let from = 0
  for (const letter of q) {
    const found = n.indexOf(letter, from)
    if (found < 0) return 0
    from = found + 1
  }
  // Letters that are all over the place are a coincidence.
  return from - n.indexOf(q[0]) <= q.length * 3 ? 1 + shorter : 0
}
