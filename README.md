# UML Creator

A UML class diagram and Java code, kept in sync in the browser. It also compiles and runs the code. There is no backend.

## Run it

Needs Node 22 or newer.

```
npm install
npm run dev        # http://localhost:5173
```

```
npm run build      # type check and production build in dist/
npm run preview    # serve that build
npm test           # unit tests
npx playwright install chromium
npm run test:ui    # browser tests (set CHROME_PATH to use your own Chrome)
```

`dist/` is static and can go on any web server. Opening `index.html` from disk does not work, because browsers block workers and WASM there.

## How it works

| Folder | What it does |
|---|---|
| `src/model` | The shared model and the UML text format |
| `src/java` | Parsing (tree-sitter), relationship rules, references, and all code edits |
| `src/sync` | Matches parsed classes with known ones, keeps the last valid state |
| `src/canvas` | Blocks, line routing, symbols, auto-layout |
| `src/editor` | Monaco and the file tabs |
| `src/run` | The Java compiler, running programs, and errors after an edit |
| `src/export` | JSON, ZIP, SVG and PNG |
| `src/store.ts` | State, history, change origin, autosave |

The Java text is the source of truth. A diagram edit becomes a few small text edits (`Workspace`), which are applied together or not at all. An edit that would leave a syntax error is refused. Positions, type overrides and drawn dependencies are stored next to the code, never in it.

A block drawn without code is a hidden Java file, so both modes use the same code path.

**Run** (Ctrl+Enter, or ⌘Enter on a Mac) sends the Java files to a real `javac` that has been compiled to WebAssembly, and starts the result in a worker of its own. Stop ends that worker, so an endless loop never blocks the page. After every diagram edit the same compiler checks the code before and after. If the edit brings new errors, you see them and can undo it.

The compiler is [`@live-codes/java-wasm`](https://www.npmjs.com/package/@live-codes/java-wasm): OpenJDK's `javac` and TeaVM. It is about 8 MB, is served with the app, and loads one second after the page. The package is Apache-2.0. `javac` and the class library are GPLv2 with the Classpath Exception, so read `THIRD-PARTY-NOTICES.md` in the package before you ship the app to others.

## Defaults

- Run starts the first class with a `main` method. With several, a list lets you choose. With none, the app offers to add one.
- Input for `System.in` is typed before the run.
- A program is stopped after 500,000 characters of output.
- Only errors that an edit adds are shown. Errors that were already there are left alone.
- Enum constants, record components and constructors are shown as members. Record components count as aggregation.
- A field whose collection is created with `new` counts as composition, even if its items come from outside.
- `Optional<X>` gives 0..1. A map key and `new X()` inside a method give a dependency.
- Only methods whose name starts with `set` count as setters.
- Switching between composition, aggregation and association changes only the diagram. Every other type change edits the code.
- Changing the multiplicity between one and many changes the field type, with its simple getter, setter and constructor, after asking.
- A role name is the field name, so editing it renames the field.
- Aggregation adds the parameter to the constructor with the most parameters.
- Deleting a dependency that comes from code hides it. Draw it again to bring it back.
- New files use the package that all other files share, or none.
- Renaming a block also renames its file when the names matched. Renaming a tab changes only the file name.

## Known limitations

- Programs can use only part of the JDK, because the browser has its own smaller class library. Missing are, for example, `System.exit`, `Executors`, `CompletableFuture`, Swing and sockets. Code that uses them does not compile here, even if it does with a real JDK. Edit warnings ignore such errors. Reading or writing files compiles but fails when the program runs.
- In a running program, a null pointer, a bad array index or a stack overflow ends the program, even inside `try`/`catch`. A wrong cast gives `null` instead of a `ClassCastException`. Exceptions that Java code throws work normally.
- No third-party libraries. Two files with the same name in different folders can't be compiled together.
- Running Java needs a browser with WebAssembly GC: Chrome 119, Firefox 120, Safari 18.2, or newer. It has been tested only in Chrome. The rest of the app works without it.
- There are no edit warnings while a file has a syntax error, because that hides all other errors.
- Renames of members follow types through fields, parameters, locals, `var`, method calls and common collections. Uses it can't work out, such as in untyped lambdas, are counted in a message and left alone. Renames don't touch comments or strings.
- Generic parents are added without type arguments (`extends Box`, not `extends Box<String>`). That compiles, so you get a message instead of a warning.
- Annotation types (`@interface`) and classes declared inside methods get no block.
- After you move blocks, lines are rerouted with simple right angles. In crowded diagrams they can still cross blocks.
- Autosave uses this browser's local storage (about 5 MB). If the app is open in two tabs, the last change wins.
- Undo history is lost on reload.
