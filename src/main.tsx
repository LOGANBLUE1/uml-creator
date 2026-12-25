import { createRoot } from 'react-dom/client'
import grammarUrl from './java/grammar/tree-sitter-java.wasm?url'
import runtimeUrl from 'web-tree-sitter/web-tree-sitter.wasm?url'
import { initParser } from './java/parser'
import { start } from './store'
import { App } from './ui/App'
import '@xyflow/react/dist/style.css'
import './ui/style.css'

const root = createRoot(document.getElementById('root')!)

initParser(runtimeUrl, grammarUrl)
  .then(start)
  .then(() => root.render(<App />))
  .catch((error: unknown) => {
    console.error(error)
    root.render(
      <p className="fatal">
        The app could not start: {error instanceof Error ? error.message : String(error)}. Reload the page to try again.
      </p>,
    )
  })
