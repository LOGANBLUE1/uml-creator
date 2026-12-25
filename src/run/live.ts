/** Compiles while you type, so mistakes show without running. */
import { create } from 'zustand'
import { javaFiles } from '../java/folders'
import { useStore } from '../store'
import { checkWhenIdle } from './compiler'
import type { Problem } from './javac'

export interface LiveState {
  /** `failed` means that the compiler doesn't work in this browser, or could not be downloaded. */
  phase: 'off' | 'waiting' | 'done' | 'failed'
  problems: Problem[]
  open: boolean
}

export const useLive = create<LiveState>()(() => ({ phase: 'off', problems: [], open: false }))

const PAUSE = 600
/** The first check downloads the compiler, so the page gets time to show first. */
const FIRST = 1500

let timer: ReturnType<typeof setTimeout> | undefined
let started = false
const none: Problem[] = []

const show = (phase: LiveState['phase'], problems?: Problem[]) => {
  const now = useLive.getState()
  // The same empty list again would draw the editor marks again.
  const next = problems && (problems.length || now.problems.length) ? problems : now.problems
  if (now.phase !== phase || now.problems !== next) useLive.setState({ phase, problems: next })
}

async function checkNow() {
  const { files } = useStore.getState().project
  const sources = javaFiles(files)
  if (!sources.length) return show('done', none)
  let problems: Problem[] | null
  try {
    problems = await checkWhenIdle(sources)
  } catch {
    problems = null
    if (useStore.getState().project.files === files) show('failed', none)
    return
  }
  // Too late: the code has changed, and a newer check is on its way.
  if (!problems || useStore.getState().project.files !== files || !useStore.getState().settings.live) return
  show('done', problems)
}

function schedule(delay: number) {
  show('waiting')
  clearTimeout(timer)
  timer = setTimeout(() => void checkNow(), delay)
}

export function startLiveCheck() {
  if (started) return
  started = true
  if (useStore.getState().settings.live) schedule(FIRST)
  useStore.subscribe((state, before) => {
    if (!state.settings.live) {
      if (before.settings.live) {
        clearTimeout(timer)
        useLive.setState({ phase: 'off', problems: none, open: false })
      }
      return
    }
    if (state.projectId !== before.projectId) useLive.setState({ problems: none })
    if (state.project.files !== before.project.files || !before.settings.live) schedule(PAUSE)
  })
}
