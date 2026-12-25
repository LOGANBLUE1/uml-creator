import { load } from '@live-codes/java-wasm/dist/teavm/compiler.wasm-runtime.js'

/** A Java file as the compiler sees it. */
export interface JavaFile {
  name: string
  text: string
}

export interface Problem {
  /** The name the file was handed in with, folders included. */
  file: string
  line: number
  start: number
  end: number
  message: string
}

/** What the compiler is made of. Loaded separately because it is about 8 MB. */
export interface JavacAssets {
  compiler: Int8Array
  /** Class signatures to compile against. */
  signatures: Int8Array
  /** The class library that ends up in the program. */
  library: Int8Array
}

export interface Build {
  problems: Problem[]
  /** Classes with a main method, like `shop.Main`. */
  mains: string[]
  program: Int8Array | null
}

export interface Javac {
  check(files: JavaFile[]): Problem[]
  /** Compile and link. Starts in `main`, or in the first main method when that one doesn't exist. */
  build(files: JavaFile[], main: string | null): Build
}

interface Diagnostic {
  severity: string
  fileName: string | null
  lineNumber: number
  startPosition: number
  endPosition: number
  position: number
  message: string
}

const STARTER = 'UmlCreatorStart'

/** The compiler wants a public class in a file of the same name, and doesn't look at folders. */
export const baseName = (name: string) => name.slice(name.lastIndexOf('/') + 1)

/** Runs main and prints an uncaught exception the way `java` does. */
function starter(main: string): JavaFile {
  const dot = main.lastIndexOf('.')
  const [inPackage, name] = dot < 0 ? ['', main] : [`package ${main.slice(0, dot)};`, main.slice(dot + 1)]
  return {
    name: `${STARTER}.java`,
    text: `${inPackage}
public class ${STARTER} {
  public static void main(String[] args) {
    try {
      ${name}.main(args);
    } catch (Throwable error) {
      System.out.flush();
      System.err.print("Exception in thread \\"main\\" ");
      error.printStackTrace();
    }
  }
}`,
  }
}

export async function createJavac(assets: JavacAssets): Promise<Javac> {
  const compiler = (await load(assets.compiler)).exports.createCompiler()
  compiler.setSdk(assets.signatures)
  compiler.setTeaVMClasslib(assets.library)
  let found: Diagnostic[] = []
  compiler.onDiagnostic((d: Diagnostic) => {
    if (d.severity === 'error') {
      const { severity, fileName, lineNumber, startPosition, endPosition, position, message } = d
      found.push({ severity, fileName, lineNumber, startPosition, endPosition, position, message })
    }
  })

  /** The compiler knows files by name only, so the second file with a name gets a made-up one. That is enough to find errors. */
  const compile = (files: JavaFile[]): Problem[] => {
    const bases = files.map((f) => baseName(f.name))
    const names = bases.map((n, i) => (bases.indexOf(n) === i ? n : `${i}/${n}`))
    found = []
    compiler.clearSourceFiles()
    compiler.clearOutputFiles()
    files.forEach((f, i) => compiler.addSourceFile(names[i], f.text))
    const ok = compiler.compile() as boolean
    if (!ok && !found.length) return [{ file: files[0]?.name ?? '', line: 1, start: 0, end: 0, message: 'The compiler failed without saying why.' }]
    return found.flatMap((d) => {
      const index = Math.max(0, names.indexOf(d.fileName ?? names[0]))
      // The made-up name is our doing, not a mistake in the code.
      if (names[index] !== bases[index] && d.message.endsWith(`is public, should be declared in a file named ${bases[index]}`)) return []
      const start = Math.max(0, d.position >= 0 ? d.position : d.startPosition)
      return [{ file: files[index].name, line: Math.max(1, d.lineNumber), start, end: Math.max(start + 1, d.endPosition), message: d.message }]
    })
  }

  return {
    check: compile,
    build(files, wanted) {
      const twice = files.find((f, i) => files.findIndex((g) => baseName(g.name) === baseName(f.name)) !== i)
      if (twice) {
        const name = baseName(twice.name)
        const all = files.filter((f) => baseName(f.name) === name).map((f) => f.name)
        const message = `There are two files called ${name}: ${all.join(' and ')}. This compiler can't build a program from them, even in different folders. Rename one of the classes to run the code.`
        return { problems: [{ file: twice.name, line: 1, start: 0, end: 0, message }], mains: [], program: null }
      }
      const problems = compile(files)
      if (problems.length) return { problems, mains: [], program: null }
      const internal = [...(compiler.detectMainClasses() as Iterable<string>)]
      const mains = internal.map((m) => m.replaceAll('/', '.').replaceAll('$', '.')).sort()
      if (!mains.length) return { problems, mains, program: null }
      const main = wanted && mains.includes(wanted) ? wanted : mains[0]
      const own = internal.find((m) => m.replaceAll('/', '.').replaceAll('$', '.') === main)!
      // A nested class's package can't be told from its outer class here, so it starts directly.
      let mainClass = own.replaceAll('/', '.')
      if (!own.includes('$')) {
        const start = starter(main)
        if (!compile([...files, start]).length) {
          const dot = main.lastIndexOf('.')
          mainClass = main.slice(0, dot + 1) + STARTER
        } else compile(files)
      }
      found = []
      const ok = compiler.generateWebAssembly({ outputName: 'app', mainClass, optimizationLevel: 'SIMPLE' }) as boolean
      if (!ok) {
        const messages = [...new Set(found.map((d) => d.message))]
        return {
          problems: (messages.length ? messages : ['The program could not be built.']).map((message) => ({ file: '', line: 0, start: 0, end: 0, message })),
          mains, program: null,
        }
      }
      return { problems: [], mains, program: new Int8Array(compiler.getWebAssemblyOutputFile('app.wasm')) }
    },
  }
}
