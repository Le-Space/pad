# pad

Sheets of plain text, written together in the browser. Peer to peer: OrbitDB
over libp2p, with Yjs merging what two people type at once, and no server
holding the text.

> **Status: milestone 2.** A project with several sheets behind a link, two
> browsers writing on it together, and every save a version that can be looked
> at and restored. Passkeys, encryption and the archive are the milestones
> below. Every push to `main` is tested, published to Aleph IPFS and linked to
> <https://pad.le-space.de>.

Until encryption arrives with milestone 4, **everything written into a project
is public and editable by anyone who has or guesses its three words.** What
that means, and what each milestone changes:
[docs/threat-model.md](docs/threat-model.md).

## Milestones

| #                                             | What                                                                     |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| [1](https://github.com/Le-Space/pad/issues/1) | A project with several sheets behind a link; two browsers write together |
| [2](https://github.com/Le-Space/pad/issues/2) | Versions, and restoring one, from the OrbitDB log                        |
| [3](https://github.com/Le-Space/pad/issues/3) | A passkey as identity: who wrote what                                    |
| [4](https://github.com/Le-Space/pad/issues/4) | Encryption                                                               |
| [5](https://github.com/Le-Space/pad/issues/5) | Archiving on Aleph                                                       |

Open beside them: [checkpoints](https://github.com/Le-Space/pad/issues/6), so
that a new device does not wait for a project's whole history.

## How it works

- **A project** is one OrbitDB `events` database, named by three words:
  `#pad=coral-valle-mar`.
- **A sheet** is a Yjs document. Every save appends one signed Yjs update to
  the project's log; the text on screen is the log, folded.
- **A version** is an entry, named by its hash. What the sheet said then is
  what the entries before it fold to. Restoring one appends entries and
  rewrites nothing.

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

| Here                                 | From simple-todo                                  | Changed                                                                   |
| ------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------- |
| `src/lib/net/`                       | `packages/net/src/`                               | one import path, the storage key prefix                                   |
| `src/lib/p2p/node.js`                | `apps/collab01/src/lib/p2p.js`                    | dialling and relay reservation kept; the todo database and forms gone     |
| `src/lib/storage/`                   | `packages/todo/src/` (storage choice)             | names start with `pad`; OrbitDB's memory storage is loaded on demand      |
| `src/lib/words/`                     | `packages/todo/src/spanish-mnemonic.js`           | storage key prefix, one unused constant removed                           |
| `e2e/support/start-e2e-server.mjs`   | `packages/e2e-kit/src/`                           | its own ports, no `chapter.json`                                          |
| `tools/aleph/`                       | `tools/aleph/` and `packages/net/src/`            | two import paths                                                          |
| `patches/@orbitdb__core@4.0.4.patch` | `patches/` (for 4.0.2)                            | ported to OrbitDB 4.0.4: the same code on top of what 4.0.4 changed there |
| the policy in `svelte.config.js`     | `apps/archived01/svelte.config.js`                | nothing but the comments                                                  |
| the versions in `package.json`       | what `apps/collab01` resolves in `pnpm-lock.yaml` | pinned exactly                                                            |

## Built on

- [OrbitDB](https://github.com/orbitdb/orbitdb): the log, its signatures and
  its replication
- [Yjs](https://github.com/yjs/yjs): merging text
- [CodeMirror](https://codemirror.net) with
  [y-codemirror.next](https://github.com/yjs/y-codemirror.next): the text field
- [Helia](https://github.com/ipfs/helia) and
  [libp2p](https://github.com/libp2p/js-libp2p): blocks and connections
- [orbitdb-relay](https://github.com/NiKrause/orbitdb-relay): the relay that
  introduces peers and holds a copy

## License

MIT
