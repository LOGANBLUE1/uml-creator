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
node build/serve.ts  # the same, with the headers that Vercel will send
npm test           # unit tests
npx playwright install chromium
npm run test:ui    # browser tests (set CHROME_PATH to use your own Chrome)
```

`dist/` is static and can go on any web server. Opening `index.html` from disk does not work, because browsers block workers and WASM there.

## Find your way

- **Search** (⌘K or Ctrl+K) finds classes, members, files, lines, projects and commands. It also works while you type code.
- **Right-click** a block, a line or the empty diagram for its actions. Shift+F10 does the same with the keyboard. The block menu has *Duplicate* (⌘D or Ctrl+D) and *Connect to…*, which draws a line without the mouse.
- **Several blocks**: Shift-drag a box around them, or Shift-click. The bar above them aligns, spaces, duplicates and deletes them.
- **View menu**: hide fields or methods, highlight the blocks related to the selected one (H), package frames (P), snap to grid, minimap, file tree, and checking while you type. None of these change the code.
- **Export diagram image…** in the File menu gives PNG or SVG, with the app's background, white or none, and PNG at 1× to 4×.
- **?** lists all keyboard shortcuts. F6 moves between the toolbar, the code and the diagram.

**Problems.** Shortly after you stop typing, the app compiles the code, underlines the errors and counts them under the editor. Click the count for the list, and an error to go there. Warnings are about parts of Java that the browser's library doesn't have.

**Package frames.** With more than one package, each gets a frame around its classes. Drag its name to move all of them, or click it to select them. A block that you drag into another frame keeps its package, because only the file tree and the code change packages. *Auto-layout* pulls overlapping frames apart.

**Offline.** After the first visit the built app is stored in the browser (about 16 MB), and works without a connection, including Run. When there is a new version, it asks before it reloads. The dev server doesn't do this.

## Put it on Vercel

The app is a static site, so the free plan is enough for personal use.

1. In Vercel, choose *Add New… → Project* and import the GitHub repository.
2. Keep the preset **Vite**, the build command `npm run build` and the output folder `dist`.
3. Under *Settings → Build and Deployment*, use Node.js **24.x** (22.18 or newer works).
4. Deploy. There are no environment variables.

After that, every push to the main branch deploys by itself. `vercel.json` sets long caching for the hashed files in `assets/`, none for the rest, and a content security policy. The policy allows `unsafe-eval`, because the Java compiler needs it.

A first visit downloads roughly 7 MB. The free plan has 100 GB of traffic a month, which is about 14,000 first visits. Later visits load almost nothing.

Projects are stored per address. To take one from `localhost` to the Vercel address, export it as JSON and import it there.

**Licences.** The build contains `licenses.txt` with all licence texts, linked in the shortcuts window. The Java compiler is under GPLv2 with the Classpath Exception, and the file says where its source is.

## Files, projects and folders

**File tree.** The sidebar left of the code shows each Java package as a folder. The button at the left end of the tabs hides or shows it. Drag a file or folder onto another folder, or right-click it and choose *Move to…*. The app then updates the `package` line and the imports in all files that use it, as one undo step. ⌘-click or Ctrl-click and Shift-click pick several files. With the keyboard: arrows, Enter to open, F2 to rename, Delete, and Shift+F10 for the menu. If you type another `package` line, the file moves in the tree.

**File names.** Change the class name in `A.java` from `A` to `B`, and the file becomes `B.java` shortly after you stop typing. Undo takes back both. This changes only the file name. To rename the class everywhere it is used, rename its block in the diagram.

**Projects.** Each project is saved in this browser under its own name. The File menu lists them, and lets you switch, create, rename and delete. *New project*, *Open sample*, *Import folder…* and importing a JSON file each make a new project. Importing `.java` files adds them to the open one.

**Folders on disk.** *Export Java (folder)…* asks for a place and writes a folder with the project's name, with one folder per package. It asks before it replaces files that differ, and never deletes any. *Import folder…* reads the `.java` files of a folder and its subfolders into a new project. Java files don't contain positions or other diagram details, so use *Export project (JSON)* to keep the diagram.

## How it works

| Folder | What it does |
|---|---|
| `src/model` | The shared model and the UML text format |
| `src/java` | Parsing (tree-sitter), relationship rules, references, packages, and all code edits |
| `src/sync` | Matches parsed classes with known ones, keeps the last valid state, renames files after their class |
| `src/canvas` | Blocks, line routing, symbols, auto-layout |
| `src/editor` | Monaco, the file tabs and the file tree |
| `src/run` | The Java compiler, running programs, and errors after an edit |
| `src/export` | JSON, folders, ZIP, SVG and PNG |
| `src/offline.ts`, `build/` | The service worker, licence list and test server |
| `src/projects.ts` | The saved projects in local storage |
| `src/store.ts` | State, history, change origin, autosave |

The Java text is the source of truth. A diagram edit becomes a few small text edits (`Workspace`), which are applied together or not at all. An edit that would leave a syntax error is refused. Positions, type overrides and drawn dependencies are stored next to the code, never in it.

A block drawn without code is a hidden Java file, so both modes use the same code path.

**Run** (Ctrl+Enter, or ⌘Enter on a Mac) sends the Java files to a real `javac` that has been compiled to WebAssembly, and starts the result in a worker of its own. Stop ends that worker, so an endless loop never blocks the page. After every diagram edit the same compiler checks the code before and after. If the edit brings new errors, you see them and can undo it.

The compiler is [`@live-codes/java-wasm`](https://www.npmjs.com/package/@live-codes/java-wasm): OpenJDK's `javac` and TeaVM. It is about 8 MB, is served with the app, and loads one second after the page. The package is Apache-2.0. `javac` and the class library are GPLv2 with the Classpath Exception.

## Defaults

- Run starts the first class with a `main` method. With several, a list lets you choose. With none, the app offers to add one.
- Input for `System.in` is typed before the run.
- A program is stopped after 500,000 characters of output.
- Checking while you type is on. It waits 0.6 seconds after the last key, and only the newest code is checked.
- Package frames show by themselves with two or more packages. Once you switch them on or off, that holds for all projects.
- An image export starts as PNG at 2× with the app's background, and remembers your last choice.
- The tip about drawing lines goes away after the first line.
- The question after an edit shows only errors that the edit adds. Errors that were already there are left alone.
- Enum constants, record components and constructors are shown as members. Record components count as aggregation.
- A field whose collection is created with `new` counts as composition, even if its items come from outside.
- `Optional<X>` gives 0..1. A map key and `new X()` inside a method give a dependency.
- Only methods whose name starts with `set` count as setters.
- Switching between composition, aggregation and association changes only the diagram. Every other type change edits the code.
- Changing the multiplicity between one and many changes the field type, with its simple getter, setter and constructor, after asking.
- A role name is the field name, so editing it renames the field.
- Aggregation adds the parameter to the constructor with the most parameters.
- Deleting a dependency that comes from code hides it. Draw it again to bring it back.
- New files and blocks go in the selected folder. With none selected, they use the package that all other files share, or none.
- Empty folders are saved with the project and in JSON, but not in a Java export.
- A move that would put two types or files with the same name in one package is refused, with the reason.
- Blocks drawn without code are not in the tree.
- A file follows its class name only if the two matched before. In a file with several classes it follows only the matching one, never a nested class. If the new name is taken, the file keeps its old name and the app says why.
- New projects are called "Untitled", "Untitled 2" and so on. The project from an older version becomes "My project", and its old copy stays in the browser as a fallback.
- Undo works within one project, and starts empty after a switch.
- Importing a folder skips `node_modules`, `.git`, `build`, `target` and similar folders. The `package` line decides where a file goes, and the app lists files that were in another folder on disk.
- Renaming a block also renames its file when the names matched. Renaming a tab changes only the file name.

## Known limitations

- A package frame is drawn around its blocks wherever they are, so frames can overlap after you move blocks. A package that only contains other packages gets no frame of its own.
- Two versions of the app are kept while an old tab is still open. A browser that is short of space may delete the offline copy, and private windows may not allow one.

- Programs can use only part of the JDK, because the browser has its own smaller class library. Missing are, for example, `System.exit`, `Executors`, `CompletableFuture`, Swing and sockets. Code that uses them does not compile here, even if it does with a real JDK. Edit warnings ignore such errors. Reading or writing files compiles but fails when the program runs.
- In a running program, a null pointer, a bad array index or a stack overflow ends the program, even inside `try`/`catch`. A wrong cast gives `null` instead of a `ClassCastException`. Exceptions that Java code throws work normally.
- No third-party libraries. Two files with the same name in different folders can be edited and checked, but not run together.
- Running Java needs a browser with WebAssembly GC: Chrome 119, Firefox 120, Safari 18.2, or newer. It has been tested only in Chrome. The rest of the app works without it.
- There are no edit warnings while a file has a syntax error, because that hides all other errors.
- Renames of members follow types through fields, parameters, locals, `var`, method calls and common collections. Uses it can't work out, such as in untyped lambdas, are counted in a message and left alone. Renames don't touch comments or strings.
- Generic parents are added without type arguments (`extends Box`, not `extends Box<String>`). That compiles, so you get a message instead of a warning.
- Annotation types (`@interface`) and classes declared inside methods get no block.
- After you move blocks, lines are rerouted with simple right angles. In crowded diagrams they can still cross blocks.
- Autosave uses this browser's local storage (about 5 MB). All projects share it. If one project is open in two tabs, the last change wins. Different projects don't affect each other.
- Undo history is lost on reload.
- Classes without a package can't be imported in Java. If you move a class out of its package while others use it, that code stops compiling, and the app warns you.
- In a file without a package, a wildcard import of your own package (`import shop.*;`) can confuse the compiler when you run the program. Import the classes by name, or give the file a package.
- Moves don't update comments, Javadoc or strings. A variable with the same name as a package can hide it.
- Exporting to a folder needs Chrome or Edge. Other browsers get a ZIP with the same folders.
