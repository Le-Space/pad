# What pad protects against, and what not

pad is built in five milestones, and the protections arrive with them: who
wrote what with milestone 3, encryption with milestone 4. This page says plainly
what that means for anyone who types something into it: first what holds until
then, then what each milestone changes.

> **Where the code is:** milestone 3: writing with a passkey, every version
> saying whose passkey signed it, each author's text in their colour, and the
> identity documents travelling beside the entries. This page describes that,
> and changes in the same pull request as the code it describes. The table at
> the end says what the later milestones are planned to change; none of that is
> built.

The short version until milestone 4: **treat everything you write as public,
and editable by anyone who has or guesses the project's three words.**

Weaknesses in the code itself are a separate matter; report them privately to
security@le-space.de.

## What is at stake

| Asset               | Until the milestone that changes it                                                                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The text of a sheet | Entries in one database per project. Unencrypted, writable by all (`IPFSAccessController({ write: ['*'] })`).                                                                                           |
| Its history         | Every save stays in the log. The log is append-only and replicated; a restore adds an entry and removes none.                                                                                           |
| The project's name  | Three words from a list of 64. That is 262,144 names, and a project's address follows from its name alone. **A name, not a secret.**                                                                    |
| The author key      | Without a passkey: a software key OrbitDB generates. In memory it is new after every reload; kept on the device it stays, and what it signed is recognisably by the same author. With a passkey: below. |
| A passkey's DID     | The passkey's own public key, written as `did:key:…`. Public: it stands beside every entry its owner writes, in every project on this address.                                                          |
| The signing key     | Derived from the passkey's PRF output, so one passkey gives one key on every device. Held in the page's memory only, in both storage choices, and asked from the passkey again every session.           |
| The author's name   | What its author typed on the start card. It travels in every entry they write, readable by the relay and by anyone with the link until milestone 4. Nothing checks it.                                  |
| Who talks to whom   | Peer IDs, IP addresses, the time you were online.                                                                                                                                                       |
| The app itself      | The JavaScript your browser runs, served from an IPFS gateway.                                                                                                                                          |

## Who is involved, and what each one can do

- **Anyone who has the link, or guesses the words.** Reads every sheet and its
  whole history, writes, and can empty a sheet. The addresses of all 262,144
  possible projects can be computed without asking anyone, so "nobody knows our
  three words" protects nothing.
- **The relay** ([orbitdb-relay](https://github.com/NiKrause/orbitdb-relay)).
  Introduces peers, carries traffic between browsers that cannot reach each
  other, and keeps a copy of the project so a device that comes later still
  finds it. It sees your IP address and peer ID, reads whatever is not sealed,
  and can stop serving. It cannot write under another peer's key.
- **A peer you connect to directly.** WebRTC hands it your IP address. That is
  what a direct connection is.
- **Every other browser on the same relay.** Browsers find each other through
  one announcement channel the relay forwards, and it is the same channel for
  every app that uses this relay. pad connects to whoever announces there, not
  only to browsers in your project. They learn your peer ID and your IP
  address, and that you were online; a project's text they get only by asking
  for the project. ([#7](https://github.com/Le-Space/pad/issues/7))
- **STUN servers.** Finding a route out of your network asks public STUN
  servers (Google, Twilio) for your address as seen from outside. They learn
  your IP, not your text.
- **Whoever serves the app.** The domain points at a build on IPFS; a public
  gateway delivers it and sees that you loaded it. A build changed on the way
  could do anything the page can.
- **Someone with your device or browser profile.** Depends on the storage
  choice, below.
- **A browser extension allowed on the site.** Sees what the page sees, and can
  use every key the page holds.

## What milestone 1 protects against

- **Connecting before you were told.** The page contacts no relay and stores
  nothing until the start screen was answered, and that screen says what
  follows: public, editable, your IP address visible to the relay and to
  other browsers.
- **A foreign script in the page.** A Content Security Policy from the first
  commit: scripts only from the page's own origin, plus the hash of the one
  inline script the framework writes. What is published may connect to TLS
  hosts only, and the deploy checks that.
- **The project's name reaching the server that delivers the page.** The three
  words travel in the link's fragment, which a browser does not send.
- **Reading the traffic on the way.** Connections between peers are encrypted
  (Noise on libp2p connections, DTLS on WebRTC), and a browser may not open an
  unencrypted WebSocket from an HTTPS page. An observer on the network sees
  that you use the app, not what travels. The content is public by other means,
  so this protects the connection rather than the text.
- **Losing text when two people write at once.** Both changes are kept, in
  whatever order they arrive ([design.md](design.md)).
- **Asking strangers for your data.** Blocks are fetched from peers over
  bitswap only; no public HTTP gateway is asked which content this browser is
  looking for.
- **Leaving traces after a session, in memory mode.** Text, blocks and the
  author key live in memory; a reload starts with a fresh key.
- **Text that tries to become code.** A sheet and its title are shown as text,
  never as markup.
- **An entry that is no entry.** Anyone may append anything. What is not a
  version 1 entry, names no valid sheet, carries more than 256 KiB or is no
  Yjs update is skipped, and the sheets stay as they were.

## What milestone 3 protects against

- **Writing under somebody else's passkey.** An entry enters a log only with
  a valid signature by the key its identity names, and a passkey identity
  names that key in a statement the passkey itself signed. Without the passkey
  (the device, and its fingerprint, face or PIN) nobody makes an entry that
  shows its DID.
- **A signature made for something else standing in for an identity.**
  Identity statements in the provider's first format are refused
  (`acceptLegacyProofs: false`): their challenge was a bare hash, so one
  signature made for anything else could have served as one. pad never wrote
  them.
- **The signing key on the disk.** It lives in the page's memory and nowhere
  else, also when you chose to keep the project. A copied browser profile
  holds the passkey's public part and its signed identity statement, both
  public, and no key to write with. The price: every session asks the passkey
  again, once if this browser kept its public part, three times if not.
- **A prompt you did not ask for.** The passkey is asked only after a click on
  the start card. Each later prompt is announced first, with what it is for,
  and starts only from your click.
- **Being announced by reading.** A browser sends the identity document it
  signs with, on the project's topic, only once it has written an entry there:
  from then on its entries name that document anyway. A browser that only
  reads announces nothing; others in the project see a peer, not a passkey.
  The documents are public and ask nothing of who receives them: one is filed
  under the hash of its bytes, and OrbitDB checks it as it checks one fetched
  from the network.

## What it cannot protect against

- **Anyone reading your sheets.** No encryption before milestone 4. Do not type
  anything you would not put on a public notice board.
- **Anyone changing or emptying them.** No access control. Anyone can add
  sheets, rename them, empty them, and restore any version of them. Nothing
  is lost by any of this, since every earlier state stays a version; but
  nothing stops it from happening again either.
- **A restore that is none.** "Says it restores …" in the list of versions is
  what the entry's author states. The entry is an update like any other and
  can change the sheet to anything.
- **Not knowing who wrote what, without a passkey.** An entry written without
  one is signed by a key that was generated a moment ago and belongs to nobody
  in particular. The signature proves "the same browser session", never
  "Alice", and the list of versions says "anonymous".
- **A name that is not who it says.** With a passkey, what is checked is the
  DID: the same eight characters and the same colour mean the same passkey.
  The name in quotes beside it is what its author typed, and anyone can type
  "Alice". That a DID is Alice's you learn outside pad, by comparing it with
  Alice. Eight characters are about 47 bits: finding a passkey whose DID ends
  the same way is a large computation, but not out of reach for someone
  determined. The whole DID is one hover away; compare that when it matters.
  Colours are only a help: 360 hues collide.
- **Colours in the text that prove more than they do.** A character has the
  colour of the passkey whose entries wrote it, but the link between the two
  is a number Yjs picks at random for each browser and sheet (its client ID),
  and nothing signs that number. So pad colours a client ID's text only while
  every entry that wrote under it was signed by one passkey. Once a second
  author writes under the same number, its text has no colour, in every
  browser. A forger can take an author's colour away this way, but cannot give
  it to text of their own. The author's browser notices that its number is in
  use and writes on under a new one, so what the author types afterwards has
  their colour again; what they wrote before stays without.
- **A colour that says who typed, not who meant it.** Restored text has the
  colour of whoever restored it, and pasted text that of whoever pasted it.
  A deletion has no colour at all.
- **Being recognised across projects.** A passkey has one DID, on every
  project you write in on this address. Anyone who reads two of them, the
  relay among them, sees that the same passkey wrote in both. Write without a
  passkey where that matters.
- **Somebody with your unlocked device.** Whoever can unlock your passkey can
  write as you. And a lost passkey is a lost author: a new one is a new DID,
  and nothing links the two.
- **Writing stays open to all.** A passkey says who wrote; it stops nobody.
  Anyone with the link can still change or empty a sheet, with a passkey or
  without.
- **A wrong time on an entry.** The time shown with a version is its author's
  own clock, as the author states it. It is not proven, in any milestone. The
  order of the versions does not depend on it; the order of the sheets does,
  and an entry that states an early time puts its sheet first.
- **Flooding.** Any peer may append as much as it likes. An entry that is
  skipped is still stored and fetched, and a valid one may be large: one entry
  is bounded, a sheet and a project are not. A new device verifies every entry
  before it shows text. The relay limits connections and requests per IP.
- **Taking something back.** A sentence you deleted is gone from the sheet and
  still in its versions, where anyone with the link reads it, in every copy
  others hold. That stays true with encryption, for everyone who has the key.
- **A tampered build.** Nothing compares the build the domain serves with a
  published one. Your own Kubo node or IPFS Companion fetches by CID instead of
  trusting a gateway.
- **A copied browser profile, if you chose to keep things on the device.**
  Text and blocks are then stored unencrypted; so is the author key of a
  browser that writes without a passkey. Whoever copies the profile has the
  project and can write as that browser. A passkey's signing key is not kept,
  so nobody writes as the passkey without it.
- **Losing the project.** In memory mode nothing survives a reload on your
  side; the project exists only as long as a relay or another peer holds it.
  "Saved" means written to this browser's log, and "Relay connected" that a
  connection exists. Neither says that the relay holds the project, and a
  relay that failed to open it does not try again
  ([#9](https://github.com/Le-Space/pad/issues/9)). Keep anything you would
  be sorry to lose somewhere else as well.

## What the milestones change

Milestones 4 and 5 are planned, not built. The right-hand column is what each one will still leave open as designed; it is
filled in exactly when the milestone is built.

| Milestone            | Adds                                                                               | Still open                                                                                                                                                                                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Project and sheets | Projects named by three words, several sheets, two people writing at once.         | Everything above.                                                                                                                                                                                                                                                                  |
| 2 Versions           | Every save is a version; any of them can be restored.                              | A restore is one more entry. It undoes vandalism and does not prevent the next.                                                                                                                                                                                                    |
| 3 Passkey            | A passkey-backed DID as author: entries belong to someone, shown in colour.        | Reading and writing are as open as before. The name is a claim; the DID is checked, and links your writing across projects. The signing key is held in memory, so every session asks the passkey again. A colour in the text rests on an unsigned client ID: contested means none. |
| 4 Encryption         | Sealed entries; the project key reaches a member wrapped to that member's own key. | A member who was removed keeps the keys they were given and what was written under them. Who wrote, how often, how much and when stays visible, to a relay too. The key handover uses X25519, which is not post-quantum; its envelope carries a version so it can change.          |
| 5 Archive            | The log archived outside the browser as sealed increments.                         | The store sees ciphertext, sizes and times.                                                                                                                                                                                                                                        |

## What you can do

- **Write nothing personal into a project before milestone 4.** It is a shared
  notice board.
- **Stay in memory** on a device that is not yours.
- **Turn a VPN on** if the peer you connect to should not learn your IP
  address.
- **Fetch the app by CID** from your own IPFS node if you do not want to trust
  a gateway.
