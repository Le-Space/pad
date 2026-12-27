# Design

What pad stores, how two people's typing becomes one text, and what a version
is. Each decision below was a choice between two ways; the one not taken is
named with the reason.

## The parts

**OrbitDB is the logbook.** It stores, signs, replicates and keeps the history:
an append-only log of signed entries, exchanged between browsers over libp2p and
held by a relay so a device that comes later still finds it.

**Yjs is the format of one line in that logbook.** It decides what an entry
contains and merges changes typed at the same moment. Nothing of Yjs's own
networking is used: no provider, no WebSocket or WebRTC connector.

## Data model

- **A project** is one OrbitDB database of type `events`, named by three
  Spanish words. Anyone who opens that name gets the same address, so the words
  in a link are all a second device needs: `#pad=coral-valle-mar`.
- **A sheet** is one Yjs document: its text and its title. A link can name one:
  `#pad=coral-valle-mar&sheet=<id>`.
- **An entry** is one signed Yjs update for exactly one sheet:

  ```js
  { v: 1, sheet: '<id>', update: Uint8Array, at: 1765700000000 }
  ```

  Typing shows up locally at once and is appended about once per pause.

- **The list of sheets** is not stored anywhere. It is what the log says: the
  sheets that have entries.
- **The text on screen is the log, folded.** The Yjs documents are fed from log
  entries only, never from a side channel. That is what makes a version exact
  (below).

How an entry travels: a new one is published whole on the database's gossipsub
topic, which crosses a relayed connection. Catching up on older entries goes
through OrbitDB's heads exchange and then bitswap, and bitswap needs a direct
connection or the relay holding the database. [AGENTS.md](../AGENTS.md) has the details and
why it matters.

## How text is merged: Yjs updates, not whole texts

Two ways to keep a sheet in a log:

- **A. Every save appends the whole text.** The log orders the saves; the last
  one is the sheet.
- **B. Every save appends a Yjs update.** The sheet is the union of all
  updates, in any order.

pad uses **B**. Milestone 1 is "two browsers write together", and that is the
case where A loses text: two saves made from the same base are two whole texts,
and only one of them can be the sheet.

### Measured

The same simulated writing session for both: typing in bursts of 5 to 40
characters, corrections, insertions and deletions earlier in the text, one save
per burst. A real OrbitDB `events` log (the patched 4.0.2 of that day), signed entries, no
network, no other load on the machine. 300 and 1000 saves in headless Chromium
149 on IndexedDB; 3000 saves in Node 22 on LevelDB.

|                                             | 300 saves (text 5.3 KiB) | 1000 saves (18.4 KiB) | 3000 saves (55.4 KiB) |
| ------------------------------------------- | ------------------------ | --------------------- | --------------------- |
| A: bytes per version, median / largest      | 4.0 / 6.6 KiB            | 10.4 / 19.8 KiB       | 28.9 / 56.8 KiB       |
| B: bytes per version                        | 1.4 KiB                  | 1.4 KiB               | 1.4 KiB               |
| A: the whole log                            | 1.15 MiB                 | 10.2 MiB              | 84.9 MiB              |
| B: the whole log                            | 0.40 MiB                 | 1.35 MiB              | 4.06 MiB              |
| B: read the log and replay it               | 0.15 s                   | 0.47 s                | 0.51 s                |
| B: one version from the middle              | 9 ms                     | 29 ms                 | 254 ms                |
| A new device verifies every entry (A and B) | 1.1 to 1.3 s             | 4.0 s                 | 11 to 15 s            |

What the numbers say:

- **A version in B costs a constant 1.4 KiB**, and 1.35 KiB of that is
  OrbitDB's own frame: signature, keys, clock, and 0.88 KiB of back-references.
  The Yjs update itself is about 65 bytes. A puts the whole text on top of the
  same frame every time.
- **Replaying is cheap.** Applying 1000 updates takes 12 ms; reading them from
  IndexedDB is the larger part.
- **A new device is what costs**: it verifies every signature, about 4 ms per
  entry, the same in A and B. The difference is that A can show text after the
  first entry and B only when all of them are there.
- **Two people at once**: A keeps one save and drops the other one's change
  from the sheet. B keeps both, the same text in either order.

Not measured: the network. The second-device row is verification only; fetching
the entries comes on top.

Run it: `pnpm measure` (Node) and `pnpm measure:browser` (Chromium). The script
is [experiments/merge-cost](../experiments/merge-cost), the raw numbers are in
its `results/`.

### What follows from it

Up to about 1000 entries a project opens in a few seconds on a new device.
Beyond that B needs **checkpoints**: an entry that carries a sheet's whole
state, so a new device can show text from the newest checkpoint while the
history arrives. That is not part of milestone 1.

## One log per project, not one per sheet

Every database has its own heads exchange and its own gossipsub topic, and a
relay holds a new database only after about 35 seconds.

- **Per project** (taken): one database, one topic, one wait at the relay. A new
  sheet is one more entry and is at once on every device that has the project
  open. A sheet's history is a filter over the `sheet` field.
- **Per sheet** (not taken): each sheet's history is separate by construction
  and a device loads only the sheets it opens. But every new sheet is a new
  database, which a second device gets only over a direct connection to its
  author or from the relay half a minute later; and a project of ten sheets is
  eleven topics and eleven heads protocols for a relay to announce.

The price: a device that opens a project fetches and verifies the entries of
all its sheets, also of those it never looks at. Checkpoints answer that too.
One consequence for encryption (milestone 4): one key ring covers a project, so
a member reads all of its sheets.

## What a version is

**Every entry is a version, and its name is the entry's hash.** Its content is
every update of that sheet the entry had seen: the entry itself and everything
before it in the log's graph. OrbitDB's `log.iterator({ lte: hash })` walks
exactly that.

"Had seen" rather than "came before in the list", because the list can change:
a device that was offline may deliver older entries later, and they sort in
before entries that already exist. What an entry had seen never changes, so a
version reads the same today and next year, on every device.

It is also what its author had on screen at that moment, because the documents
are fed from the log only.

**Restoring appends, and rewrites nothing.** A restore is a new entry: a Yjs
update that turns today's text into the version's text, marked with
`restores: <hash>`. Entries are never removed, and what somebody else types
while a restore happens is kept, since the restore is an ordinary update.

With sealed entries (milestone 4) an old version is readable only with the key
of its time.

**Removing a member moves the project** (milestone 4, step 3). OrbitDB checks
every entry it takes in against the access controller as it is now, the old
ones too: taking a member's write permission back would make every fresh
device refuse the entries they wrote before. And hiding their entries inside
the log would depend on the order entries arrive in, which Yjs cannot undo, so
two browsers could end up with different text. A new project with a new key
has neither problem. Its sheets start from one entry each that carries the
text as it stood (`carried: <old project>`), written from a document of its
own so that nothing typed later shares its client ID; the versions before stay
in the old project, which keeps a sealed hint of where it went
(`src/lib/private/moved.js`).

**A refusal waits for the write set.** A device hears a private project's
entries and its access controller's write set by separate heads exchanges, in
either order, and OrbitDB does not try a refused join again until the next
head. So the controller refuses a writer only once its write set has had its
first update since the open, or 20 seconds have passed: once per controller,
shared by every entry (`src/lib/project/write-set.js`).

## As built in milestone 1

| What                        | Where                        |
| --------------------------- | ---------------------------- |
| The link                    | `src/lib/project/link.js`    |
| What an entry says          | `src/lib/project/entry.js`   |
| Sheets folded from entries  | `src/lib/project/sheets.js`  |
| The log, in both directions | `src/lib/project/project.js` |
| The node                    | `src/lib/p2p/node.js`        |
| The editor                  | `src/lib/ui/Editor.svelte`   |
| Markdown, shown and written | `src/lib/editor/`            |

Decided while building:

- **The editor is CodeMirror 6 with `y-codemirror.next`**, without an
  awareness channel. Author colours (milestone 3) need coloured ranges, which a
  `<textarea>` cannot draw. It began as a plain text field; since 2026-12-27 it
  shows Markdown formatted ([below](#markdown-formatted-while-it-is-written)).
- **An entry is written at a pause in typing**: 0.4 s after the last
  keystroke, and no later than 2 s after the first. A title and the text
  typed right after it are one entry.
- **An entry carries at most 256 KiB**, and a reader skips a larger one. So
  the editor refuses a single change of more than 40,000 characters, and what
  is written is split to fit.
- **OrbitDB announces only the entry it was handed.** What it fetched on the
  way to connect that entry to the log arrives without an event, so each
  announcement is followed back until it meets what is already applied.
- **Whoever starts a project writes its first sheet; whoever opens a link
  waits.** A browser that opens a link cannot know whether the project is
  empty or has not arrived yet, so it creates nothing on its own.
- **The database is named `pad-v1-<words>`**, type `events`, open to all. Its
  address follows from that alone.

Each spec says at its top which path it measures:
`e2e/two-browsers.spec.js` a direct connection between two browsers,
`e2e/fresh-device.spec.js` the relay as the only holder of the data.

## As built in milestone 2

`src/lib/project/history.js` (what came before an entry, the order of
versions, the change a restore makes), `versions`, `versionAt` and `restore`
in `project.js`, and `src/lib/ui/History.svelte`.

- **Every entry is a version.** Nothing is grouped or thinned out; the list
  shows a hundred at a time.
- **The order is the log's clock**, then whose clock it was, then the hash.
  The time an entry states is shown and decides nothing.
- **A version's text is read from the log when it is asked for**: the entry's
  back-references are followed to the start, the updates of that one sheet
  are folded, and nothing is kept. That costs a walk and no storage.
- **A restore is an edit.** It replaces the stretch in which the sheet and
  the version differ and leaves alone what they share at the start and at the
  end, so what somebody types elsewhere at that moment is not in its way. It
  is written in pieces of at most 40,000 characters, like typing.
- **A restore says what it restores** (`restores: <hash>` on its entries).
  That is its author's statement: the entry is an update like any other, and
  a browser from milestone 1 reads it as one.
- **The text is restored, the title is not.** A title is a version too, but
  going back to a text should not rename the sheet.
- **There is no undo for a restore other than another restore.** The text
  before it is a version, and the newest one below the restore.

`e2e/versions.spec.js` measures it over a direct connection between two
browsers, and its last test with the relay as the only holder.

## Finding a relay

The deploy bakes in the address of the relay that answered then. A relay that
is deployed again on Aleph comes back with a new peer ID and a new `*.2n6.me`
name, and the baked address points nowhere until pad is built again. Two ways:

- **A. Build pad again after every relay deploy.** Nothing new in the browser,
  and every page still open, or cached, or opened from an old link to a CID,
  is cut off until then.
- **B. Look on Aleph when the baked relay does not answer** (taken). The relays
  register there, signed. pad uses `alephBootstrapDiscovery` from
  `@le-space/aleph-bootstrap`, as deContact does: the relays found are
  remembered and dialled at once on the next start, and Aleph is asked again
  when nothing is remembered, when what is remembered is six hours old, or
  when none of it answers within ten seconds. Only registrations signed by one
  of Le Space's two relay accounts count (`trustedOwnerAddresses`), and the
  remembered ones are checked again on every load. What is remembered follows
  the storage choice. Builds for development and the tests never look: they
  have a relay of their own.

A relay found this way counts as a relay everywhere pad asks
(`relayPeerIds()`): in the status line, and in what the tests call "others".

## Who writes: the start card

The start card asks who writes before anything else. Three layouts were drawn
when Nostr came:

- **A. One more line** on the card as it was: a radio button "Use my Nostr
  key" below the passkey choices. Smallest change; the card stays long.
- **B. Buttons first** (taken). The first step is only who writes: "Use my
  passkey", "Create a passkey", "Use my Nostr key" when an extension is in
  the page, and "Continue without identity". The second step is the name
  (with a passkey or a Nostr key, unchecked either way), the project (open or
  private), what to keep, the notice of what is public, and the button that
  starts. Shortest first screen.
- **C. A card for each way**, with what it can do (open, private). Clearest
  about the limits, the most to read.

The extension is found by reading `window.nostr` for two seconds
(`detectNostrSigner`), which asks it nothing, and only on a host whose
statements pad accepts: `pad.le-space.de`, and in a build for development the
host it is served from. Elsewhere the button is not shown. Nothing on the
first step leads to a prompt: a passkey or an extension is asked only after
the button on the second step. A Nostr key opens open projects only, so on a private project's
link its button is shown and disabled, and a private new project stays
unavailable after choosing it.

## What "simple" leaves out

No comments, no plugins, no chat. The two things a pad is known for and that
stay: the timeline (milestone 2) and author colours (milestone 3). Formatting
was left out too, until 2026-12-27.

## Markdown, formatted while it is written

A sheet is still one text, and that text is Markdown. What changed is how it
is shown. Each reader chooses, for themselves and on every sheet:

| View         | What it shows                                                                    |
| ------------ | -------------------------------------------------------------------------------- |
| Live preview | headings, bold, lists, tasks, links; the signs only on the line the cursor is on |
| Markdown     | the text as it is stored, with every sign                                        |

**Why not an editor that stores rich text.** Tiptap and Milkdown keep a
document as a tree (`Y.XmlFragment`), pad keeps a text (`Y.Text`). Moving over
would mean converting every sheet that exists and building versions, restore
and author colours a second time. Switching between the two on one sheet would
convert it back and forth while others write in it. One text with several views
has none of that: the view is decoration, and nothing it does reaches the log.

**A button writes signs, never words.** Making somebody's sentence bold inserts
two signs before and two after it. The sentence stays theirs, in the colours
and in the versions (`src/lib/editor/commands.js`).

**No HTML is made from a sheet**, because others write it. What the preview
adds to the text is a class, a bullet, a box or a link's arrow
(`src/lib/editor/live-preview.js`).

Not there yet: a view that never shows a sign, tables, pictures, and versions
shown formatted. A picture from elsewhere would need the policy opened, and
would tell its server who reads the sheet.

## Decided

| Decision                         | Taken                              | When       |
| -------------------------------- | ---------------------------------- | ---------- |
| How text is merged               | B, Yjs updates as log entries      | 2026-12-14 |
| Logs                             | one per project                    | 2026-12-14 |
| Name and domain                  | `pad`, `pad.le-space.de`           | 2026-12-14 |
| Shared code                      | copied, with a table of its origin | 2026-12-14 |
| Relay when the baked one is gone | B, found on Aleph, remembered      | 2026-12-20 |
| Start card with Nostr            | B, who writes first, as buttons    | 2026-12-21 |
| Formatting                       | Markdown, one text, several views  | 2026-12-27 |
