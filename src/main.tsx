import { createRoot } from 'react-dom/client'
import grammarUrl from './java/grammar/tree-sitter-java.wasm?url'
import runtimeUrl from 'web-tree-sitter/web-tree-sitter.wasm?url'
import { initParser } from './java/parser'
import { startOffline } from './offline'
import { start } from './store'
import { App } from './ui/App'
import { ErrorScreen } from './ui/ErrorScreen'
import '@xyflow/react/dist/style.css'
import './ui/style.css'

const root = createRoot(document.getElementById('root')!)

initParser(runtimeUrl, grammarUrl)
  .then(start)
  .then(() => root.render(<ErrorScreen><App /></ErrorScreen>))
  // The app works without it, so its errors stay its own.
  .then(() => void startOffline().catch(console.warn))
  .catch((error: unknown) => {
    console.error(error)
    root.render(
      <main className="fatal" role="alert">
        <h1>The app could not start</h1>
        <p>{error instanceof Error ? error.message : String(error)}</p>
        <p>Your saved projects are still in this browser. Check your connection and reload the page.</p>
        <button className="primary" onClick={() => location.reload()}>Reload the page</button>
      </main>,
    )
  })
