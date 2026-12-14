# pad

Sheets of plain text, written together in the browser. Peer to peer: OrbitDB
over libp2p, with Yjs merging what two people type at once, and no server
holding the text.

> **Status: a scaffold.** The stack builds and the measurements behind the
> design are in; the pad itself is milestone 1 and not built yet. It will live
> at `pad.le-space.de`.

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
- **A version** is an entry, named by its hash. Restoring one appends an entry
  and rewrites nothing.

Why these, what the alternatives were and what they cost in bytes and
milliseconds: [docs/design.md](docs/design.md).

## Getting started

```bash
pnpm install
pnpm dev
```

Node 22 or newer, pnpm 10. `pnpm build` writes a static site, `pnpm test:unit`
runs the unit tests in Chromium, `pnpm measure` repeats the measurement.

## What came from where

pad is one package and shares no code at build time. What it has in common with
[Le-Space/simple-todo](https://github.com/Le-Space/simple-todo) was copied from
commit `dc4ae8d`:

| Here                                 | From simple-todo                                  | Changed                                           |
| ------------------------------------ | ------------------------------------------------- | ------------------------------------------------- |
| `src/lib/net/`                       | `packages/net/src/`                               | one import path, the storage key prefix           |
| `src/lib/storage/`                   | `packages/todo/src/` (storage choice)             | storage keys and IndexedDB names start with `pad` |
| `src/lib/words/`                     | `packages/todo/src/spanish-mnemonic.js`           | storage key prefix, one unused constant removed   |
| `e2e/support/`                       | `packages/e2e-kit/src/`                           | its own ports, no `chapter.json`                  |
| `patches/@orbitdb__core@4.0.2.patch` | `patches/`                                        | nothing                                           |
| the policy in `svelte.config.js`     | `apps/archived01/svelte.config.js`                | nothing but the comments                          |
| the versions in `package.json`       | what `apps/collab01` resolves in `pnpm-lock.yaml` | pinned exactly                                    |

## Built on

- [OrbitDB](https://github.com/orbitdb/orbitdb): the log, its signatures and
  its replication
- [Yjs](https://github.com/yjs/yjs): merging text
- [Helia](https://github.com/ipfs/helia) and
  [libp2p](https://github.com/libp2p/js-libp2p): blocks and connections
- [orbitdb-relay](https://github.com/NiKrause/orbitdb-relay): the relay that
  introduces peers and holds a copy

## License

MIT
