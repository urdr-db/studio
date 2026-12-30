# Changelog

## 0.9.0

- A new start screen and login page: the moving ink fills the whole window, and your projects or the login sit on one panel over it. In the apps, the login always lists your saved servers and whether each answers, so the projects no longer need hiding for that.
- The offline and desktop apps are an editor first: the start screen lists your projects, and turns to the login when you ask for it. Inside, everything about databases stays hidden until you press **Connect to a server**.
- The first icon in the side bar is a house, for Home, instead of the logo.
- **Search** beside the editor (**Ctrl+Shift+F**, ⇧⌘F on a Mac) finds and replaces in many files, as code editors do. It looks in the open project as you type, in one of its folders, or, while connected, in a database or collection. Places are listed by file and a click opens one. The arrow next to the field opens **Replace with**: each place shows what it becomes, and one place, one file or all are replaced, or left out. All files or documents are changed together or, when one cannot be, none; **Undo** puts them back until the next search. **Find and replace…** in the menu of a collection or database, and on the Search page, opens it there.
- XQuery: in a path, the elements and attributes of the documents are suggested, for TEI and HTML from the schemas that come with Studio, or from a project's own schemas (**Schemas…** in the menu of one of its stylesheets). What may stand at that place comes first: after `//tei:app/`, in `//tei:app[…]`, or after `$a/` in `for $a in //tei:app`. `tei:` needs no declaration first: the name you take adds it.
- XQuery: pointing at a function or variable says what it is: its arguments and types, where it is declared, and what the `(:~ … :)` comment before it says. While a call is typed, a box shows its arguments (**Ctrl+Shift+Space** opens it). **F2** renames a variable, parameter or function everywhere, also in imported modules and in the queries of the project or database that import them, which open in tabs. A rename that would change what the query does is refused, with the reason.
- XQuery: a module imported by its place in the server (`at "/database/path"`) is found from any query tab, not only from a stored query, for suggestions, explanations and Go to Definition.
- XQuery: Go to Definition, Find References and the Outline know exactly where each variable can be used, and no longer take text inside elements, such as the apostrophe in `<p>Don't</p>`, for code.
- **Tag from the register…** (**Shift+Alt+N**, and in the editor's right-click menu) picks the person, place or organisation a name means from your own TEI registers, instead of typing its id. The word at the cursor is looked up at once, also in an inflected form and without its accents, and years or notes tell namesakes apart. On a name that is tagged already, it changes only where it points. The first time, Studio asks where the registers are: stored documents, collections, or files of the project. A project keeps that with its settings; without one, this browser keeps it for each database.
- **What's in this collection**, in the menu of a collection or database in Browse, counts which elements and attributes its documents use, in how many documents, and with which values. A rare name or value one letter away from a common one stands out, with the common one beside it. A click on a value opens the query that finds it. Every document is read, so it counts only when asked.
- **Show as table** sets a query's results in columns: attributes, child elements and map keys, one row for each item. A click on a column's name sorts by it. **Save as CSV** and **Copy table** take every row in the order shown, for a spreadsheet. A result that is one element or array holding the rows is opened up.
- Downloaded results are named after their tab also when its name holds characters a file name may not.
- When someone else saved a document while you edited it, **Compare…** shows both versions side by side before anything is replaced. What they changed elsewhere is already in your version; where you both changed the same lines, yours stands until you take theirs with the arrow. You can also type in your version, and what it shows is what is saved. The same comparison opens from a document's menu, **Compare with the stored document**, while it has unsaved changes, and when a project's file is saved over a document that changed.
- **Search** in the rail finds words in what the documents say, without writing a query: best hits first, each with the text around it and the words marked, and its page and line where a transcription gives them. A click opens the document at the hit. It searches a database or one collection, by a full-text index's elements, whole documents, or elements you name, and says when no index covers the search. **Open as a query** goes on from there. The search in the title bar hands its words over with **Search the texts for…**.
- Stylesheets: Go to Definition and Find References count the arguments of a function called with `=>` rightly, and find the variables used in the `name` of `xsl:element` and `xsl:attribute` and in the `href` of `xsl:result-document`, where they are suggested too. Find References also lists the `xsl:with-param`s that set a parameter.
- **Format** tidies tags (one space before each attribute, none around `=`, double quotes) and keeps a blank line between elements.
- Stylesheets: variables, functions, templates, keys and attribute sets that are not declared are marked, all at once, with the name likely meant. Nothing is said of a name that a stylesheet including this one declares. Variables and parameters nothing uses are faded.
- Stylesheets: element and attribute names in XPath are suggested, those that can stand in that place first, and one that TEI or HTML doesn't have is marked. Suggestions in XPath now include the names of included and imported stylesheets, and a template's parameters in `xsl:with-param`.
- Quick fixes for these: change a name to the one likely meant, declare a missing variable or parameter, create a missing template or function, and remove a variable or parameter nothing uses.
- Stylesheets: **F2** on a variable, parameter, function, template, mode, key or attribute set renames it everywhere, also in included stylesheets and in those that include this one, which open in tabs. A rename that would change what the stylesheet does is refused, with the reason.
- Stylesheets: pointing at a function, variable, template, key, mode, element name or `xsl:` instruction says what it is. While a call is typed, a box shows its arguments (**Ctrl+Shift+Space** opens it).
- Stylesheets: `xsl:` tags have a colour of their own, and XPath in text is coloured where `expand-text` is on.
- Previews show the stylesheets, pictures, fonts and media that an HTML output names by a relative address, from the project or the database, next to the source document.
- A previewed page with scripts says that they are off, and **Allow scripts in this preview** runs them, for that preview until it is closed. They can't reach Studio or the login. Not in the desktop app.
- **Save as RELAX NG…** in the menu of a TEI ODD saves the schema it compiles to.
- XQuery: the functions and variables of imported modules are suggested, and so are the functions of `file:`.
- A dialog no longer takes the cursor back to its first field while you are in another one, or from the editor as it closes.
- Home says what is in every database, not only in the first fifty.
- XQuery: `doc("…/")` suggests a collection's documents also right after `collection("…/")` named the same collection.
- Stylesheets of a project: **Schemas…** in the tab's menu picks the project's own schema (RELAX NG, XSD or ODD) for a namespace, in place of the TEI and HTML that come with Studio, for suggestions, hovers and checks of names.
- Stylesheets of a project keep their parameters, source, initial template and mode in the project's settings, and have them again when they are opened.
- A folder project's settings file is now `.urdr-studio.json`. `.urdr-project.json` is still read, also in zip files, and is replaced at the next change; a Studio from before this doesn't read the new name.
- Folder projects show `.odd` files.
- Studio uses the VS Code extension's own files for navigation and formatting, from its repository pinned at `extension/`, instead of copies. After pulling, run `git submodule update --init`.
- The user guide is that of database 0.7.1, and the editor files are those of the VS Code extension 0.10.0.
- `docs/compatibility.md`: Studio 0.9.0 works with database 0.5.2 and later.

## 0.8.0

- Anyone who manages a database can check its indexes: **Check indexes** in the database's menu in Browse compares every index with the documents and lists what does not match, without changing anything. A check can be stopped. It needs database 0.7.0 or later (protocol 1.21); with an older server the menu does not offer it (#18).
- The TypeScript client, the schema validator and the user guide are those of database 0.7.0.
- Desktop app: field-offset 0.3.8, because 0.3.6 was withdrawn from crates.io.
- `docs/compatibility.md`: Studio 0.8.0 works with database 0.5.2 and later.

## 0.7.0

- Administrators see the server's health. Logs > Metrics shows the free disk space, the memory in use, the size of each database's log and which databases take no changes. Home warns when a disk has less than a tenth free or a database takes no changes. This needs database 0.6.0 or later (protocol 1.20); with an older server Studio shows what it did before.
- CI: a pull request fails when its commits are authored as Claude or carry a Claude co-author or session trailer, or its description has a Claude Code footer or session link (`.github/workflows/attribution.yml`).
- Desktop app: serde_json 1.0.157, for RUSTSEC-2026-0649 and RUSTSEC-2026-0650.
- Desktop app: serde 1.0.230, because 1.0.229 was withdrawn from crates.io.
- Where the preview page cannot be framed, the inline output gets a new frame, so it no longer stays blank now and then.
- Dragging a splitter no longer freezes Studio for a moment as the drag starts and ends. With a long document in the Browse preview, the macOS app (WebKit) stalled for a quarter of a second or more each time.
- The TypeScript client, the schema validator and the user guide are those of database 0.6.0.
- `docs/compatibility.md`: Studio 0.7.0 works with database 0.5.2 and later.

## 0.6.1

- Dependencies: CodeMirror commands 6.11.2 and search 6.7.3, Vite 8.4.0. CodeMirror's view stays on 6.43: 6.44.0 to 6.44.2 leave a stray empty line when you type over a selection of several lines.
- An attribute or element hover card that shows a problem no longer starts with a grey line above its head.
- The macOS desktop app is built for Apple silicon only; the Intel part of the universal app is dropped (decision `macos-apple-silicon-only` in urdr-db/database).

## 0.6.0

The first release from this repository. Studio moved here from the database repository (now urdr-db/database), where its history up to database 0.5.2 stays. It now has its own version numbers; see `docs/compatibility.md` for the servers it works with. No change to what Studio does.
