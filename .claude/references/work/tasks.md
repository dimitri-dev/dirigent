# Tasks (the board)

**Tasks is a page of its own**: a tab in the top bar between Issues and Reviews (`#/tasks`, `g t`, the palette's "Go to Tasks"), with the number of open tasks beside its name (a neutral count, shown while it is above 0). It was a small panel in the top bar before; the panel and its button are gone, and the old `tasks.toggle` command with them. A `tasks.toggle` binding in `config.json` (`keys.bind`) is kept and runs nothing, as any unknown command's is: bind `go.tasks` instead. No migration rewrites it.

Each task is a **note** on a board. `dirigent todo` and the page work on the same tasks (`core/tasks.ts`, the `tasks` table of `state.db`).

## The page (`TasksTab.tsx`, `components/Tasks/`)

- The header (`PageHeader compact`): **Open · N / Done · N / All · N** (a `Segmented`, Open when the page opens, kept while it is mounted) and **Design ▾**, a menu of the three designs (checked) and, in Sticky notes, **Tilt the notes**.
- Quick add: the field "Jot a task and press Enter…" and **Add note**. A new note is yellow and goes first. A hint line beside it says what the page can do, and names the key bound to `go.tasks` when one is.
- The board is a `ul.wd-task-board.wd-task-board-<design>` of the open notes; in Done and All the finished ones follow under "Done · N" (the pile: the newest first, each with **↶ Reopen**). Nothing to show: "No tasks yet…", "Nothing done yet." or "No open tasks".
- A note (`TaskNote.tsx`, `li[data-task-note]`, the same markup in every design): a strip with **+** (the keyboard to the quick-add field) and **✓** (done); its text; a foot with the session chip or **Start a worktree**, and its age (`3h`; `done 2h`). The text is React text with its line breaks, never HTML. A click, F2 or Enter on it edits it in place: Enter saves, Shift+Enter is a new line, Esc puts it back, leaving the field saves.
- The menu (right-click or the menu key; `noteMenu`, `state/task-board.ts`): an open note without a link has Start a worktree from it, Link to a session…, Edit text, Colour (six swatches), Mark done, Delete; with a link, Open its session, Link to another session…, Unlink in place of the first two; a done note has Reopen, Colour, Delete.
- **Order**: drag an open note (native drag events, as the rail's rows: the line shows the side it would land on, by the half the pointer is in: left or right in Sticky notes and Cards, above or below in List) or press **Alt+↑ / Alt+↓** on a focused note. Those are `row.move-up` / `row.move-down`: the page answers only while a note has the focus (it returns `false` otherwise), so the rail still gets the key. The page shows the new order at once and takes the server's on answer. Done notes are not ordered.

## The three designs (`styles/pages/tasks.css`)

| Design | Look | Colours |
|---|---|---|
| Sticky notes | Square paper notes in a wrapping grid: a soft top-to-bottom gradient, a darker strip, a small shadow, a handwriting face, a slight tilt | Six fixed pastel papers with one dark ink, the same in every app theme (paper is paper) |
| Cards (the default) | The same grid, flat: the app's surface and border, the note's colour as a 3 px top edge, the app's typeface, no tilt | Theme tokens only; the edge is the theme's `--tag-*` colour (yellow, blue, green, purple), a pink of the page's own, `--border` for white |
| List | One dense row a note: a colour square, the text, the chip, the age, ✓ | Theme tokens; the square takes the note's edge colour |

§ A page places a shared piece and never restyles one (web-ui.md): the note's own classes carry its look, and no rule reaches a `Button`, `Input`, `Badge` or `Menu` to change it. The chip (`button.wd-task-note-chip`) and the strip's tools (`button.wd-task-note-tool`) are the note's own elements.

§ The handwriting face is `--font-hand` (`tokens.css`, in the shared `:root` block, not a theme's): Segoe Print, Bradley Hand, Chalkboard SE, Comic Sans MS, then the system's cursive. They are fonts the computer already has; Dirigent ships none. A note's size does not depend on the face (a fixed line height, the text scrolls inside a long note). The design is called "Sticky notes" in the UI; no Microsoft name, font file or artwork is shipped.

§ The Cards pink is the page's own custom property in `tasks.css` (one for the light base, one for the dark), not a token: `tests/web/theme-tokens.test.ts` requires every named theme to define what the dark block defines. The six papers' contrast is held by `tests/web/tasks-style.test.ts`, which also holds that Cards names no colour but the theme's.

§ `.wd-task-page` is a container (a container query): it is the containing block of `position: fixed` descendants, so the menus and the Link dialog are drawn beside it, never inside.

## Colour, order and the link (`core/tasks/task-board.ts`, `core/tasks.ts`)

- **Colour**: one of `TASK_COLORS` (yellow, blue, green, pink, purple, white). A task without one, or with one that is not valid, is yellow: a stored colour or position that is not valid is dropped as the row is read (`asTask`). They live in the row's JSON; the table has no column for them and `state.db`'s version did not change.
- **Order**: a task's `position`, else its id; the lower id when two share one (`orderTasks`). `getTasks()` is in that order. A new task (`addTask`) and a reopened one (`uncompleteTask`) go **first**, so `dirigent todo` lists the newest first until you reorder. `moveTask(id, before)` renumbers the open tasks in one `tx()` and answers `null` for a task that is not open.
- **Link**: `target:branch` of a session, written by `setTaskLink`. The page never sends a name or a path: it sends a session id and the server finds the session (`findSessionById`) and stores the text. The chip shows `target · branch` with the session's status for a live session, the same dashed for an archived one, and for a session that is gone the stored name, muted, not a button ("This session no longer exists"). A worktree started from a note (`DashboardApp`) links the note once it is created; closing New worktree without creating forgets it.
- A new field of a task must be added to `asTask()`, or it is lost on the next write: the row is rebuilt field by field when read.

## Routes (`server/routes/panes-routes.ts`, and the demo's own, by hand)

| Route | |
|---|---|
| `GET /api/tasks` | `{tasks}` in the board's order |
| `POST /api/tasks` | `{text, link?, color?}` |
| `PATCH /api/tasks/:id` | `{text?, done?, color?, session?}`: `session` is a session id (404 `unknown session`), or `null` to unlink; a bad colour is 400 |
| `POST /api/tasks/:id/move` | `{before: number \| null}`: 404 when the task is not an open one; answers `{task, tasks}` |
| `DELETE /api/tasks/:id` | `{tasks}` |

§ A refused request changes nothing: `PATCH` checks the colour and looks the session up before its first write (in the demo too). Every mutating route broadcasts `tasks-changed`, which the page and the top bar's count listen to. All of them stay behind `refuseReason` (security.md §1.5), and no GET has a side effect.

§ The demo (`server/demo/`) answers the same routes with no zod (`isTaskColor`, `typeof` checks), finds the session in its own world, and seeds 8 open notes in the six colours (one linked to `web · feat/search-filters`, some long or of several lines) and 3 done, so the tour of the demo shows a chip. `core/tasks/task-board.ts` is import-free: the SPA, the demo and the server share it (`SPA_SHARED` in `tests/architecture/boundaries.test.ts`, and the demo's list of allowed core modules).

## `dirigent todo`

`dirigent todo add <text> --color <yellow|blue|green|pink|purple|white>` (a yargs `choices`: another value prints yargs' message and exits 1). The list is in the board's order, and names a note's colour after its text when it is not yellow. `done`, `undo`, `rm`, `edit` and `--all` are as before (cli-commands.md). Moving, linking and recolouring an existing task are the page's.

## Settings (`core/settings/settings-schema.ts`, the Theme section)

| Key | Default | Label |
|---|---|---|
| `tasks.design` | `cards` (`sticky` · `cards` · `list`) | Tasks board design |
| `tasks.tilt` | on | Tilt the sticky notes |

The page's Design menu writes them as the theme menu writes `theme` (`useTaskBoard`, `setTaskBoard` in `state/appearance.ts`): the page changes at once, `saveSetting` writes `config.json`, and a failed save puts the old value back. § A read that lands while one of them is being saved must not bring the old value back (`take()` holds the board's values as it holds the theme's), and a change of either redraws the page (`recompute()` tells its subscribers). The three design ids are written in the schema too, because it imports nothing; a test holds them equal to `TASK_DESIGNS`. It is a setting, not a key in `state.db`, because it is a look you choose, as the theme is; the browser's own storage cannot hold it (dirigent web's port changes at every start).
