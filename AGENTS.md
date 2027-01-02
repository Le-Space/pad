# Agent guidance: pad

Read [docs/design.md](docs/design.md) first. It says what an entry is, why the
text is a fold of the log, and which decisions are taken.

## The invariant

**A sheet's Yjs document is fed from log entries only.** Local typing goes into
the document and into the log; a remote change reaches the document because its
entry was joined into the log, never by another route. Versions, restore and
author colours all rest on this: a version is "everything an entry had seen",
and that is only the text its author had on screen if nothing bypassed the log.

So no Yjs provider, no awareness channel that carries document updates, no
"apply it now and log it later" for remote changes.

## A circuit carries data. What stops a protocol is a flag

The same lesson as in
[Le-Space/simple-todo](https://github.com/Le-Space/simple-todo/blob/main/AGENTS.md),
where it is measured. Read it there before concluding that anything "does not
work over a relay". In short:

- libp2p marks a relayed connection _limited_ and opens a protocol stream on it
  only if the protocol says it may (`runOnLimitedConnection`), on both sides.
- gossipsub sets the flag (`src/lib/net/libp2p-config.js`), so **a new entry
  crosses a circuit**: OrbitDB publishes the whole entry on the database's
  topic.
- Since OrbitDB 4.0.4 the heads exchange sets the flag too, on both sides. A
  head is one whole entry, and a circuit's budget is small (128 KiB and two
  minutes at library defaults), so it may or may not fit.
- bitswap does not, so **the entries a head points back to need a direct
  connection, or the relay holding the database**. The relay holds a new
  database only after about 35 seconds.
- Tell relayed from direct by `connection.limits == null`, never by the
  address.

A test that asserts on replication says which of these paths it measured.

## The patch is not optional

`patches/@orbitdb__core@4.0.4.patch` fixes the heads exchange: without it a
peer that subscribed before the other started never exchanges heads, and
nothing tries again once the direct connection to a peer first met over a
circuit opens. 4.0.4 does not contain the fix. The patch is the one
simple-todo uses (Le-Space/simple-todo#204), taken unchanged; it follows
`src/sync.js` of orbitdb/orbitdb#1260. What it does:

- every heads exchange is tracked on its own, in both directions, so one that
  was called off cannot disturb a newer one with the same peer;
- an unlimited connection to a subscriber starts a new exchange, or one more
  after the exchange in flight;
- this side dials at most eight exchanges at once, outside the queue that
  holds pubsub updates;
- heads learnt through an exchange are announced on the database's topic,
  after a random wait of up to a second and only if nobody put them there
  meanwhile, so a peer in the middle does not keep an entry to itself;
- `stop()` ends the exchanges in flight and waits for them.

Known limitation, not fixed here: when the direct connection follows a circuit
late, an entry can arrive up to 30 seconds after it opens, because a join that
started over the circuit waits for its blocks first
(Le-Space/simple-todo#203). pad keeps bitswap off circuits, so it has the
same exposure.

`pnpm-workspace.yaml` also makes the relay the tests start use this one
OrbitDB; a second copy in the tree would be an unpatched one. After pulling a
change to the patch, reinstall; check with

```bash
grep -c handleConnectionOpen node_modules/@orbitdb/core/src/sync.js
```

which must print 3.

## Helia and bitswap go together, and pad asks twice

`helia` 7.1.16 and `@helia/bitswap` 4.0.20 were released as a pair. Bitswap
4.0.20 looks for a block a peer wants once, and again when Helia announces it;
Helia up to 7.1.15 announces a block before it has stored it. Together, a peer
that asked too early is not answered on that connection any more. Raise both or
neither; `src/lib/p2p/blocks.spec.js` fails for a pair that does not fit.

The other side may still be such a pair: a relay that was not rebuilt, a
browser with an older pad. So pad sends the list of what it is missing again
every five seconds (`src/lib/p2p/ask-again.js`), which makes the other side
look afresh. It uses a method of bitswap the library does not document;
`ask-again.spec.js` says when it is gone.

OrbitDB waits 30 seconds for a block, then drops the entry it was reading and
does not come back to it by itself. Anything that can hold a block back for
longer than that still loses an entry until the next one, or the next
connection, brings it back.

## Working here

- **English** in everything that goes into the repository: code, comments,
  docs, issues, pull requests, commits.
- **Stage paths one by one**, never `git add -A`. `.gitignore` anchors its data
  folders to the root (`/orbitdb`, `/relay`) so that a source file whose name
  starts with `orbitdb` is not silently ignored; keep it that way.
- **No real data** in anything public: no names, addresses or text from real
  use in tests, fixtures, issues or docs.
- **Never print tokens, environment or configuration.**
- **pnpm installs isolated** here (`.npmrc`), on every machine. A hoisted
  install resolves packages a file never declared and goes green where CI goes
  red. pnpm 10 reads overrides, build approvals and patches from
  `pnpm-workspace.yaml`, not from `package.json`.
- **Versions are pinned** to what simple-todo resolves. A lockfile regenerated
  in passing lifts transitive libp2p packages nobody measured; install with
  `--frozen-lockfile` and change versions on purpose.

## Tests

- **What the relay holds is asked per entry.** Its record of a database
  (`GET /pinning/databases`, `lastRecord`) is taken when it first syncs that
  database and keeps naming that entry, whatever is written afterwards. A spec
  that lets the authors leave waits with `relayHoldsWhatThisBrowserHas`
  (`POST /pinning/has-entry` for each of the browser's newest entries). The
  app itself never calls `/pinning/*`.
- Unit tests run in Chromium (`pnpm test:unit`), next to the modules they test.
  The browser suite (`pnpm test:e2e`) reads the app through `window.__padE2E`,
  which exists only in a build made for the tests and only once a project is
  open; `e2e/support/pad.mjs` waits for it.
- Every milestone has at least one two-browser test, and **green means every
  test passed on its first try**.
- The browser suite starts its own relay and preview server. All six ports move
  by environment variable (`e2e/support/ports.mjs`); relay ports stay below 32768.
- One worker: every spec drives two browsers that have to meet through the one
  relay the suite starts.
- The E2E build runs with `NODE_ENV=development`, so `import.meta.env.PROD` is
  false in it. To tell the dev server from a build, use `import.meta.hot`.
- A spec that wipes or adds a device waits until the relay holds the project
  before it does.

## Passkeys

- **The signing key lives in memory, in both storage choices** (decided for
  milestone 3). `createOrbitDBFor` in `src/lib/p2p/node.js` hands OrbitDB a
  keystore in memory whenever there is a passkey. What may be kept, and only
  when the reader chose to keep things: the passkey's public part
  (`pad.webauthnCredential`) and the identity statement the passkey signed
  (`webauthn-identity-proof:…`). Both are public. In memory mode the latter is
  removed right after the identity is made.
- **Register the provider on every path**, with a passkey or without
  (`useIdentityProvider`). A browser that does not know the `webauthn` type
  cannot check a passkey's entries and keeps none of them.
- **The prompt count is a promise the start card makes** ("asks three times",
  "once if this browser kept it"), and `e2e/passkey.spec.js` asserts it with
  `recordCeremonies`. Change one, change both.
- **The step dialog is off in test builds**, so that the virtual
  authenticator is not held up by a "Continue". A spec about the dialog sets
  `window.__padPasskeySteps` in an init script.
- **A virtual authenticator belongs to one page.** Its PRF secret does not
  travel when a credential is copied to another context, so "the same passkey
  on a second device" cannot be tested with two of them; a reload of the same
  page can.
- **A passkey belongs to its address.** The relying party is the hostname: a
  passkey made on `localhost` does not work on `pad.le-space.de`.
- **The name is a claim.** It is cleaned when written and when read
  (`cleanName`), shown in quotes, and shown only beside a passkey's DID. A
  version without a passkey is "anonymous", whatever its entry says.
- **Colours rest on client IDs, which nobody signs.** `authorship.js` keeps,
  per sheet and client ID, every identity document that wrote under it; the
  client ID is an author's only while all of them resolve to one DID
  (decided: contested means nobody's). The rule must not depend on the order
  entries arrive in. `colour-ranges.js` reads Yjs's item list (`_start`,
  `right`), which has no public API; its spec notices if that moves.
- **Identity documents travel beside the entries**
  (`src/lib/identity/identity-documents.js`, ported from simple-todo's
  escrow01). OrbitDB fetches a signer's document over bitswap, which does not
  cross a circuit; gossipsub does. The topic is the project's own
  (`identityTopic`), never under `/orbitdb/`, which a relay reads as a
  database to open. A session sends its own document only once it has
  written, ahead of its first entry and then to every peer that joins; a
  reader announces nothing. `getIdentity` is wrapped before the project
  opens, because the first entries already ask for documents.
- **Yjs moves a document to a new client ID** when it reads text under its
  own. That is what lets a robbed author write on in their colour; it is also
  why a forger, and the test hook `forgeUnder`, set the client ID only after
  reading the sheet in. A test that forges any other way forges nothing.

## Markdown

- **The text is the only truth.** The live preview (`src/lib/editor/live-preview.js`)
  is decorations over the sheet's `Y.Text`; it never dispatches a change, except
  the one character of a box somebody ticks. A view that has to write to the
  text to show it breaks versions, author colours and the other readers.
- **A command changes signs, never words** (`src/lib/editor/commands.js`).
  Replacing a line to format it would make whoever pressed the button its
  author; `commands.spec.js` checks who owns what afterwards.
- **No HTML from a sheet.** Text reaches the page as text, a class, or one of
  the three widgets. A link's address goes through `safeHref`, and only what it
  returns is ever an `href`.
- **Use `markdownLanguage`, not `markdown()`,** from `@codemirror/lang-markdown`.
  The function brings the HTML, CSS and JavaScript parsers into the bundle.
- **Lines open and close only when the mouse button is up.** Otherwise the
  signs that appear under a click move the text, and the click selects the
  wrong words.

## Private projects

- **A new project is private, and an open one is never a fallback.** With a
  passkey the start card has "Private" chosen; without one, nothing is chosen
  and `start()` in `src/routes/+page.svelte` refuses. A passkey that turns out to
  have no PRF starts nothing either: the card says so, keeps that passkey for
  an open project, and the choice stays with the person. In specs,
  `answerStartCard` without `kind` gives a private project with a passkey, and
  needs `kind: 'open'` without one.
- **Sealing goes through one seam, the codec** (`src/lib/project/codec.js`).
  `openProject` takes `codecFor(address, { signedByCreator })`; an open project's codec passes
  entries as they are, a private project's is its key ring
  (`src/lib/private/key-ring.js`). `decode` answers `HANDLED` for what is no
  entry (a grant), `WAITING` for a sealed entry whose key has not arrived, and
  `null` for one that does not open. Waiting entries are folded when a key
  arrives: the log is read newest first, so the grant, which is written first,
  is read last.
- **The formats are versioned and bound** (`src/lib/private/sealing.js`). A
  sealed entry is `{ v: 1, sealed: { epoch, iv, ct } }`, AES-GCM over the
  entry's dag-cbor, with the database's id and the epoch as additional data. A
  grant is `{ v: 1, grant: { epoch, to, envelope, publicKey } }`, the envelope
  the provider's `sealFor` (`./vault/handover`, X-Wing, `v: 2`), its slot the
  database, epoch and DID; `publicKey` is the member's agreement key, kept for
  sealing a later epoch to them (grants from step 1 have none). Change a
  format, change its version and its `info`/label strings.
- **Only the creator's grants count.** Members are writers, so a member could
  append a grant with a key of their own choosing. The key ring skips every
  grant not signed by an admin of the access controller (`signedByCreator`).
  The admin set is the controller database's own write list, fixed when the
  project is made; nothing grants `admin`.
- **Members get in by request, live only** (`src/lib/private/access-request.js`,
  `requests.js`; decided for milestone 4). The asking page publishes a signed
  request — DID, name, public agreement key, its identity document — on
  `pad/requests/v1/<db id>`, at once, when a subscriber appears, and every 5 s
  until its key arrives. Only the creator's session subscribes. Letting in is
  `grant('write', did)` first, then a grant sealed to the request's key, made
  from the bytes of the creator's own grant (`withKeyBytes`), which are wiped
  afterwards. Do not store requests: the relay holds nothing of them by
  decision. A member's write that lands before its permission is retried
  every 2 s by the writer, like any refused write.
- **The PRF output is read once, by the app**, right after the passkey is
  created or found (`prfOutputOf` in `src/lib/identity/passkey.js`), and handed
  to the provider (`prfOutput`) and to the session, which derives the
  agreement key and wipes the bytes. The provider then does not ask again, so
  the prompt counts stay what the start card promises; a restore already read
  it and is not asked at all. Read it without a `prfInput` of your own: the
  signing key must come from the same bytes as before.
- **No handover by hand.** Key handover is the provider's `./vault/handover`
  (Le-Space/orbitdb-identity-provider-webauthn-did#113): no X25519 of pad's
  own, no `@noble/*` import. If a step needs what the provider does not have,
  stop and ask.
- **A private database is told by its name and controller**: `pad-private-v1-`
  followed by 32 random hex digits, type `events`, controller `orbitdb`. One
  opened by an address that is not all three is closed again. The controller
  is registered under OrbitDB's own type, because a database opened by its
  address builds its controller from the registry, not from what the caller
  passes.

## What a passkey keeps for itself

`src/lib/own/` is the one place for data that belongs to a person and to no
project (`session.own`, null without a PRF output). `own.device` stays on this
device, `own.shared` is the same on every device of the passkey. The shelves of
both have the shape `@le-space/ucep` takes as a store.

- **Which part.** A pairing goes into `shared` (decided: one pairing holds on
  all devices). What names this session's peer ID goes into `device`. What
  changes often does too: the shared log keeps every entry for good.
- **Never open `shared` at the start.** Its first use subscribes to an address
  that is the same in every session, and every connected peer sees that. Use it
  behind a click that needs it.
- **It must not name the DID.** Its log has a key and an OrbitDB instance of
  its own (`own-log.js`); opened with the session's instance, its controller
  would carry the DID.
- **Later wins, by the writer's clock, not by the order of the log**
  (`shared-store.js` says why). A record that does not open counts as not there.
- **An empty shelf says nothing until `shared.arrived()` is true.** Before that
  nobody has answered yet.
- The device's database is named in `storage-mode.js`, so that "keep nothing"
  deletes it. The labels keys are derived under are fixed: changing one empties
  every store.

## The address book

`src/lib/contacts/` asks a person's address book over UCEP's `contacts`
extension (`session.contacts`, null where `session.own` is; made on the first
call). `connection.svelte.js` holds what the page knows of it; the app switch in
the header (`src/lib/apps/`) and the box below it (`src/lib/ui/AddressBook.svelte`)
show that and nothing else.

- **`src/lib/apps/constellation.js` is Le-Space/invoice's, unchanged.** Every app
  is to show the same switch. What differs goes into `model.js`; a change to the
  element is made there first and taken over here.
- **Opening the switch is the first call**, never the start of the page: it opens
  `own.shared`. Until then the switch must not say "not connected".

- **Sign-in or nothing.** A grant without a secret belongs to a peer ID, and
  pad's is gone after a reload. `pair` reads the manifest first and refuses an
  address book that does not offer sign-in, before anybody is asked to sign.
- **Never call `consumer.start()`.** It asks every peer that offers an extension
  for its manifest, and pad's node meets strangers.
- **Only the grant is stored**, in `own.shared`. The statement of the day names
  this session's peer ID and stays in the library's memory.
- **Count the prompts.** Two for a pairing, none for `visit()`, one for the first
  `apps()` or `disconnect()` of a page. Each needs a click before it: the hook of
  `passkeyProof` goes through the provider's dialog between two prompts, with the
  words in `steps.js`, inside `withPasskeySteps`.
- **A stopped prompt ends nothing.** Any other failure to reach the address book
  still ends the pairing on this side.
- **Ask for a permission when something uses it**, not before. The list is
  `SCOPES` in `contacts.js`. `contacts:app:read` came before its use, because a
  pairing needs one; the box says that pad shows none of it yet.
- **What comes back is untrusted.** `appsAnswerOf` leaves out an entry that breaks
  a rule of the extension's document; nothing is paired or called because an
  answer named it.
- **An error is told by its kind** (`problem.js`). A failed dial has no `code`,
  which means "away".
- The browser test's address book is a peer in the test's process
  (`e2e/support/address-book.mjs`), so the path is the relay's circuit.

## Security rules that are already decided

- Cryptography through WebCrypto first. No direct `@noble/*` import as a new
  dependency.
- No key in plain text in local storage. Keys live in memory, or wrapped.
- A passkey prompt only behind a click, never on load.
- Identity proofs strict (`acceptLegacyProofs: false`).
- An envelope that hands a key over carries a version number, so the scheme can
  change.
- OrbitDB's `documents` type drops the encryption option silently; pad uses
  `events`.
- [docs/threat-model.md](docs/threat-model.md) changes in the same pull request
  as the code it describes. A page that promises more than the code delivers is
  worse than none.
