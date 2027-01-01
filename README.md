# pad

Sheets of Markdown, written together in the browser and shown formatted. Peer
to peer: OrbitDB over libp2p, with Yjs merging what two people type at once.
The text is in the browsers that chose to keep it, and on a relay, which keeps
a copy so that a browser that comes later still finds it.

> **Status: milestone 4.** A project with several sheets behind a
> link, two browsers writing on it together, every save a version that can be
> looked at and restored, and a passkey to write with: every version says whose
> passkey signed it, and each author's text has their colour. A private project
> is sealed, and its creator lets members in on request and removes them, which
> moves the project to a new key. Every push to `main` is tested, published to
> Aleph IPFS and linked to <https://pad.le-space.de>.

**A new project is private**: sealed in the browser, read and written by its
creator and the people they let in, each with a passkey. Losing that passkey
loses the project. An open project is there for whoever chooses one:
**everything written into it is public and editable by anyone who has or guesses
its three words.** What that means, and what each milestone changes:
[docs/threat-model.md](docs/threat-model.md). Short answers to common questions:
[docs/faq.md](docs/faq.md).

## Milestones

| #                                             | What                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| [1](https://github.com/Le-Space/pad/issues/1) | A project with several sheets behind a link; two browsers write together |
| [2](https://github.com/Le-Space/pad/issues/2) | Versions, and restoring one, from the OrbitDB log                        |
| [3](https://github.com/Le-Space/pad/issues/3) | A passkey as identity: who wrote what                                    |
| [4](https://github.com/Le-Space/pad/issues/4) | Encryption                                                               |

Open beside them: [checkpoints](https://github.com/Le-Space/pad/issues/6), so
that a new device does not wait for a project's whole history.

Not planned for now: [an archive outside the browser](https://github.com/Le-Space/pad/issues/5),
on Aleph, on Filecoin or in a file.

## How it works

- **A project** is one OrbitDB `events` database. An open one is named by three
  words: `#pad=coral-valle-mar`.
- **A private project**, which a new one is unless somebody chooses otherwise,
  is named by its address, `#db=zdpu…`, and written by its creator and its
  members. Every entry is sealed with AES-GCM
  under the project key, and the key itself is in the log as grants: sealed
  with HPKE and X-Wing to an agreement key each member's passkey gives (PRF).
  No key is stored anywhere; the passkey opens it again. Someone with the link
  asks to be let in, live over gossipsub, and the creator lets them in with
  one click.
- **A sheet** is a Yjs document. Every save appends one signed Yjs update to
  the project's log; the text on screen is the log, folded.
- **A version** is an entry, named by its hash. What the sheet said then is
  what the entries before it fold to. Restoring one appends entries and
  rewrites nothing.
- **An author** is a passkey's DID, or in open projects a Nostr key shown by
  its `npub`, checked with every entry, and the name its owner typed, which is
  not; or "anonymous" without either. The key that signs is derived from
  the passkey, or vouched for by the Nostr extension, and held in memory only,
  so every session asks again.
- **A colour** follows Yjs's client IDs back to the entries that wrote under
  them. A client ID used by more than one author is nobody's, and its text
  has no colour.
- **An identity document** travels beside a writer's entries, on a gossipsub
  topic of the project's own, so that a browser reached only over a relay's
  circuit can check them; bitswap does not cross a circuit. A browser that only
  reads sends none.

Why these, what the alternatives were and what they cost in bytes and
milliseconds: [docs/design.md](docs/design.md).

## Getting started

```bash
pnpm install
pnpm test:unit
pnpm test:e2e
```

Node 22 or newer, pnpm 10. The browser tests start a relay of their own and
build the app against it; nothing leaves the machine.

`pnpm dev` needs a relay to talk to. Copy `.env.example` to `.env` and put one
relay address in it; `pnpm relays` prints the ones Le Space runs. What is
written there is as public as anything on pad.

`pnpm build` writes the static site, `pnpm measure` repeats the measurement
behind the design.

## What came from where

pad is one package and shares no code at build time. What it has in common with
[Le-Space/simple-todo](https://github.com/Le-Space/simple-todo) was copied from
commit `dc4ae8d`:

| Here                                       | From simple-todo                                          | Changed                                                               |
| ------------------------------------------ | --------------------------------------------------------- | --------------------------------------------------------------------- |
| `src/lib/net/`                             | `packages/net/src/`                                       | one import path, the storage key prefix                               |
| `src/lib/p2p/node.js`                      | `apps/collab01/src/lib/p2p.js`                            | dialling and relay reservation kept; the todo database and forms gone |
| `src/lib/storage/`                         | `packages/todo/src/` (storage choice)                     | names start with `pad`; OrbitDB's memory storage is loaded on demand  |
| `src/lib/words/`                           | `packages/todo/src/spanish-mnemonic.js`                   | storage key prefix, one unused constant removed                       |
| `e2e/support/start-e2e-server.mjs`         | `packages/e2e-kit/src/`                                   | its own ports, no `chapter.json`                                      |
| `tools/aleph/`                             | `tools/aleph/` and `packages/net/src/`                    | two import paths                                                      |
| `patches/@orbitdb__core@4.0.4.patch`       | `patches/` at `2deffb6` (Le-Space/simple-todo#204)        | nothing                                                               |
| the policy in `svelte.config.js`           | `apps/archived01/svelte.config.js`                        | nothing but the comments                                              |
| the versions in `package.json`             | what `apps/collab01` resolves in `pnpm-lock.yaml`         | pinned exactly                                                        |
| `src/lib/identity/passkey.js`              | `apps/passkey01/src/lib/passkey-identity.js` at `fafe154` | its storage key; only the passkey's public part is ever kept          |
| `src/lib/identity/restored-signing-key.js` | `packages/todo/src/restored-signing-key.js` at `fafe154`  | nothing                                                               |
| `e2e/support/webauthn.mjs`                 | `packages/e2e-kit/src/webauthn.mjs` at `fafe154`          | one comment                                                           |
| `src/lib/identity/identity-documents.js`   | `apps/escrow01/src/lib/identity-blocks.js` at `dea5c0a`   | the topic is the project's own; it tells of each document it files    |

## Built on

- [OrbitDB](https://github.com/orbitdb/orbitdb): the log, its signatures and
  its replication
- [Yjs](https://github.com/yjs/yjs): merging text
- [CodeMirror](https://codemirror.net) with
  [y-codemirror.next](https://github.com/yjs/y-codemirror.next): the text
  field, and the Markdown in it
- [Helia](https://github.com/ipfs/helia) and
  [libp2p](https://github.com/libp2p/js-libp2p): blocks and connections
- [orbitdb-relay](https://github.com/NiKrause/orbitdb-relay): the relay that
  introduces peers and holds a copy
- [orbitdb-identity-provider-webauthn-did](https://github.com/Le-Space/orbitdb-identity-provider-webauthn-did):
  a passkey as an OrbitDB identity

## License

MIT
