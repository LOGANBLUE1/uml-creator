import { placeNewBlocks } from '../canvas/place'
import { Workspace } from '../java/workspace'
import { followNames } from './follow'
import type { Position, Project } from '../model/types'

export interface EditResult {
  project: Project
  notices: string[]
}

/**
 * Run one diagram edit. It either succeeds as a whole or throws and changes nothing:
 * EditError when it isn't allowed, ConfirmNeeded when the user has to agree first.
 */
export function editProject(
  project: Project, change: (ws: Workspace) => void, confirmed = false, near?: Position,
): EditResult {
  const ws = new Workspace(project, confirmed)
  change(ws)
  return { project: placeNewBlocks(followNames(ws.finish()).project, near), notices: ws.notices }
}
