declare module '@live-codes/java-wasm/dist/teavm/compiler.wasm-runtime.js' {
  interface Loaded {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    exports: Record<string, any>
    instance: WebAssembly.Instance
    module: WebAssembly.Module
  }
  interface Options {
    installImports?: (imports: any) => void
    stackDeobfuscator?: { enabled: boolean; infoLocation: 'embedded'; path: Int8Array }
  }
  export function load(source: string | Int8Array, options?: Options): Promise<Loaded>
}
