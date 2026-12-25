import { Component, type ReactNode } from 'react'
import { download } from '../export/files'
import { safeName } from '../export/folder'
import { projectToJson } from '../export/json'
import { newProject, projectName, useStore } from '../store'

/** Shown instead of a blank page when drawing the app fails. The project is still in memory, so it can be saved. */
export class ErrorScreen extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError = (error: unknown) => ({ error: error instanceof Error ? error : new Error(String(error)) })

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    const name = projectName(useStore.getState())
    return (
      <main className="fatal" role="alert">
        <h1>Something went wrong</h1>
        <p>The app can't show "{name}" right now. Your work is still here. Export it first to be safe, then reload the page.</p>
        <div className="dialog-actions">
          <button className="primary" onClick={() => download(projectToJson(useStore.getState().project, name), `${safeName(name)}.json`, 'application/json')}>
            Export project (JSON)
          </button>
          <button onClick={() => location.reload()}>Reload the page</button>
          <button onClick={() => void newProject().then((opened) => opened && this.setState({ error: null }))}>Open a new project instead</button>
        </div>
        <p className="hint">Details: {error.message}</p>
      </main>
    )
  }
}
