# What pad protects against, and what not

pad is built in five milestones, and the protections arrive with them: who
wrote what with milestone 3, encryption with milestone 4. This page says plainly
what that means for anyone who types something into it: first what holds until
then, then what each milestone changes.

> **Where the code is:** milestone 3, and the first two steps of milestone 4:
> writing with a passkey, every version saying whose passkey signed it, each
> author's text in their colour, the identity documents travelling beside the
> entries, and private projects whose creator lets members in. This page describes
> that, and writing with a Nostr key in open projects. It changes in the same
> pull request as the code it describes. The
> table at the end says what the later steps are planned to change; none of
> that is built.

The short version: a new project is private, and a private project is sealed: its
creator and the members they let in read and write it. An open project has to be
chosen. **In an open project, treat everything you write as public, and editable
by anyone who has or guesses its three words.**

Weaknesses in the code itself are a separate matter; report them privately to
security@le-space.de.

## What is at stake

| Asset               | Until the milestone that changes it                                                                                                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The text of a sheet | Entries in one database per project. Unencrypted, writable by all (`IPFSAccessController({ write: ['*'] })`).                                                                                                  |
| Its history         | Every save stays in the log. The log is append-only and replicated; a restore adds an entry and removes none.                                                                                                  |
| The project's name  | Three words from a list of 64. That is 262,144 names, and a project's address follows from its name alone. **A name, not a secret.**                                                                           |
| The author key      | Without a passkey: a software key OrbitDB generates. In memory it is new after every reload; kept on the device it stays, and what it signed is recognisably by the same author. With a passkey: below.        |
| A passkey's DID     | The passkey's own public key, written as `did:key:…`. Public: it stands beside every entry its owner writes, in every project on this address.                                                                 |
| The signing key     | Derived from the passkey's PRF output, so one passkey gives one key on every device. Held in the page's memory only, in both storage choices, and asked from the passkey again every session.                  |
| A Nostr key         | Stays in the browser extension. pad gets its public key, shown as the `npub`, and one signed statement per session: that a key made in this tab writes as it in `pad.le-space.de`. Public, like a DID.         |
| The author's name   | What its author typed on the start card. It travels in every entry they write: in an open project readable by the relay and by anyone with the link, in a private one sealed. Nothing checks it.               |
| A private project   | Its entries sealed with AES-GCM under a project key. Its address is in the link and is no secret; it says where the ciphertext is.                                                                             |
| The project key     | 256 random bits, made in the creator's browser. Held in memory only. It reaches each member as a grant in the log: sealed to that member's agreement key with HPKE and X-Wing.                                 |
| The agreement key   | Derived from the passkey's PRF output, like the signing key, and held in memory only. Its public half goes into a request and the grants; its private half opens them.                                         |
| A request           | Name, DID and public agreement key of someone asking to be let in, signed. Sent live over gossipsub on the project's own topic, to whoever subscribes there; stored nowhere.                                   |
| Your own store      | What pad keeps for one passkey, in no project: a part for this device, and a part its devices share through the relay. For connections to other apps: the pairing with your address book. Sealed with AES-GCM. |
| Who talks to whom   | Peer IDs, IP addresses, the time you were online.                                                                                                                                                              |
| The app itself      | The JavaScript your browser runs, served from an IPFS gateway.                                                                                                                                                 |

## Who is involved, and what each one can do

- **Anyone who has the link, or guesses the words.** In an open project: reads
  every sheet and its whole history, writes, and can empty a sheet. The
  addresses of all 262,144 possible open projects can be computed without
  asking anyone, so "nobody knows our three words" protects nothing. In a
  private project: gets ciphertext, writes nothing, and can ask the creator to
  be let in, under any name.
- **A member of a private project.** Reads everything in it, older versions
  included, and writes. Cannot let anyone in: only the creator's grants count,
  and only the creator can change who may write.
- **The relay** ([orbitdb-relay](https://github.com/NiKrause/orbitdb-relay)).
  Introduces peers, carries traffic between browsers that cannot reach each
  other, and keeps a copy of the project so a device that comes later still
  finds it. It sees your IP address and peer ID, reads whatever is not sealed,
  and can stop serving. It cannot write under another peer's key. Which relay:
  the one pad was built with, and when that one is gone, one of Le Space's
  relays found on Aleph. Anyone can announce a relay there; pad dials only one
  whose announcement is signed by one of Le Space's two Aleph accounts and by
  the relay's own key, and remembers the ones that answered, in this browser
  or, with "keep nothing", until the tab closes.
- **Aleph's API** (`api.aleph.im`), where the relays announce themselves. pad
  asks it on the first start, when what it remembers is six hours old, and when
  no remembered relay answers within ten seconds. Aleph sees your IP address
  then, and that you use pad; nothing of a project.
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
- **Text that tries to become code.** A sheet and its title are shown as text.
  The live preview of a sheet's Markdown puts styles on that text and adds
  three things of its own: a bullet, a box to tick, and an arrow behind a link.
  HTML in a sheet stays the characters it is, and a picture's address loads
  nothing.
- **A link that runs something.** Only `https:`, `http:` and `mailto:`
  addresses get an arrow to open them. Any other address, `javascript:` among
  them, stays text. The page that opens learns neither who opened it nor from
  which project.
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
  and starts only from your click. A Nostr extension, too, is asked nothing
  before the click that starts: pad finds it by reading `window.nostr`.
- **Writing under somebody else's Nostr key.** A Nostr identity names a key
  made in the tab, and a statement signed by the Nostr key says that this key
  writes as it, in `pad.le-space.de` and nowhere else: every pad browser and
  the relay check both signatures, and pad refuses a statement made for
  another app. The tab's key is held in memory only, so a copied browser
  profile writes as nobody. The statement does not expire; it is worth
  something only together with that key. Not covered: an extension that
  signs without asking (one told to allow pad always does), or one that is
  itself compromised. A Nostr key opens no private project.
- **Another site getting a statement that names pad.** The page that asks
  writes the statement, not the extension, so any site can ask for one that
  lets its own key write as you in `pad.le-space.de`. With the usual prompt
  the extension shows the sentence, naming pad: approve it on pad only. A
  site you told the extension to allow always gets one without a prompt.
  And Alby signs a bare 32-byte value when a site asks (`signSchnorr`),
  showing only that site and a hex number: a site you enabled in Alby can
  have pad's statement signed this way, and nothing on the prompt says so.
  No checker can tell such a statement from yours. It does not expire and
  cannot be withdrawn: that site writes as you in open projects for good,
  though in no private one. So never approve a "sign schnorr" request, and
  let the extension always allow no site but pad.
- **A Nostr key on another host.** A statement names the host it was signed
  on, and pad accepts only `pad.le-space.de`. On any other copy of pad, an
  IPFS gateway's for one, the start card does not offer a Nostr key: every
  pad browser would refuse what it writes.
- **Being announced by reading.** A browser sends the identity document it
  signs with, on the project's topic, only once it has written an entry there:
  from then on its entries name that document anyway. A browser that only
  reads announces nothing; others in the project see a peer, not a passkey.
  The documents are public and ask nothing of who receives them: one is filed
  under the hash of its bytes, and OrbitDB checks it as it checks one fetched
  from the network.

## What a private project protects against

Milestone 4: a private project, members its creator lets in, and removing
one.

- **The relay, and anyone with the link, reading it.** Every entry, the sheet
  titles and author names in it, is sealed in the browser before it is
  written: AES-GCM with a 256-bit project key and a fresh 96-bit nonce. The
  seal names the project and the key's epoch, so a sealed entry copied into
  another project, or under another epoch, does not open. A browser without
  the key holds the entries, shows none of them, and says why.
- **Anyone else writing in it.** Its database is opened with OrbitDB's own
  access controller. Its creator is its only admin, fixed when the project is
  made; members are added to its write set by the creator, and nobody else can
  change it. A browser refuses an entry by any other key, and so does the
  relay.
- **Someone getting in without the creator.** Whoever has the link asks, and
  only the creator's browser listens for requests and can answer one. A
  request is signed with the asking passkey's identity, and its document
  travels with it; the creator's browser checks both before showing it, so the
  key in a request is the one that passkey asked with, and the grant the
  creator writes opens for that passkey alone. Letting in writes two things:
  the DID into the write set, then the project key, sealed to that passkey, as
  a grant in the log. A grant is taken only if the creator signed it: a member
  writing a grant of their own, with a key of their choosing, is read past.
- **Mistaking one asker for another.** Anyone with the link can ask, under any
  name. The creator's screen and the asking screen show the same code, the
  last 16 characters of the asking DID (about 94 bits), to compare over
  another channel before letting anyone in.
- **The project key on the disk.** It is in memory only, in both storage
  choices. It reaches its member as a grant in the project's own log: sealed
  with HPKE to the member's agreement key, using X-Wing (ML-KEM-768 together
  with X25519, so it holds if either one does). The agreement key comes from
  the passkey's PRF output, as the signing key does. So the passkey opens the
  project again in every session and on every device that gives the same PRF
  output, and a copied browser profile holds ciphertext and a sealed grant.
- **A removed member reading on.** Removing a member moves the project: the
  creator's browser makes a new private project with a new key, lets the
  remaining members in with the agreement keys their grants kept, and carries
  every sheet over as it stands. The removed member gets no grant there and no
  write permission. The old project gets a hint of where it went, signed by
  the creator and sealed for each remaining member with the same hand-over as
  a grant; the removed member finds no envelope of their own, and learns only
  that the project was closed. A hint signed by anyone else is read past.
- **A passkey that cannot do this.** A private project needs a passkey that
  gives a PRF output. One that does not cannot start one; the start card says
  so beforehand, and open projects still work with it. Nothing is stored in
  the browser in its place.
- **Writing in public by accident.** With a passkey, private is what the start
  card has chosen. Where a private project is not possible (no passkey, a Nostr
  key, a passkey without PRF) pad does not fall back to an open one: nothing
  starts until somebody has chosen "Open" there, beside the words that it is
  public and not encrypted.

## What your own store protects, and what it shows

A place for what belongs to a passkey and to no project, made for connections
to other apps. So far that is the pairing with your address book (below). It has
two parts: one for this device, and one that every device with the same passkey
shares, so that a connection made on one holds on all of them. Both need a
passkey that gives a PRF output.

- **What it says, and what it is called.** Values are sealed with AES-GCM under
  keys derived from the passkey's PRF output, and the names of shelves and
  records are HMACs. A reader sees how many records there are, how large each
  one is and which belong together; at the relay also when each was written. A
  deletion looks like any other record. Opening the store costs no prompt beyond
  those of the start.
- **Whose it is.** The shared part is a database that the relay holds. The key
  that signs in it is derived from the passkey as well and is not its DID, and
  its name cannot be guessed. So neither its address nor its entries name you.
- **Being recognised by it: only in part.** The address is the same in every
  session, and a browser that opens the shared part subscribes to it. The relay
  and every browser yours is connected to can see that, and so can tell that it
  is the same person as last time, although the peer ID is new. Who also sees
  you write in a project in that session can connect the two. pad therefore
  opens the shared part only when it is used, never at the start.
- **Taking something back: not possible.** The shared part only grows. What was
  replaced or deleted stays in it, sealed, wherever a copy is held.
- **"Keep nothing" covers this device.** It deletes the device's part and this
  browser's copy of the shared one. The relay keeps its copy, and your passkey
  finds it again there.
- **Missing or old records: not noticed.** Somebody who can write to the browser
  profile can take away or put back records of the device's part. A relay can
  hold back what was written last. Neither can make up a record.

## What a connection to your address book shows

pad can ask your address book, another app of yours that speaks
[UCEP](https://github.com/Le-Space/ucep-spec), which apps your contacts show
you. So far pad only connects, from the app switch in its header, and shows none
of those apps. It needs a passkey that gives a PRF output, and it works only
while the address book is open somewhere.

- **Nothing before you open the switch.** Opening it looks up whether your
  passkey is connected already. That opens the shared part of your own store,
  with what others see of it (above), and if there is a connection, pad calls
  your address book. After a reload the switch knows nothing until you open it
  again.

- **What pad may ask: which apps, and nothing of the cards.** That is the one
  permission pad requests. The address book shows it to you before you agree,
  and refuses everything else.
- **Pairing needs you on both sides.** You bring an invitation from the address
  book to pad, your passkey signs, and you type the six digits pad shows into the
  address book. Until it is used or has expired, an invitation is a secret like a
  password: send it to nobody.
- **What opens it afterwards.** A secret the two apps share, together with your
  passkey, not pad's peer ID, which is new on every load. The secret lies
  sealed in the shared part of your own store. Whoever had the secret without
  your passkey could neither read through the pairing nor end it.
- **What the address book learns.** Your passkey's DID, and with each sign-in the
  peer ID pad has in that session.
- **What others see.** The relay, and whoever is connected to one of the two, can
  see that two peers talk to each other. What they say is encrypted between
  them. pad asks no other peer whether it is an address book.
- **An answer is somebody else's text.** Names and labels come from the cards of
  other people. pad shows them as text, takes only links that name a peer and
  an app, and connects to nobody because of an answer.
- **Ending it.** pad drops the pairing on all your devices and tells the address
  book. If that is closed, it keeps pad in its list until you remove it there;
  nobody has the secret any more, except in old copies of the shared part,
  sealed.

## What it cannot protect against

- **Anyone reading an open project.** An open project is not encrypted. Do not
  type anything into one that you would not put on a public notice board.
- **Anyone changing or emptying an open project.** No access control. Anyone
  can add sheets, rename them, empty them, and restore any version of them.
  Nothing is lost by any of this, since every earlier state stays a version;
  but nothing stops it from happening again either.
- **What a private project shows on the outside.** That it exists, its
  address, which DID writes in it (beside every entry, and in every grant),
  when, how often, and roughly how much. The relay sees all of that, and so
  does anyone with the link.
- **Who asks to be let in.** A request carries a name, a DID and a public key
  in the clear. It goes to whoever subscribes to the project's request topic,
  which in pad is the creator's session, but anyone who knows the address
  could subscribe and read requests while they are sent. And a request reaches
  the creator only while both have the project open: it is stored nowhere, so
  the asking page has to stay open until it is answered. The title of the
  creator's tab says how many ask, and no name; whoever sees the tab or the
  window list reads that.
- **What a member already has.** Letting someone in hands them the key to the
  whole project, older versions included. Removing them takes nothing back:
  they keep the old project and its key, and what was written in it until the
  move. Only what is written after it, in the new project, is out of reach.
- **What a move shows.** The hint in the old project says, in the clear, that
  the project moved, when by the creator's clock, and which DIDs it was sealed
  for: who stayed. The removed member, the relay and anyone with the old link
  see that. The new project's address stands only in the sealed envelopes.
- **What was typed during a move.** The creator's browser carries the sheets as
  they stand when the move starts. What a member types in the old project
  after that stays there, until they carry it over by hand.- **Losing the passkey of a private project.** Its key is sealed to that
  passkey and to nothing else. Lose the passkey, or move to one that gives
  another PRF output, and nobody reads the project again: there is no
  recovery. Keep anything you cannot lose somewhere else as well.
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
- **Writing stays open to all, in an open project.** A passkey says who
  wrote; it stops nobody. Anyone with the link can still change or empty a
  sheet there, with a passkey or without.
- **A wrong time on an entry.** The time shown with a version is its author's
  own clock, as the author states it. It is not proven, in any milestone. The
  order of the versions does not depend on it; the order of the sheets does,
  and an entry that states an early time puts its sheet first.
- **Flooding.** Any peer may append as much as it likes. An entry that is
  skipped is still stored and fetched, and a valid one may be large: one entry
  is bounded, a sheet and a project are not. A new device verifies every entry
  before it shows text. The relay limits connections and requests per IP.
- **A link that says one thing and leads to another.** Whoever can write can
  write `[your bank](https://somewhere.else)`, and the live preview shows the
  words. The arrow behind them names the real address when you point at it, and
  so does the Markdown view. Look before you open one in a project strangers
  can write in.
- **Taking something back.** A sentence you deleted is gone from the sheet and
  still in its versions, where anyone with the link reads it, in every copy
  others hold. That stays true with encryption, for everyone who has the key.
- **A tampered build.** Nothing compares the build the domain serves with a
  published one. Your own Kubo node or IPFS Companion fetches by CID instead of
  trusting a gateway.
- **A copied browser profile, if you chose to keep things on the device.**
  An open project's text and blocks are then stored unencrypted; so is the
  author key of a browser that writes without a passkey. Whoever copies the profile has the
  project and can write as that browser. A passkey's signing key is not kept,
  so nobody writes as the passkey without it.
  Your own store is on the device too, sealed: the copy shows how many
  records there are, how large each one is and which belong together.
- **Losing the project.** In memory mode nothing survives a reload on your
  side; the project exists only as long as a relay or another peer holds it.
  "Saved" means written to this browser's log, and "Relay connected" that a
  connection exists. Neither says that the relay holds the project, and a
  relay that failed to open it does not try again
  ([#9](https://github.com/Le-Space/pad/issues/9)). Keep anything you would
  be sorry to lose somewhere else as well.

## What the milestones change

All four milestones are built. The right-hand column is what each one still leaves
open. An archive outside the browser
([#5](https://github.com/Le-Space/pad/issues/5)) is not planned for now: a project
lives as long as a relay or a browser holds it.

| Milestone            | Adds                                                                                                                                                                                                                                                                             | Still open                                                                                                                                                                                                                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 Project and sheets | Projects named by three words, several sheets, two people writing at once.                                                                                                                                                                                                       | Everything above.                                                                                                                                                                                                                                                                                            |
| 2 Versions           | Every save is a version; any of them can be restored.                                                                                                                                                                                                                            | A restore is one more entry. It undoes vandalism and does not prevent the next.                                                                                                                                                                                                                              |
| 3 Passkey            | A passkey-backed DID as author: entries belong to someone, shown in colour.                                                                                                                                                                                                      | Reading and writing are as open as before. The name is a claim; the DID is checked, and links your writing across projects. The signing key is held in memory, so every session asks the passkey again. A colour in the text rests on an unsigned client ID: contested means none.                           |
| 4 Encryption         | Private projects, sealed; the project key reaches a member sealed to that member's own key (HPKE, X-Wing). Step 1, built: for the creator alone. Step 2, built: members, who ask live and are let in by the creator. Step 3, built: removing one moves the project to a new key. | Who wrote, how often, how much and when stays visible, to a relay too. A lost passkey is a lost project. A member who was removed keeps the keys they were given and what was written under them; who stayed is visible in the move's hint. The grant's envelope carries a version so its scheme can change. |

## What you can do

- **Write nothing personal into an open project.** It is a shared notice
  board. Start a private one for that, with a passkey that gives a PRF output.
- **Stay in memory** on a device that is not yours.
- **Turn a VPN on** if the peer you connect to should not learn your IP
  address.
- **Fetch the app by CID** from your own IPFS node if you do not want to trust
  a gateway.
