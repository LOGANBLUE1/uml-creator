import JSZip from 'jszip'
import { javaFiles } from '../java/folders'
import type { Project } from '../model/types'

/** Java files in folders that match their packages. */
export async function javaZip(project: Project): Promise<Blob> {
  const zip = new JSZip()
  for (const { name, text } of javaFiles(project.files)) {
    // Typing a package line can put two files with one name in the same folder. Neither may get lost.
    let free = name
    for (let i = 2; zip.file(free); i++) free = name.replace(/(\.java)?$/, `${i}$1`)
    zip.file(free, text)
  }
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
}

export function download(content: Blob | string, name: string, type = 'application/octet-stream') {
  const url = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type }) : content)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Draw an SVG at double size, or as large as the browser's canvas limit allows. */
export async function svgToPng({ svg, width, height }: { svg: string; width: number; height: number }): Promise<Blob> {
  const scale = Math.min(2, 16000 / width, 16000 / height, Math.sqrt(200_000_000 / (width * height)))
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(width * scale)
    canvas.height = Math.round(height * scale)
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The browser could not create the image.'))), 'image/png'),
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}
