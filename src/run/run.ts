import { create } from 'zustand'
import { addMainClass, flushTyping, toast, useStore } from '../store'
import { javaFiles } from '../java/folders'
import { build } from './compiler'
import type { Problem } from './javac'
import type { ProgramEvent, Stream } from './program'
import ProgramWorker from './program.worker?worker'

export interface RunState {
  open: boolean
  phase: 'idle' | 'compiling' | 'running' | 'over'
  /** How the last run went, in a few words. */
  status: string
  output: { stream: Stream; text: string }[]
  problems: Problem[]
  /** Every class that can be started, and the one the user picked. */
  mains: string[]
  main: string | null
  needsMain: boolean
  /** What System.in gives the program. */
  input: string
}

export const useRun = create<RunState>()(() => ({
  open: false, phase: 'idle', status: '', output: [], problems: [], mains: [], main: null, needsMain: false, input: '',
}))
const set = useRun.setState

// What ran belongs to the project it came from.
useStore.subscribe((state, before) => {
  if (state.projectId === before.projectId) return
  stop()
  turn++
  set(useRun.getInitialState(), true)
})

let program: Worker | null = null
/** Goes up with every run and stop, so an answer that comes too late is dropped. */
let turn = 0

function end(status: string) {
  turn++
  program?.terminate()
  program = null
  set({ phase: 'over', status })
}

export function stop() {
  if (useRun.getState().phase !== 'idle' && useRun.getState().phase !== 'over') end('Stopped')
}

const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)} s`

export async function run() {
  flushTyping()
  const files = javaFiles(useStore.getState().project.files)
  if (!files.length) {
    toast('There is no Java code to run yet.', 'error')
    return
  }
  stop()
  const mine = ++turn
  set({ open: true, phase: 'compiling', status: 'Compiling…', output: [], problems: [], needsMain: false })
  try {
    const result = await build(files, useRun.getState().main)
    if (mine !== turn) return
    if (result.problems.length) {
      set({ problems: result.problems })
      end(result.problems.length === 1 ? '1 compile error' : `${result.problems.length} compile errors`)
      return
    }
    set({ mains: result.mains })
    if (!result.program) {
      set({ needsMain: true })
      end('Compiled, but nothing to start')
      return
    }
    const { main } = useRun.getState()
    set({ phase: 'running', status: 'Running…', main: main && result.mains.includes(main) ? main : result.mains[0] })
    const started = performance.now()
    program = new ProgramWorker()
    program.onmessage = ({ data }: MessageEvent<ProgramEvent>) => {
      if (mine !== turn) return
      if (data.type === 'output') {
        const { output } = useRun.getState()
        const last = output.at(-1)
        set({
          output: last?.stream === data.stream
            ? [...output.slice(0, -1), { stream: data.stream, text: last.text + data.text }]
            : [...output, { stream: data.stream, text: data.text }],
        })
      } else if (data.reason === 'flooded') end('Stopped, because the program printed more than 500,000 characters')
      else if (data.reason === 'stuck') end('Stopped, because the program was waiting for something that can never happen')
      else end(`${data.reason === 'crashed' ? 'Ended with an error' : 'Finished'} after ${seconds(started)}`)
    }
    program.onerror = (e) => {
      if (mine === turn) end(e.message || 'The program could not start')
    }
    program.postMessage({ program: result.program, input: useRun.getState().input }, [result.program.buffer])
  } catch (error) {
    if (mine !== turn) return
    const reason = error instanceof Error ? error.message : String(error)
    set({ output: [{ stream: 'err', text: `${reason}\nRunning Java needs a recent browser: Chrome 119, Firefox 120, Safari 18.2, or newer.\n` }] })
    end('The Java compiler could not run')
  }
}

/** For a project without a main method. */
export function addMainAndRun() {
  addMainClass()
  return run()
}
