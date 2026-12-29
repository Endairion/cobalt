'use strict';

/**
 * The changelog, as data.
 *
 * This is the single source of truth: the app renders it in About / What's New,
 * and `npm run changelog` writes CHANGELOG.md from it. The newest entry's
 * version must match package.json — test/version.test.js enforces that, along
 * with ordering and date sanity.
 *
 * `type` is one of: added | changed | fixed | removed.
 */

const releases = [
  {
    version: '0.26.9',
    date: '2026-12-30',
    title: 'A dozen small things you do every day',
    summary: 'Select a block of cells, copy rows as SQL, pin tables, freeze columns, and nine more.',
    changes: [
      { type: 'added', text: 'Cells select in blocks. Shift+click or drag across them, click a row number for the whole row, Shift with the arrows from the keyboard, Ctrl+A for everything. Ctrl+C copies the block tab-separated, which is what a spreadsheet wants to be handed.' },
      { type: 'added', text: 'The status bar says what a selection adds up to: how many cells, and for the numbers among them the sum, average, smallest and largest. Decimals are added as decimals rather than as floating point, so 0.10 and 0.20 come to 0.30 and not 0.30000000000000004 - which matters to anyone checking a total.' },
      { type: 'added', text: 'Copy rows as INSERT statements, JSON, a Markdown table or tab-separated text, from the cell menu. Export already wrote all of these, but only to a file through a save dialog; moving a row to another environment or pasting a result into a ticket should not involve one.' },
      { type: 'added', text: 'Copy a column as an IN list - (1, 2, 3), ready to follow "where id in". Over the selected rows, or every loaded row when nothing is selected. Duplicates and NULLs are dropped and counted, and when the result has more pages than are loaded it says the list stops where the loaded rows do, because a list that silently ends at row 500 is a wrong answer that looks like a right one.' },
      { type: 'added', text: 'Copy as SQL on the bar that says nothing has been written yet: the staged changes as the statements Commit would run, in the order it would run them. For a migration, a change request, or asking someone whether this looks right before it happens.' },
      { type: 'added', text: 'More ways to filter from a cell: exclude this value, is null, is not null, contains. Excluding a value keeps the rows that have no value at all - a bare "<>" drops every NULL along with the value, which is never what excluding one status meant. Contains matches % and _ as the characters they are.' },
      { type: 'added', text: 'Pin tables to the top of the sidebar, from the table menu. A database with a couple of hundred tables is mostly tables you never open; the handful you do should not need finding each time. Pins are kept per connection and survive a restart.' },
      { type: 'added', text: 'Count rows, on the same menu, for the exact figure rather than the planner\u2019s estimate. The two are drawn differently so a count can be told from a guess: an estimate is rounded (8.0k), a count is every digit (8,000), and an exact zero is shown where an estimate of zero is left blank.' },
      { type: 'added', text: 'Freeze columns: the cell menu keeps the first few in place while the rest scroll under them, so a wide table still says which row you are on. It refuses when the frozen part would fill the window and leave nothing to scroll.' },
      { type: 'added', text: 'Ctrl+Shift+T reopens the tab you just closed, where it was, most recent first - including a table you were browsing, and after Close All. It brings back the statement, not edits that were knowingly discarded on the way out.' },
      { type: 'added', text: 'Duplicate Row on Ctrl+Shift+D stages a copy as a new row with everything but the key, which is left for the database to fill. A NULL is copied as a NULL rather than left for the column default to replace.' },
      { type: 'added', text: 'Ctrl+click a table name in the editor to open the table. Only where the name is a table in the loaded schema - anywhere else Ctrl+click still adds a cursor - and the pointer changes while Ctrl is held to show which names would open.' },
      { type: 'added', text: 'Comments from the schema are shown where the thing they describe is: on a column\u2019s header in the grid, marked so you know to hover, and on tables and columns in the tree.' },
      { type: 'changed', text: 'Delete Selected Rows marks every selected row, now that more than one can be selected, and one Ctrl+Z takes the whole block back.' },
      { type: 'fixed', text: 'Escape in a cell wrote the text it was pressed to throw away. Removing the focused editor blurred it, and blur commits; so typing into a cell and pressing Escape staged the edit, then failed, and left the grid without the keyboard. It discards now.' },
      { type: 'fixed', text: 'Column headers are sized for everything they draw. The PK and FK badges were never counted, so the narrowest column in most tables - the key - had its name cut down to "i\u2026" by its own badge.' },
    ],
  },
  {
    version: '0.26.8',
    date: '2026-12-29',
    title: 'The queries you want again, by name',
    summary: 'A library of saved queries, on Ctrl+Shift+Q.',
    changes: [
      { type: 'added', text: 'Saved queries. Ctrl+K Ctrl+Q files whatever is in the editor under a name, a note and some tags; Ctrl+Shift+Q opens the library to find it again. The history already records every statement you run, but it is a haystack you search by remembering a fragment of the text - a library is a list you read, which is what you want for the dozen statements you reach for every week rather than the thousands you ran once.' },
      { type: 'added', text: 'Placeholders, so a statement that differs only by an id or a date range is saved once instead of six times. Write {{tenant}} where the value goes, or {{limit=100}} to offer a default, and using the query asks for the values first. A query that asks for something is marked in the list, and dismissing the question puts nothing in the editor rather than something half-finished.' },
      { type: 'added', text: 'The list orders by name, by what you last reached for, or by what you reach for most, and filters by tag, by a search across names, notes, tags and the SQL itself, or down to the connection you are on. A query remembers the connection it was written for, and says so when that is not the one you are looking at - which is the difference between a query that returns nothing and a query that was never meant for this database.' },
      { type: 'added', text: 'A Saved button next to History in the editor toolbar, because a shortcut nobody knows about is a feature nobody has.' },
      { type: 'changed', text: 'Ctrl+K Ctrl+Q is claimed by the chord itself rather than passed on. Ctrl+Q is Quit, and Electron gives that accelerator to the role whether the menu asks for it or not, so without this the natural form of the shortcut - the one every other key in the Ctrl+K family takes - would have closed the application.' },
      { type: 'fixed', text: 'The test harness typed a character for a shortcut it was only meant to press, so a Ctrl+Shift+Q under test left a stray "Q" in the document behind the window it had just opened. A real keyboard sends no character for a chorded key.' },
    ],
  },
  {
    version: '0.26.7',
    date: '2026-12-28',
    title: 'Ask the server to recount',
    summary: 'Analyze Database, on Ctrl+K Ctrl+A.',
    changes: [
      { type: 'added', text: 'Analyze Database on Ctrl+K Ctrl+A. The numbers beside the tables are the planner\u2019s row estimates, and the server only refreshes those when autoanalyze gets round to a table - which waits for 50 changes plus a tenth of the rows, so a small reference table reaches it roughly never. This asks for all of them at once and re-reads the tree afterwards, because doing it without that leaves the sidebar showing exactly what it showed before. Better statistics mean better query plans too.' },
      { type: 'changed', text: 'It refuses on a read-only connection. Nothing about a row changes, but a connection marked read-only is usually one you did not mean to run maintenance against either.' },
    ],
  },
  {
    version: '0.26.6',
    date: '2026-12-28',
    title: 'The statement that empties a table asks first',
    summary: 'UPDATE, DELETE and TRUNCATE with nothing to limit them now stop and ask.',
    changes: [
      { type: 'added', text: 'Running an UPDATE or DELETE with no WHERE, or a TRUNCATE, asks before it runs - naming the table and roughly how many rows it holds. `delete from orders` is one clause away from `delete from orders where id = 1`, and nothing about running it looks different until the row count comes back.' },
      { type: 'added', text: 'The question opens on Cancel, so a stray Enter does nothing, and a script says which of its statements are the problem rather than just that one of them is.' },
      { type: 'changed', text: 'It reads the statement properly instead of looking for the word WHERE. A WHERE inside a subquery is not the statement\u2019s own, a WHERE in a comment is not a WHERE at all, and a column called "delete" is a column. A LIMIT counts as a bound, and EXPLAIN only asks when it is EXPLAIN ANALYZE, which actually runs the thing.' },
      { type: 'fixed', text: 'A table Postgres has never analyzed reports its row count as -1, meaning "no idea". The question says nothing about the count rather than offering to delete about -1 rows.' },
      { type: 'fixed', text: 'The tab strip had no way to move. It could scroll, but its scrollbar was hidden, a vertical wheel does nothing to a strip that only scrolls sideways, and the whole strip is a window-drag region - so with more tabs than room, the ones off the end were simply unreachable. The wheel moves it now, the tab you are on is kept in sight, and whichever end has more behind it fades so a half-cut tab reads as "there is more this way".' },
      { type: 'added', text: 'A button at the end of the tab strip, when there are more tabs than fit, listing every one of them with the current tab ticked. Picking one goes there and scrolls it into view.' },
      { type: 'added', text: 'Close All Tabs on Ctrl+K Ctrl+W and Close Other Tabs on Ctrl+K W, which are VS Code\u2019s own bindings. One question covers the lot rather than one per tab, and the tabs carrying staged edits are named in it, since "3 tabs" is not enough to decide on.' },
      { type: 'added', text: 'Open Database on Ctrl+K Ctrl+D, which was only on the connection row until now, and Show Table DDL on Ctrl+K Ctrl+T for whichever table you are browsing or querying - the thing you reach for mid-query when you cannot remember whether a column is text or varchar.' },
      { type: 'added', text: 'The sidebar folds away, by Ctrl+B as in VS Code or by the button beside the menu - which stays put when the sidebar does not, so there is a way back without knowing the key. The editor and the grid take the space, the width you chose is remembered, and so is whether it was folded.' },
      { type: 'changed', text: 'The second key of a chord is matched as pressed first and only then with Ctrl added, so Ctrl+K S still reaches the shortcuts list while Ctrl+K W and Ctrl+K Ctrl+W stay the different things they are in VS Code.' },
    ],
  },
  {
    version: '0.26.5',
    date: '2026-12-24',
    title: 'Ctrl+W closes the tab, and Ctrl+K Ctrl+S lists every key',
    summary: 'The shortcut that shut the whole app now closes one tab, and there is a list of all of them.',
    changes: [
      { type: 'fixed', text: 'Ctrl+W shut the entire application instead of closing a tab. Electron\u2019s window menu brings its own Close item, and its accelerator is Ctrl+W, which beat Close Tab to the key. That menu is gone; Close Window is in the File menu where it belongs, on Ctrl+Shift+W, the way a browser does it.' },
      { type: 'added', text: 'A searchable list of every keyboard shortcut, grouped the way the menus are, filtered by what a command does or by the key itself. Ctrl+K Ctrl+S opens it, as it does in VS Code, and so does F1. It is built from the same command tree the menus are, so it cannot drift from what the keys really do.' },
      { type: 'added', text: 'Two-key shortcuts. Ctrl+K on its own now waits for a second key and says so, rather than doing something immediately. A key that means nothing after it goes on to do its usual job instead of being swallowed, Escape calls it off, and the wait lapses after a few seconds so a prefix pressed by accident cannot sit there ready to eat the next keystroke.' },
      { type: 'changed', text: 'Switch Connection moved from Ctrl+K to Ctrl+K Ctrl+C, since Ctrl+K is the prefix now. It is still under the key you already press for it.' },
      { type: 'changed', text: 'The list includes shortcuts that work without being registered, such as the zoom keys, which a list built only from the registered ones would quietly leave out.' },
    ],
  },
  {
    version: '0.26.4',
    date: '2026-11-06',
    title: 'Zoom that answers the key you press',
    summary: 'Ctrl+= now makes everything bigger, and the size is remembered.',
    changes: [
      { type: 'fixed', text: 'Zoom In did nothing. Electron gives that menu role the accelerator Ctrl+Plus, and on most keyboards + is the shifted face of the = key - so zooming in meant Ctrl+Shift+=, while Ctrl+- zoomed out perfectly well. Half a feature, and the menu listed no shortcut to say which half.' },
      { type: 'added', text: 'Every key that obviously means the same thing now does it: Ctrl+= and Ctrl+Plus to enlarge, Ctrl+- to shrink, Ctrl+0 for actual size, the numpad pair, and Ctrl with the mouse wheel. It goes from a quarter size to five times, half a step at a time.' },
      { type: 'added', text: 'The size is kept between runs. Someone who makes the text bigger did not mean "until I close it".' },
      { type: 'changed', text: 'The View menu now prints the shortcuts beside Zoom In, Zoom Out and Actual Size. Not knowing they existed was half the problem.' },
    ],
  },
  {
    version: '0.26.3',
    date: '2026-09-15',
    title: 'Opening another table stops eating your edits',
    summary: 'Staged changes were discarded in silence when you clicked a different table.',
    changes: [
      { type: 'fixed', text: 'Opening another table threw away anything staged on the one you were looking at, with no question and no warning. There is one browse tab per connection, so the next table replaces what is in it - and the edits simply were not there any more. No error, nothing to undo.' },
      { type: 'added', text: 'It now asks, with all three answers rather than two: Commit writes them and moves on, Discard throws them away and moves on, Stay here leaves everything where it is. Escape and clicking outside both mean stay, because the answer you get by refusing to answer should be the safe one.' },
      { type: 'changed', text: 'Choosing Commit there writes straight away instead of asking a second time. You have already said what you wanted.' },
    ],
  },
  {
    version: '0.26.2',
    date: '2026-09-15',
    title: 'Clicking a value actually works now',
    summary: 'The editor 0.26.1 opened on a click closed again before you could type.',
    changes: [
      { type: 'fixed', text: 'Click-to-edit did not work with a real mouse. The editor opened, and then the press went on to do what a press normally does - move focus to what was clicked - which landed on the grid, blurred the editor and closed it again. Clicking looked like it did nothing, and double-clicking did the same thing twice.' },
      { type: 'fixed', text: 'The test that was supposed to cover it dispatched MouseEvents, which carry no default behaviour and so never moved focus. It passed on a feature that did not work. The harness can now send real presses and keystrokes, and the check runs through those instead.' },
    ],
  },
  {
    version: '0.26.1',
    date: '2026-09-15',
    title: 'Click a value to change it',
    summary: 'Editing starts on the first click, and finishing a row offers to write it.',
    changes: [
      { type: 'changed', text: 'Clicking a value opens it for editing, rather than needing a double-click or a keystroke first. The text arrives selected, so typing replaces it; Escape backs out without changing anything; Enter takes you down a row and Tab across one.' },
      { type: 'added', text: 'Leaving a row you changed asks whether to commit it. Moving between the columns of one row says nothing, because you are still in the middle of that row. Not now is taken at its word: the change stays staged and the question stops for the rest of the batch, since correcting one column down a list of rows leaves a row on every keystroke and being asked each time is how people learn to dismiss dialogs unread. It asks again once the batch has been committed or discarded.' },
      { type: 'changed', text: 'Commit and Discard moved up beside Filter. They were sitting past + Row and Delete row, where they read as part of the row tools rather than as the button you go looking for once you have changed something. Ctrl+Shift+S still commits, and Ctrl+I still opens the value inspector.' },
      { type: 'fixed', text: 'A commit that worked said it had failed. Refreshing the rows afterwards called a method the grid does not have, which threw, and the error handler reported "Commit failed (rolled back)" over a write that had already landed. The rows now reload properly - a paged or browsed tab keeps its filter and position.' },
      { type: 'fixed', text: 'Opening a cell and closing it again without typing left an undo step behind, so the next Ctrl+Z appeared to do nothing. And a value set from the Value panel could be quietly undone by a cell editor still open on the same cell — the panel now wins, which is what you asked for by using it.' },
      { type: 'changed', text: 'A read-only result no longer says so every time you click a cell in it. Clicking is how you edit now, and a message for every click is noise rather than news.' },
    ],
  },
  {
    version: '0.26.0',
    date: '2026-09-14',
    title: 'Make things from the tree',
    summary: 'Right-click to create a database, a schema or a table.',
    changes: [
      { type: 'added', text: 'New Table on a schema row. A small grid of columns - name, type, default, not null, primary key, and a flag for the key that counts itself up - with the CREATE TABLE underneath, rewritten as you type. It starts with an id column already filled in, because that is what you were going to add anyway.' },
      { type: 'added', text: 'New Database and New Schema on a connection row, and New Database again at the bottom of the database picker, which is where you go looking when the one you want is not on the server yet.' },
      { type: 'added', text: 'Drop Schema on a schema row, with Cascade for one that still has tables in it, and Drop Index on an index row. Both ask before doing it. A primary key index is not offered, because that belongs to the constraint and dropping it means dropping that instead.' },
      { type: 'fixed', text: 'A schema with nothing in it now appears in the tree. Schemas were worked out from the tables they contained, so a schema you had just created was invisible - exactly when you needed to right-click it to put a table in. The schema list now comes from the server directly.' },
      { type: 'fixed', text: 'Opening a connection now expands a schema that has tables in it. It always went for public first, which was right until empty schemas started appearing: a database whose public schema is empty would open on a schema showing nothing, which looks like a failure to load.' },
      { type: 'changed', text: 'Everything here works the way the other schema actions do: a form, the exact statement underneath rebuilt on every keystroke, and Copy SQL or Open in editor if you would rather run it yourself.' },
    ],
  },
  {
    version: '0.25.1',
    date: '2026-09-14',
    title: 'Keywords capitalize as you type',
    summary: 'Finish typing a keyword and it capitalizes itself.',
    changes: [
      { type: 'added', text: 'Type select and the moment you finish the word - a space, a comma, a newline - it becomes SELECT, the way HeidiSQL does it. Capitalizing a script no longer means reaching for the formatter or holding shift.' },
      { type: 'added', text: 'It never touches a word while the caret is still inside it, and it never reaches back into text you left alone: only the word you just finished.' },
      { type: 'added', text: 'A word that only looks like a keyword is left as it is - inside a string, inside a comment, inside a quoted identifier, or after a dot, where orders.order is a column whatever it is spelled like.' },
      { type: 'changed', text: 'Autocomplete now offers keywords in capitals too, so accepting a suggestion agrees with what typing would have produced.' },
    ],
  },
  {
    version: '0.25.0',
    date: '2026-09-14',
    title: 'Keywords in capitals',
    summary: 'SQL that Cobalt writes now capitalizes its keywords.',
    changes: [
      { type: 'changed', text: 'The formatter capitalizes keywords instead of lowercasing them. Capitals separate the shape of a statement from its nouns at a glance, which is most of what formatting is for. Lower case is still there as an option in the formatter, and identifiers are never re-cased either way.' },
      { type: 'changed', text: 'The same goes for every statement Cobalt writes for you: the SELECT it opens a table with, the WHERE it builds when you follow a foreign key or click through from a search, the ALTER TABLE and CREATE INDEX the schema actions preview, the INSERT statements a SQL export produces, and the EXPLAIN label over a plan.' },
      { type: 'changed', text: 'Copy DDL already did this, so the app was disagreeing with itself depending on which button you pressed.' },
      { type: 'added', text: 'The formatter now knows the words the schema actions emit - FUNCTION, RETURNS, LANGUAGE, MATERIALIZED, CONCURRENTLY, IDENTITY and the rest - so generated DDL reads the same once it has been through the formatter. Words that double as common function names, like replace and if, are deliberately left out.' },
    ],
  },
  {
    version: '0.24.0',
    date: '2026-09-14',
    title: 'The app asks its own questions',
    summary: 'Confirmations are drawn by Cobalt instead of by Windows.',
    changes: [
      { type: 'changed', text: 'Every confirmation — discarding staged edits, committing a batch, dropping a table, deleting a connection, installing an update — is now a dialog in the app. It was a Windows message box: another typeface, another grey, the buttons in the other order, and a title bar naming the executable. It read as though something had gone wrong rather than as part of the app.' },
      { type: 'changed', text: 'A question asked from inside a dialog now opens over it rather than replacing it. Confirming an ALTER TABLE leaves the schema dialog where it was, so cancelling puts you back in it with your settings intact.' },
      { type: 'changed', text: 'The statement you are confirming is shown as SQL, in the editor font, rather than as a line of prose.' },
      { type: 'changed', text: 'A destructive question opens on Cancel, so leaning on the space bar cannot drop a table. Enter answers yes, Escape answers no, and clicking outside answers no.' },
      { type: 'changed', text: 'File pickers are still the operating system’s. Those are its job and there is no honest way to replace them.' },
    ],
  },
  {
    version: '0.23.0',
    date: '2026-09-14',
    title: 'Switch database without leaving',
    summary: 'The database name on a connection is now a control.',
    changes: [
      { type: 'added', text: 'Click the database name beside a live connection to open any other database on that server. The one you are in is ticked and not clickable, so the list is the same shape every time. It is also on the connection row menu as Open database, for when you are already in there.' },
      { type: 'changed', text: 'Previously this was only offered when a database turned out to be empty, which is the one moment you are forced to care. One server usually holds several - an app database beside its test twin - and going through the connection dialog to look at the other one is friction you stop noticing and just put up with.' },
      { type: 'changed', text: 'Switching remembers the choice, so the connection opens there next time. The stored password is kept.' },
    ],
  },
  {
    version: '0.22.1',
    date: '2026-09-14',
    title: 'An empty database now says so',
    summary: 'Connecting to the wrong database looked exactly like a broken sidebar.',
    changes: [
      { type: 'fixed', text: 'A connection that opened a database with no tables showed a green dot beside a blank sidebar and no explanation. That is easy to end up in: the connection dialog defaults the Database field to postgres, which exists on every server and is almost always empty, so leaving it alone connects perfectly to nothing.' },
      { type: 'added', text: 'The sidebar now says which database is empty and lists the others on that server. Clicking one reconnects to it and remembers the choice, so you do not have to make it again next launch - the stored password is kept.' },
      { type: 'changed', text: 'The list of databases on a server was already being fetched with the schema and then thrown away. It is what the hint is built from.' },
    ],
  },
  {
    version: '0.22.0',
    date: '2026-09-14',
    title: 'One installer',
    summary: 'A single Cobalt-Setup.exe, and updates that install over the top.',
    changes: [
      { type: 'added', text: 'npm run dist builds one file - dist/Cobalt-Setup-<version>.exe - which installs per user with Start-menu and desktop shortcuts and asks for no administrator rights.' },
      { type: 'added', text: 'Updating means running the newer installer. NSIS matches the existing install by application id and replaces it in place: there is no uninstall step and nothing to remove first. Saved connections, workspace and query history live in %APPDATA%\\cobalt, which the installer never touches - and uninstalling leaves them too, so reinstalling picks up where you left off.' },
      { type: 'added', text: 'Help, Check for Updates asks the GitHub releases of this repository whether there is anything newer. It downloads in the background, says so in the status bar, and installs when you quit - never mid-session, since that is the only moment Windows will let a program replace its own files. A quiet check runs a few seconds after launch and stays silent unless there is news.' },
      { type: 'added', text: 'An app icon, drawn by a script rather than checked in as a binary nobody can edit.' },
      { type: 'fixed', text: 'The smoke runner shows its window inactive so a test run does not steal focus, but a menu accelerator only fires for the focused window - so the shortcut test could not reliably press anything. It now takes the foreground properly for that one case, and retries a press the window never received rather than calling the shortcut dead.' },
    ],
  },
  {
    version: '0.21.1',
    date: '2026-09-13',
    title: 'Shortcuts that actually fire',
    summary: 'The editor was quietly eating six of them.',
    changes: [
      { type: 'fixed', text: 'Ctrl+Shift+L opened Server Activity only while nothing was selected. CodeMirror binds the same key to "select all occurrences of the selection", and a key its own command handles never reaches the menu - so the shortcut worked right up until you had text selected, which is exactly when you would reach for it.' },
      { type: 'fixed', text: 'The same shadowing killed five more outright. Ctrl+Shift+K deleted the line instead of formatting it, Ctrl+Shift+G did nothing, Ctrl+I did nothing, and Ctrl+R was taken by Electron reload rather than refreshing the schema. The editor is now told which keys belong to the app and gives them up.' },
      { type: 'changed', text: 'Ctrl+Backspace stays delete-word-backwards, because that is what it does in any text box. Delete Selected Rows moved to Ctrl+Shift+Backspace instead - an app shortcut is not worth breaking typing for.' },
      { type: 'changed', text: 'Reload moved to Ctrl+Alt+R so Refresh Schema can have Ctrl+R, and on macOS Close Window moved to Cmd+Shift+W so Cmd+W closes the tab, as it does in a browser.' },
      { type: 'added', text: 'Every accelerator is now pressed for real in a test, with text selected in the editor - the case that was broken. The handlers were always covered by calling them directly, which goes around the keystroke entirely and so proved nothing about whether the key arrives.' },
      { type: 'added', text: 'A check that no command collides with an accelerator Electron gives a role by default, which is what had quietly claimed Ctrl+R. It found a second one immediately: Cmd+W was claimed twice on macOS.' },
    ],
  },
  {
    version: '0.21.0',
    date: '2026-09-13',
    title: 'The rest of the schema',
    summary: 'Indexes, keys, triggers, functions and sequences in the sidebar.',
    changes: [
      { type: 'added', text: 'Expanding a table now shows its indexes, foreign keys and triggers alongside its columns. An index says whether it is the primary key, unique or ordinary, and how much disk it takes; hovering any of them shows the definition. A disabled trigger is struck through.' },
      { type: 'added', text: 'Functions and sequences hang off the schema, in folders that open on demand and are searched by the sidebar filter along with everything else.' },
      { type: 'changed', text: 'A primary key is an index and a constraint at once, so it is listed under Indexes and not again under Keys. Listing it twice is noise, not completeness.' },
      { type: 'changed', text: 'The catalogue is fetched once per connection, the first time you expand something, rather than with the schema tree - a database with thousands of tables should not pay for it on every refresh. A schema refresh drops it along with everything else.' },
      { type: 'changed', text: 'Both engines report the same shape. MySQL folds its one-row-per-column index catalogue into one entry per index, so a composite index reads as the single thing it is, and simply reports no sequences rather than inventing any.' },
      { type: 'fixed', text: 'The object queries were picking up the toast and temp schemas, which the tree query already knew to leave out.' },
    ],
  },
  {
    version: '0.20.0',
    date: '2026-09-13',
    title: 'Find in database',
    summary: 'Where is that value actually stored?',
    changes: [
      { type: 'added', text: 'Ctrl+Shift+G looks for a value in every text column of every table and reports which table and column held it, how many rows matched, and an example with the match highlighted. Clicking a hit opens that table with the filter already applied, so you land on the rows rather than on a list.' },
      { type: 'added', text: 'Numbers and dates are off by default, because "1" would otherwise match half the database; one tick brings them in. Contains, exactly, and starts-with, with an optional case match. Binary columns are never searched - a hex haystack helps nobody.' },
      { type: 'changed', text: 'Nothing here can use an index, so the work is bounded and the panel says so: a row cap per table, marked on any count that hit it, so "858+" is never mistaken for the whole table. Views are skipped, since scanning one re-runs its query over tables already being scanned. A table that cannot be read is reported rather than silently dropped.' },
      { type: 'changed', text: 'The needle is a literal, not a pattern. Searching for 100% finds the string and not every row: the LIKE wildcards are escaped with a character that needs no quoting on either engine, which a backslash would.' },
      { type: 'fixed', text: 'An unrecognised row cap fell through to scanning every row - the most expensive setting, and a poor one to reach by accident. It now falls back to the default.' },
    ],
  },
  {
    version: '0.19.0',
    date: '2026-09-13',
    title: 'Health and memory',
    summary: 'What the server is holding, and what Cobalt itself costs, side by side.',
    changes: [
      { type: 'added', text: 'Ctrl+Shift+M shows the two halves of "why is this slow" together: database size, cache hit ratio, connections against the limit, the memory settings that decide whether a query runs in memory or off disk - and beside it what Cobalt is using, per process, plus how many rows this window is actually holding in its grids.' },
      { type: 'added', text: 'The biggest tables, split into data and indexes. Dead rows waiting on vacuum, which is the usual answer to "it got slow and nothing changed". And indexes nothing has ever read, which cost on every write and give nothing back - constraint indexes are left out, since being scanned is not their job.' },
      { type: 'added', text: 'Copy as text writes the whole snapshot out in a form you can paste into an issue.' },
      { type: 'changed', text: 'Counters are shown as totals with the uptime beside them rather than as rates. A rate needs two samples and a clock, and a per-second number invented from one reading would read as precise while being made up.' },
      { type: 'changed', text: 'Both engines report the same shape, so the panel has no idea which it is on: Postgres contributes shared_buffers and vacuum debt, MySQL the InnoDB buffer pool and its hit ratio, and MySQL simply reports no vacuum section because InnoDB reclaims its own dead rows.' },
      { type: 'fixed', text: 'A size that could not be read showed as "0 B" rather than a dash, because Number(null) is zero. Unknown is not the same as empty.' },
    ],
  },
  {
    version: '0.18.0',
    date: '2026-09-13',
    title: 'Tidy up the SQL',
    summary: 'A formatter that moves whitespace and changes nothing else.',
    changes: [
      { type: 'added', text: 'Ctrl+Shift+K lays out the statement under the caret, or exactly what is selected; Ctrl+Alt+K does the whole script. Only that span is rewritten, so the rest of a long file and its undo history are left alone and Ctrl+Z takes it back in one step.' },
      { type: 'changed', text: 'The formatter tokenizes first, so strings, dollar-quoted function bodies, quoted identifiers and comments come through byte for byte. A test re-tokenizes the output and asserts the significant tokens are identical to the input, across a corpus that includes E-strings, nested block comments, jsonb operators and plpgsql bodies - the layout is taste, that is the guarantee. Another asserts running it twice changes nothing.' },
      { type: 'changed', text: 'Keywords are lowercased; identifiers and function names keep their case, because re-casing a quoted name is a rename. A comment that sat at the end of a line stays at the end of that line.' },
    ],
  },
  {
    version: '0.17.0',
    date: '2026-09-13',
    title: 'MySQL, and what the server is doing',
    summary: 'A driver seam, MySQL and MariaDB behind it, and a server activity panel.',
    changes: [
      { type: 'added', text: 'MySQL and MariaDB. Pick the engine in the connection dialog; everything else works the same - browsing, the editable grid, paging, filtering, foreign key navigation, the value inspector, export and import. A connection with no engine recorded is Postgres, which is what every saved connection was.' },
      { type: 'added', text: 'Server Activity (Ctrl+Shift+L) lists what the server is doing: who is connected, what each one is running and for how long. Cancel stops a statement, Kill closes the connection, both after confirming. Your own connection is marked and cannot be killed by mis-click. It does not poll unless you ask it to.' },
      { type: 'changed', text: 'Everything specific to one database now lives in src/main/drivers. db.js keeps the parts that are the same either way - paging, filtering, the change set a grid edit produces, benchmarking - and asks the driver for catalog queries, identifier quoting, placeholder style and how a result reports where its columns came from.' },
      { type: 'changed', text: 'The schema dialogs generate the syntax of the engine you are on rather than Postgres syntax with different quotes: MODIFY COLUMN instead of ALTER COLUMN ... TYPE, USING before the table on an index, NOT NULL before DEFAULT, and no CASCADE or CONCURRENTLY where they do not exist. Options an engine does not have are not offered.' },
      { type: 'changed', text: 'Values arrive as text on MySQL too. mysql2 hands back a JS number for a BIGINT and a parsed object for a JSON column - and a parsed JSON column has already destroyed any integer past 2^53 - so the driver takes the raw bytes instead. A TEXT and a BLOB column are the same protocol type and differ only by charset, which is what decides whether the value is shown as text or as hex.' },
      { type: 'changed', text: 'Column types are reported as a kind the app understands rather than a Postgres OID, because the same number means something else on another engine. That is what the JSON and SQL exports and the value inspector now read.' },
      { type: 'fixed', text: 'Selecting from a MySQL view reports the base tables behind the view, so it read as "joins more than one table". It now says it is a view.' },
    ],
  },
  {
    version: '0.16.0',
    date: '2026-09-13',
    title: 'SSH tunnels',
    summary: 'Reach a database that is only reachable from a jump box.',
    changes: [
      { type: 'added', text: 'A connection can go through an SSH tunnel: tick the box in the connection dialog and give the jump host, user and either a password or a private key. The database host and port stay as the jump box sees them. Test tests the tunnel too.' },
      { type: 'added', text: 'The SSH password and key passphrase are encrypted with the OS keychain alongside the database password and never reach the window, which is only told that one exists. A tunnel you turn off keeps what you typed in case you turn it back on, and duplicating a connection copies it.' },
      { type: 'changed', text: 'The local end of a tunnel binds to 127.0.0.1 and nothing else. The default, if you pass no address, is every interface - which would publish a production database to whatever network the laptop is on, with no password of its own. A test asserts the bound address.' },
      { type: 'changed', text: 'ssh2 errors are accurate and unhelpful, so they are rewritten into what to do about them: a rejected password, a host that does not resolve, a .ppk that needs converting, a jump box that cannot reach the database. The original is kept on the error rather than discarded.' },
      { type: 'fixed', text: 'A connection that failed at startup could leave the window unusable. An SSH failure also mentions a password, which was matching the test for a database password failure and opening a password prompt that nobody was there to answer. SSH failures are now told apart, and one connection failing no longer stops the others or the rest of startup.' },
    ],
  },
  {
    version: '0.15.0',
    date: '2026-09-13',
    title: 'Data in and out',
    summary: 'Export as CSV, TSV, JSON, SQL or Markdown; import a CSV into a table.',
    changes: [
      { type: 'added', text: 'The result toolbar Export button (Ctrl+Shift+X) offers CSV, TSV, JSON, SQL INSERT statements and a Markdown table, with the first lines of the chosen format shown before you pick a filename. Copy to clipboard is there too. Hidden columns stay hidden, so what you export is what you were looking at.' },
      { type: 'added', text: 'Import CSV on a table in the sidebar. It reads the file, says what it found - row count, column count, which delimiter - and maps CSV headings to table columns by name, with every part of the guess editable. NOT NULL columns with no default are flagged if you leave them unmapped, and the first rows are previewed as they will be inserted.' },
      { type: 'added', text: 'The whole import is one transaction: if a row fails, nothing is inserted and the error names the rows it was working on. A duplicate key can instead be told to skip that row and carry on.' },
      { type: 'changed', text: 'A real CSV parser, not a split on commas: quoted fields hold delimiters and newlines, doubled quotes are one quote, and the delimiter is sniffed outside quotes. An empty unquoted field is NULL and an empty quoted field is the empty string, which is the only way a CSV can tell them apart - and the round trip keeps them apart.' },
      { type: 'changed', text: 'JSON export writes numbers as numbers, but quotes any whose text JavaScript cannot hold exactly - a 20-digit bigint, or a numeric of 1.10 - rather than rounding it on the way out. SQL export quotes numerics for the same reason.' },
      { type: 'changed', text: 'Import values are sent as text parameters and cast by Postgres, so nothing is concatenated into SQL and the server decides what a date or a numeric means.' },
    ],
  },
  {
    version: '0.14.0',
    date: '2026-09-12',
    title: 'Change the schema without writing the SQL',
    summary: 'Add a column, create an index, rename, drop - from the sidebar, with the statement shown first.',
    changes: [
      { type: 'added', text: 'Right-clicking a table in the sidebar now opens a menu rather than dumping its DDL into a tab: Browse, Show DDL, Copy name, Add Column, Create Index, Rename, Empty Table and Drop. Right-clicking a column offers Rename, Change Type, Set Default, Set or Drop NOT NULL, and Drop Column.' },
      { type: 'added', text: 'Every one of those opens a small form with the exact statement underneath it, rebuilt on each keystroke. You can copy it or send it to the editor instead of running it, so nothing happens that you have not read first. Dropping and emptying ask again through the OS dialog.' },
      { type: 'added', text: 'A view is not offered the table-only actions, and is dropped as a view rather than as a table. On a read-only connection every changing action is disabled with a line saying why - and the main process refuses schema changes regardless of what the window asks for, the same way it already refuses grid writes.' },
      { type: 'changed', text: 'Schema changes run on the pool rather than in the tab session, so one sitting in an open transaction cannot swallow them.' },
      { type: 'changed', text: 'The schema tree carries each column default, which is what the Set Default box starts from.' },
    ],
  },
  {
    version: '0.13.0',
    date: '2026-09-12',
    title: 'The value inspector',
    summary: 'Read a value that does not fit in a cell, and edit it in a box big enough to type in.',
    changes: [
      { type: 'added', text: 'A panel beside the grid shows the cell under the cursor in full - Ctrl+I, or the Value button on the result toolbar. JSON is pretty-printed, bytea is a hex dump with the printable bytes beside it, long text wraps, and NULL is labelled rather than left blank. It follows the cursor as you move.' },
      { type: 'added', text: 'A Row view lists every column of the current row down the page, so a wide table can be read without scrolling sideways. Clicking a field takes the cursor to that column, bringing it back if you had hidden it.' },
      { type: 'added', text: 'Editing from the panel stages the change exactly as typing in a cell does: the row goes amber, the pending bar appears, Ctrl+Z takes it back, and nothing reaches the database until Commit. Ctrl+Enter saves, Esc cancels, and there is a Set NULL button. A read-only result offers no editor at all.' },
      { type: 'changed', text: 'JSON is re-indented by walking the text rather than through JSON.parse, which would round a 20-digit key and drop the trailing zero from a numeric on the way through. The Raw button shows the text exactly as stored. Anything that is not JSON - prose, a Postgres array - is left alone rather than reformatted.' },
    ],
  },
  {
    version: '0.12.2',
    date: '2026-09-12',
    title: 'Menu items respond to the mouse',
    summary: 'Pressing a submenu item closed the menu before the click landed.',
    changes: [
      { type: 'fixed', text: 'Choosing anything from a submenu did nothing. A submenu is its own element rather than a child of the menu that opened it, so the parent treated a press inside it as a press outside itself and dismissed the whole chain on mousedown - leaving nothing for the click to land on. A press anywhere in the open chain now belongs to that menu.' },
      { type: 'changed', text: 'The menu test presses the way a mouse does, sending mousedown first and only delivering a click if the item survived it. Dispatching a bare click event, which is what it did before, reaches a detached element quite happily and so reported the menu as working.' },
    ],
  },
  {
    version: '0.12.1',
    date: '2026-09-12',
    title: 'Start connected',
    summary: 'With more than one connection saved, the app opened none of them.',
    changes: [
      { type: 'fixed', text: 'Startup only opened a connection when exactly one was saved. With several, nothing connected, so every command that needs a database refused - which reads as the whole menu being broken rather than as nothing being connected.' },
      { type: 'added', text: 'Whichever connections were open when you last quit are reopened, and the one you were working in stays focused. A connection deleted in the meantime is skipped rather than failing the restore.' },
      { type: 'changed', text: 'A command that needs a database now opens the connection picker instead of only complaining, so the refusal is something you can act on.' },
      { type: 'fixed', text: 'A byte order mark in the connections or history file no longer wipes it. JSON.parse throws on one and the file was treated as unreadable, which an editor on Windows could cause by saving a hand edit.' },
    ],
  },
  {
    version: '0.12.0',
    date: '2026-09-12',
    title: 'One filter for the whole result',
    summary: 'Write a condition instead of hunting for the column.',
    changes: [
      { type: 'changed', text: 'The per-column filter boxes are replaced by a single expression bar (Ctrl+Shift+F). Write something like "balance > 500 and notes is not null" and it applies to the whole result, so a column far off to the right no longer has to be scrolled to, and one condition can span several columns.' },
      { type: 'added', text: 'Anything Postgres accepts in a WHERE clause works, including functions, casts and JSON operators. It is validated first for semicolons, comments, dollar quoting and unbalanced parentheses - the ways an expression could end the statement and start another - and a mistake in the SQL itself comes back from the server and is shown beside the box.' },
      { type: 'added', text: 'A Columns button chooses which columns to show. Hidden columns leave the grid, the CSV export and the clipboard, and keyboard navigation skips them; the last visible column cannot be hidden.' },
      { type: 'added', text: 'Right-clicking a cell offers "Filter by this value", which writes the condition into the bar and leaves it there to edit, and "Hide this column".' },
    ],
  },
  {
    version: '0.11.2',
    date: '2026-09-12',
    title: 'Typing in a filter box stays there',
    summary: 'Filter keystrokes were reaching the grid and editing a cell.',
    changes: [
      { type: 'fixed', text: 'Typing in a filter box opened a cell editor on whatever the grid cursor was on, and pressing Enter to apply a filter did the same. The filter inputs sit inside the grid element, so their keystrokes bubbled to the grid handler, which starts editing on any printable key. The grid now ignores keys that came from an input.' },
      { type: 'fixed', text: 'Reading a cell beyond the last row crashed on an empty result, where row 0 exists on screen but addresses nothing. Row lookup returns a "no such row" result now and every caller handles it.' },
      { type: 'changed', text: 'The cell cursor dims while a filter box has focus, so it no longer looks like the grid is still taking input.' },
    ],
  },
  {
    version: '0.11.1',
    date: '2026-09-12',
    title: 'Nothing is written until you say so',
    summary: 'Filtering never changes data, and now the app makes that obvious.',
    changes: [
      { type: 'added', text: 'A bar above the grid appears the moment an edit is staged: what is staged, that nothing has been written to the database yet, and buttons to commit or discard. Staged edits were already local-only, but the grid gave no reassurance of it.' },
      { type: 'added', text: 'Ctrl+Z in the grid steps back one staged change, so a cell typed into by accident no longer means discarding every other edit to be rid of it.' },
      { type: 'added', text: 'The filter row is labelled "filter" in the row-number gutter, since it sits directly above the data and a stray keystroke in the grid starts editing a cell rather than filtering.' },
      { type: 'added', text: 'Tests that fingerprint the whole table before and after filtering and assert it is unchanged, and that a filter can only ever produce a SELECT.' },
    ],
  },
  {
    version: '0.11.0',
    date: '2026-09-12',
    title: 'Browse a table by clicking it',
    summary: 'No query to write, and none in the way.',
    changes: [
      { type: 'added', text: 'Clicking a table in the sidebar shows its rows immediately, with the editor out of the way and the grid taking the whole pane. Filtering, sorting, paging and editing all work exactly as they do on a query result.' },
      { type: 'added', text: 'A header names the table and the connection, with Refresh and "Open as query", which hands the statement to a normal tab so nothing is hidden from you - only moved aside.' },
      { type: 'changed', text: 'One browse tab per connection follows what you click rather than opening a tab per table. Double-clicking still opens a separate, persistent query tab, and the sidebar highlights whichever table is being browsed.' },
      { type: 'changed', text: 'The arrow beside a table expands its columns; clicking the name browses it. Previously the whole row toggled columns and only a double-click opened anything.' },
    ],
  },
  {
    version: '0.10.1',
    date: '2026-09-12',
    title: 'Stored passwords',
    summary: 'Plaintext entries get encrypted, and an unreadable one says so.',
    changes: [
      { type: 'added', text: 'Any password sitting in plain text is re-encrypted through the OS keychain the next time the app starts. That is the documented fallback for machines without safeStorage, and it is also what a connection imported by hand looks like; either way there is no reason to leave it readable once encryption is available.' },
      { type: 'fixed', text: 'A stored password that cannot be decrypted now says so. safeStorage keys off the profile Local State file, so a connections file copied or restored without it decrypts to nothing, and the driver was reporting the opaque "client password must be a string" instead.' },
    ],
  },
  {
    version: '0.10.0',
    date: '2026-09-12',
    title: 'The menu comes back',
    summary: 'Frameless removed the menu bar, and with it the way to find anything.',
    changes: [
      { type: 'added', text: 'A menu button at the left of the tab strip opens File, Edit, Query, Go, View and Help as a cascading menu, each item showing its keyboard shortcut. Going frameless had left every feature reachable only by a shortcut you had to already know.' },
      { type: 'added', text: 'Explain, Benchmark and History now have buttons in the editor toolbar, plus an overflow button that opens the Query menu where the grid actions live.' },
      { type: 'changed', text: 'The menu is defined once, in shared/commands.js. The main process builds the Electron menu from it (which is what registers the accelerators even though no menu bar is drawn) and the app renders the same tree. A test asserts every command in it is handled and every role is performed, so a menu entry cannot quietly do nothing.' },
      { type: 'added', text: 'The test harness can press real keys, which is how the accelerators are checked to still reach the app on a frameless window rather than assumed to.' },
    ],
  },
  {
    version: '0.9.0',
    date: '2026-09-12',
    title: 'Foreign key navigation',
    summary: 'Follow a value to the row it points at, or back to everything pointing at it.',
    changes: [
      { type: 'added', text: 'Right-click a cell to travel: a foreign key column offers the row it references, and any row offers a "Referenced by" list of the tables pointing back at it. Either opens a new tab already filtered to the matching rows.' },
      { type: 'added', text: 'Foreign key columns are marked FK in the grid header, with the table they reference in the tooltip.' },
      { type: 'added', text: 'The same menu carries filter-by-this-value, copy value and copy column name.' },
      { type: 'added', text: 'Composite keys travel as a unit, and a table with two keys to the same target keeps them separate, so each offers its own destination.' },
      { type: 'changed', text: 'Foreign keys are read once per connection alongside the schema and re-read when it is refreshed.' },
      { type: 'fixed', text: 'Key column names came back as the raw string "{customer_id}" rather than a list: array_agg over a name column yields name[], which the driver has no parser for. They are cast to text[] now.' },
    ],
  },
  {
    version: '0.8.0',
    date: '2026-09-12',
    title: 'Query history',
    summary: 'Every statement you run is recorded and searchable.',
    changes: [
      { type: 'added', text: 'Query history (Ctrl+H): every run is recorded with its connection, database, duration, row count and any error. Search across statements and connection names, filter to the current connection or to failures, and put a statement back in the editor or open it in a new tab.' },
      { type: 'added', text: 'Consecutive runs of the same statement collapse into one row with a run count, so iterating on a query with Ctrl+Enter does not bury everything else. The fastest of those runs is the time shown.' },
      { type: 'added', text: 'History is stored as JSON Lines and appended one line at a time, so recording costs nothing on the query path, and it is trimmed to the newest 5,000 entries at startup. A half-written line is skipped rather than losing the file.' },
      { type: 'changed', text: 'Test runs no longer interrupt you: the window opens on a second display when there is one, stays out of the taskbar, and never takes focus.' },
      { type: 'fixed', text: 'The history panel collapsed into a single column because the generic modal body rule outranked its own grid. It no longer borrows that class, and a test asserts the two panes really sit side by side.' },
    ],
  },
  {
    version: '0.7.0',
    date: '2026-09-12',
    title: 'Server-side paging and sorting',
    summary: 'Results are no longer capped, and sorting reaches the whole table.',
    changes: [
      { type: 'changed', text: 'Results page in as you scroll instead of stopping at a hidden 10,000 row cap. The toolbar shows how many rows have been fetched, a plus when there are more, and a page size picker.' },
      { type: 'changed', text: 'Clicking a column header sorts on the server, so the top row is the maximum in the table rather than the maximum of the rows already loaded. Clicking cycles ascending, descending, unsorted.' },
      { type: 'added', text: 'Keyset paging: once the result carries a unique key and every sort column is non-nullable and sorted the same way, the next page is fetched with a row comparison rather than OFFSET, so deep pages stay fast. Anything else falls back to OFFSET, and the toolbar says which is in use.' },
      { type: 'added', text: 'The unique key is appended to whatever you sorted by, making the order total. Without that, paging silently drops and repeats rows wherever the sort has ties.' },
      { type: 'added', text: 'A count-all button runs COUNT(*) over the whole filtered result, on request rather than automatically, since it can be slow.' },
      { type: 'changed', text: 'Opening a table from the sidebar no longer appends LIMIT 500 - paging governs instead, so you can browse the whole thing. A LIMIT you write yourself still caps the set, and pages are served inside it.' },
      { type: 'changed', text: 'The CSV button says "CSV (loaded)" while more rows remain, because it exports what has been fetched.' },
    ],
  },
  {
    version: '0.6.0',
    date: '2026-09-11',
    title: 'Performance tools',
    summary: 'Time two queries against each other, and see why one wins.',
    changes: [
      { type: 'added', text: 'Benchmark (Ctrl+Shift+B) times several statements against each other and reports median, min, p95, max and spread for each, with a bar chart whose lighter band is the interquartile range.' },
      { type: 'added', text: 'Runs are interleaved (A, B, C, A, B, C...) rather than grouped, so a busy moment on the machine hits every variant instead of landing entirely on whichever went first. Warmup runs are discarded so first-read-from-disk cost stays out of the numbers.' },
      { type: 'added', text: 'The verdict is conservative: a win is only declared when the p75 of the fastest variant still beats the p25 of the runner-up. Queries a few percent apart on a noisy laptop are reported as too close to call rather than crowned.' },
      { type: 'added', text: 'Benchmarking a statement that writes is refused unless you turn on roll-back-each-run, so timing an INSERT ten times cannot leave ten rows behind.' },
      { type: 'added', text: 'Explain (Ctrl+Shift+E) and Explain Analyze (Ctrl+Alt+E) draw the plan as a tree with self time per node, its share of execution, actual against estimated rows, cost and buffers. The slowest node by self time is flagged, and nodes whose row estimate is out by 10x or more are called out because that is usually why the planner chose the shape it did.' },
      { type: 'added', text: 'EXPLAIN ANALYZE on a statement that writes runs inside a transaction that is rolled back; plain EXPLAIN never executes anything.' },
      { type: 'added', text: 'Sequential scans over large tables and bad row estimates surface as plain-English hints above the tree.' },
      { type: 'fixed', text: 'EXPLAIN (FORMAT JSON) output arrived as text, because this app deliberately keeps json columns as raw text for lossless round-trips. The plan is parsed explicitly now.' },
    ],
  },
  {
    version: '0.5.1',
    date: '2026-09-11',
    title: 'Tab numbering',
    summary: 'New tabs stop counting into the hundreds.',
    changes: [
      { type: 'fixed', text: 'The tab label and the internal tab id shared one counter, so every close pushed the next "Query N" higher - and because closing the last tab opens a replacement, holding down the close button ran the number away. Twenty-five clicks left the next tab called "Query 27". Ids still never repeat; the label is now the lowest number not already on screen, so closing Query 2 frees that name.' },
      { type: 'changed', text: 'Tabs named after something else - a table, an opened .sql file - no longer consume a Query number.' },
    ],
  },
  {
    version: '0.5.0',
    date: '2026-09-11',
    title: 'Frameless window',
    summary: 'The OS title bar is gone; the tab strip is the title bar.',
    changes: [
      { type: 'changed', text: 'The window is frameless. Minimise, maximise and close are drawn at the end of the tab strip as thin monochrome glyphs that light up on hover, with close turning red. macOS keeps its traffic lights, inset into the sidebar header.' },
      { type: 'changed', text: 'Dragging the tab strip moves the window and double-clicking it still maximises, because the whole strip is a drag region and tabs opt back out.' },
      { type: 'added', text: 'The maximise glyph swaps to a restore glyph, and the chrome dims when the window loses focus, the way native apps do.' },
      { type: 'added', text: 'Rounded window corners while restored, squared off when maximised.' },
      { type: 'fixed', text: 'The collapsed filter row was still occupying its 26 pixels under the grid header: an author display rule was overriding the [hidden] attribute, which left a dead band above the first row and shifted the virtualisation maths by the same amount.' },
    ],
  },
  {
    version: '0.4.0',
    date: '2026-09-11',
    title: 'Version history in the app',
    summary: 'Cobalt now knows what version it is and what changed.',
    changes: [
      { type: 'added', text: 'About window showing the app version, the Electron/Chromium/Node/pg versions behind it, and the server you are connected to.' },
      { type: 'added', text: "What's New, opened from Help or automatically the first time you run a version you have not seen before." },
      { type: 'added', text: 'A changelog kept as data, so the in-app history and CHANGELOG.md can never drift apart — `npm run changelog` regenerates the file.' },
      { type: 'added', text: 'The version number sits next to the app name in the sidebar; click it to open the history.' },
      { type: 'changed', text: 'Releases before this one were reconstructed from the commit history and tagged retroactively; package.json had claimed 0.1.0 the whole time.' },
    ],
  },
  {
    version: '0.3.0',
    date: '2026-09-11',
    title: 'Connection manager',
    summary: 'Several databases open at once, and every tab says which one it runs on.',
    changes: [
      { type: 'added', text: 'A connection manager (Ctrl+Shift+O): searchable list, reorder, duplicate, colours, groups, and an edit form with Test and Connect.' },
      { type: 'added', text: 'Per-tab connection binding, shown as a chip in the editor toolbar. Ctrl+K moves the tab to another connection, connecting it first if needed.' },
      { type: 'added', text: 'Connection colours run down the tab strip, so a production tab is hard to mistake for a local one.' },
      { type: 'added', text: 'Tabs remember their connection across restarts and reattach when it opens.' },
      { type: 'changed', text: 'The sidebar is a tree rooted at each saved connection instead of a flat chip list, so several can be open and expanded side by side without disconnecting.' },
      { type: 'fixed', text: 'Rebinding a tab releases its old backend session, so temp tables and transactions no longer leak across databases.' },
    ],
  },
  {
    version: '0.2.1',
    date: '2026-09-11',
    title: 'Read-only means read-only',
    summary: 'Found by pointing the app at a real database.',
    changes: [
      { type: 'fixed', text: 'A connection marked read-only still showed "+ Row", "Delete row" and "Commit". Nothing could actually be written, but a production connection that advertises edit controls is a trust problem in its own right.' },
      { type: 'changed', text: 'The read-only flag is now enforced in the main process: a write is refused there even if the renderer asks for one.' },
      { type: 'added', text: 'test/realdb.js, a read-only probe that points the data layer at an existing database and reports schema load time, editability across every table, DDL generation and a wide read.' },
    ],
  },
  {
    version: '0.2.0',
    date: '2026-09-11',
    title: 'Filter row',
    summary: 'Filtering searches the whole table, not the page you already loaded.',
    changes: [
      { type: 'added', text: 'A filter box under every column header (Ctrl+Shift+F). Filters run on the server: the query is wrapped in a subquery, the condition goes outside it, and any trailing LIMIT/OFFSET is hoisted out past the filter.' },
      { type: 'added', text: 'Forgiving filter syntax — a bare word means contains on text columns and equals elsewhere, with >=, !=, wildcards, regex, in-lists and null forms available explicitly.' },
      { type: 'added', text: 'Filtered results stay editable: Postgres propagates each column\'s origin table through the wrapper, so you can filter down to a row and edit it in place.' },
      { type: 'added', text: 'Filter values are bound as parameters and operators come from a fixed allowlist, so nothing typed into a box reaches the SQL text.' },
    ],
  },
  {
    version: '0.1.0',
    date: '2026-09-11',
    title: 'First run',
    summary: 'A PostgreSQL editor with an editable results grid.',
    changes: [
      { type: 'added', text: 'Electron shell with saved connections; passwords encrypted through the OS keychain and never handed to the renderer.' },
      { type: 'added', text: 'CodeMirror 6 SQL editor with autocomplete fed from the live schema, and a separate undo history per tab.' },
      { type: 'added', text: 'A real statement splitter that understands comments, escape strings, quoted identifiers and dollar-quoting, so function bodies survive intact.' },
      { type: 'added', text: 'Virtualized results grid, editable when the result comes from one base table and carries a primary or unique key; otherwise it says why not.' },
      { type: 'added', text: 'Grid edits stage locally and commit as one transaction that rolls back whole on any failure.' },
      { type: 'added', text: 'A dedicated backend connection per tab, so temp tables, SET and explicit transactions behave as they do in psql. Ctrl+. cancels through pg_cancel_backend.' },
      { type: 'added', text: 'Wide types (bigint, numeric, timestamps, json) arrive as the exact text Postgres produced, so JS number and Date coercion cannot mangle a round-trip.' },
      { type: 'added', text: 'Schema tree, quick-open table palette, command palette, CSV export, and an error panel with SQLSTATE, detail, hint and a caret under the error position.' },
    ],
  },
];

const TYPES = ['added', 'changed', 'fixed', 'removed'];
const TYPE_LABEL = { added: 'Added', changed: 'Changed', fixed: 'Fixed', removed: 'Removed' };

const current = () => releases[0];

/** Releases newer than `version`, for the "what changed since you last looked" view. */
function since(version) {
  if (!version) return [];
  const i = releases.findIndex((r) => r.version === version);
  return i === -1 ? releases : releases.slice(0, i);
}

/** -1 / 0 / 1, comparing dotted numeric versions. */
function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Group one release's changes by type, in a stable order. */
function grouped(release) {
  return TYPES
    .map((type) => ({ type, label: TYPE_LABEL[type], items: release.changes.filter((c) => c.type === type) }))
    .filter((g) => g.items.length);
}

module.exports = { releases, current, since, compareVersions, grouped, TYPES, TYPE_LABEL };
