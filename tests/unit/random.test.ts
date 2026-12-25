import { expect, it } from 'vitest'
import { withTree } from '../../src/java/parser'
import { addLink, changeLinkType, deleteLink, flipLink, setLinkEnd } from '../../src/java/links'
import { addField, addMethod, renameBlock } from '../../src/java/members'
import type { RelationType } from '../../src/model/types'
import { EditError } from '../../src/model/uml'
import { editProject } from '../../src/sync/edit'
import { syncFromCode } from '../../src/sync/reconcile'
import { sampleProject } from '../../src/sync/samples'
import { relationsOf } from './helpers'

const TYPES: RelationType[] = ['inheritance', 'realization', 'composition', 'aggregation', 'association', 'dependency']

it('keeps the code valid and every block in place through 1,000 random edits', () => {
  let seed = 7
  const pick = <T>(list: readonly T[]): T => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return list[seed % list.length]
  }
  const plain = { isStatic: false, isAbstract: false }
  for (let round = 0; round < 25; round++) {
    let p = syncFromCode(sampleProject())
    const ids = p.classes.map((c) => c.id).sort()
    for (let i = 0; i < 40; i++) {
      const [a, b, type] = [pick(p.classes), pick(p.classes), pick(TYPES)]
      const relation = pick(relationsOf(p))
      const action = pick([
        (ws) => addLink(ws, a, b, type, { targetMultiplicity: pick(['1', '0..1', '0..*']) }),
        (ws) => changeLinkType(ws, relation, type),
        (ws) => deleteLink(ws, relation),
        (ws) => flipLink(ws, relation),
        (ws) => setLinkEnd(ws, relation, 'targetMultiplicity', pick(['1', '0..*'])),
        (ws) => renameBlock(ws, a, `Name${i}`),
        (ws) => addField(ws, a, `value${i}: ${b.path}`, plain),
        (ws) => addMethod(ws, a, `+ run${i}(x: ${b.path}): int`, plain),
      ] as Parameters<typeof editProject>[1][])
      try {
        p = editProject(p, action, true).project
      } catch (error) {
        // Refusals are fine. "Nothing was changed" would mean an edit produced broken code.
        if (!(error instanceof EditError)) throw error
        expect(error.message).not.toContain('nothing was changed')
      }
      expect(p.classes.map((c) => c.id).sort()).toEqual(ids)
    }
    for (const f of p.files) expect(withTree(f.text, (root) => root.hasError), f.text).toBe(false)
  }
})
