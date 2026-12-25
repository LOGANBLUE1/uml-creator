/** Things that both the toolbar and the search can start. */
import { showsFrames } from '../canvas/frames'
import { download, javaZip, svgToPng } from '../export/files'
import { safeName, type FolderHandle } from '../export/folder'
import { projectToJson } from '../export/json'
import { diagramSvg } from '../export/svg'
import { during, exportToFolder, flushTyping, projectName, toast, useStore } from '../store'

export const pickFiles = () => document.getElementById('pick-files')!.click()
export const pickFolder = () => document.getElementById('pick-folder')!.click()

type FolderPicker = (options: { mode: 'readwrite'; id: string }) => Promise<FolderHandle>

export async function exportFolder() {
  flushTyping()
  if (!useStore.getState().project.files.some((f) => f.attached)) {
    toast('There are no Java files to export yet.', 'error')
    return
  }
  const pick = (window as unknown as { showDirectoryPicker?: FolderPicker }).showDirectoryPicker
  if (!pick) {
    await exportAs('zip')
    toast("This browser can't write to folders, so I made a ZIP with the same folders in it.")
    return
  }
  let root: FolderHandle
  try {
    root = await pick.call(window, { mode: 'readwrite', id: 'java-export' })
  } catch (error) {
    // Closing the picker is not a mistake.
    if (error instanceof Error && error.name === 'AbortError') return
    toast(`Nothing was written, because the browser didn't give access to a folder. ${error instanceof Error ? error.message : ''}`, 'error')
    return
  }
  await exportToFolder(root)
}

export async function exportAs(kind: 'json' | 'zip' | 'image') {
  flushTyping()
  const { project, relations, settings } = useStore.getState()
  const name = projectName(useStore.getState())
  try {
    if (kind === 'json') return download(projectToJson(project, name), `${safeName(name)}.json`, 'application/json')
    if (kind === 'zip') {
      if (!project.files.some((f) => f.attached)) throw new Error('There are no Java files to export yet.')
      return download(await during('Making the ZIP…', javaZip(project)), 'java-source.zip')
    }
    if (!project.classes.length) throw new Error('The diagram is empty.')
    const { format, background, scale } = settings.image
    const image = diagramSvg(project.classes, relations, project.layout, settings.theme, background, showsFrames(settings.frames, project.classes))
    if (format === 'svg') download(image.svg, `${safeName(name)}.svg`, 'image/svg+xml')
    else download(await during('Drawing the image…', svgToPng(image, scale)), `${safeName(name)}.png`)
  } catch (error) {
    toast(error instanceof Error ? error.message : 'The export failed.', 'error')
  }
}
