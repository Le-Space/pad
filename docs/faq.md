# Questions and answers

Short answers to what people ask about pad. The precise version, with what
each protection does and does not cover, is
[the threat model](threat-model.md). Where the two disagree, the threat model
is right and this page has a bug.

## Projects

### Where is my text stored?

In the project's log: in the browsers that have the project open, in the
browsers that chose to keep it, and on the relay, which keeps a copy so that a
device that comes later still finds it. There is no other server.

### What if the relay is gone?

pad is built with one relay's address. When that relay is deployed again, it
comes back under a new address, and pad looks for it where Le Space's relays
announce themselves: on Aleph. It takes only a relay whose announcement Le
Space's own accounts signed, dials it, and remembers it for the next start.
Your text does not depend on any one relay: every browser that has the project
keeps it too.

### What is the difference between an open and a private project?

An **open project** is named by three words, like `coral-valle-mar`. Anyone
who has the words, or guesses them, reads every sheet with its whole history
and can write. Nothing in it is encrypted. Treat it like a public notice board.

A **private project** is named by its address (`#db=zdpu…`). Everything in it
is encrypted in your browser before it leaves. Its members read and write; the
relay, and anyone else who has the link, get ciphertext.

A new project is private. It takes a passkey that has PRF. An open one comes
about only when you choose it on the start card, also where a private one is
not possible: without a passkey, with a Nostr key, or with a passkey without
PRF.

### Can I make an open project private, or a private one open?

No. What a project is, is fixed when it starts, and its versions stay what they
were. Start a new project and copy the sheets over by hand. What stood in an
open project was public and stays in its log.

### What can the relay, or someone with the link, see of a private project?

That it exists, which passkeys write in it, when, how often and roughly how
much. Not the text, not the sheet titles, not the names people write under.

### Can I format text?

Yes. A sheet is Markdown, and pad shows it formatted while you write: headings,
bold, italic, lists, tasks to tick, quotes, links and code. The buttons above
the sheet write the signs for you, and so do ⌘B, ⌘I, ⌘E and ⌘K (Ctrl on
Windows and Linux). The line you are on shows its signs; **Markdown** at the
top right shows all of them. That switch is yours alone: others keep the view
they chose, and the text is the same.

### Can I take something back once it is written?

No. Every save stays in the log as a version. You can restore an older
version, which adds a new entry; the one you restored away from stays.

## Passkeys

### Why do I need a passkey?

Without one you write as "anonymous", with a key your browser made up. With a
passkey every version says whose passkey signed it, and each author's text has
their colour. A private project needs one, because its key is handed to a
passkey.

### What is PRF, and why does a private project need it?

PRF lets a passkey give the page a secret that is the same every time, without
storing it anywhere. pad derives two keys from it: the one you sign with, and
the one that opens your copy of a private project's key. Because nothing is
stored, a copy of your browser profile holds no key.

Not every passkey manager can do PRF. pad tells you on the start card, before
anything is signed, and starts nothing then. Open projects still work with such
a passkey, if you choose one.

### How often does my device ask?

| What                                  | Times |
| ------------------------------------- | ----- |
| Creating a passkey                    | 3     |
| Coming back, the browser kept it      | 1     |
| Coming back, the browser kept nothing | 3     |
| Asking to join, letting someone in    | 0     |
| Connecting your address book          | 2     |
| Disconnecting it, after a reload      | 1     |

The key a passkey gives is never stored, so it asks again after every reload.

### What happens if I lose my passkey?

You lose the private projects you started with it. Their key is sealed to
that passkey and nothing else, and there is no recovery; since a new project is
private, that is the normal case. Members you let in still read and write, but
nobody new can be let in. In somebody else's private project its creator can let
you in again, with a new passkey. Keep anything you cannot lose somewhere else
as well. Open projects you can still read, as
anyone can.

### Does a passkey made on pad.le-space.de work elsewhere?

No. A passkey belongs to the address it was made on.

## Members

### How do I invite somebody?

Click "Copy link" and send it. The link alone opens nothing: whoever gets it
asks, and you let them in, while you both have the project open. So tell them
when you are there. The title of pad's tab says when somebody asks, so you can
work in another one meanwhile. Only who started the project can let people in.

### How do I join a private project?

Open its link, start with a passkey that has PRF, and choose "Ask to be let
in". The creator sees your request, with your name and a code, and lets you in
with one click. From then on your passkey opens the project, on any device,
whether the creator is online or not.

### Why do I have to keep the page open after asking?

A request is not stored anywhere, not even on the relay. It goes straight from
your browser to the creator's, and only while both of you have the project
open. Your page repeats it every few seconds until you are let in.

### What is the code for?

Anyone with the link can ask, under any name. Your code is the end of your
passkey's identifier, and the creator sees the same code beside your request.
Tell it to them over another channel (a call, a chat) so that they know the
request is really yours.

### Can a member let others in?

No. Only the creator can. A member who tries to hand out a key of their own is
ignored by everyone else's browser.

### Can I remove a member?

Yes, if you created the project: open "Members" and remove them. The project
then moves. Your browser makes a new private project with a new key, takes
every sheet along as it stands, and lets the other members in without asking
them again. You land in the new project at once, without a passkey prompt.

The person you removed keeps what they could read until then, in the old
project; nothing can take that back. They get no key to the new one, and they
do not learn where it is: the old project tells only the remaining members
where it went. They see that you closed it.

### What happens to the old link after a removal?

A remaining member who opens it sees that the project moved, and a button to
the new one; the passkey opens it there without a prompt. The old project
stays readable, older versions included, and nothing more is written in it.
The new project starts its own list of versions: each sheet's history before
the move stays in the old one, and the new list links to it.

Text taken along has no author colour in the new project. Who wrote what is
still shown in the old project's versions.

### What if someone was typing while I removed a member?

What they typed before the move came along. What they typed in the old
project after it stays there; the old page shows that the project moved, and
they can carry it over by hand.

## Your other apps

### What is the switch beside my name?

It shows which other apps of yours pad is connected to. For now that is one:
your address book, Le Space's Contacts for example. A dotted line is possible,
a drawn one is connected. pad appears there only with a passkey that has PRF,
because the connection is kept sealed under it.

### How do I connect my address book?

Open the switch, choose "Contacts" and then "Connect". pad says where the
address book shows its link; paste it, and type the six digits pad shows into
the address book. From then on every device with your passkey is connected. The
address book has to be open while you do this, and whenever pad asks it
something.

### What can pad do with my address book?

Ask which apps your contacts show you, and nothing else: it cannot read their
cards. So far it shows none of those apps.

### How do I disconnect it?

In the same place, "Disconnect". That ends it on all your devices. If the
address book is closed at that moment, or the connection has expired, it may
still list pad until you remove it there. pad can do nothing with it any more.

## Safety

### Is pad end-to-end encrypted?

A private project is: entries are sealed with AES-256-GCM in the browser, and
the project key reaches each member sealed to that member's passkey. An open
project is not encrypted at all. In both, who writes and when stays visible.

### Is it safe against quantum computers?

The key hand-over is: it uses X-Wing, which combines ML-KEM-768 with X25519
and holds if either one does. The entries themselves use AES-256. The
signatures that say who wrote what are made with your passkey's P-256 key,
which is not quantum-safe: a future attacker could forge who wrote something,
but not read a private project.

### Has pad been audited?

No. It is an experimental project with no formal audit. Report weaknesses
privately to security@le-space.de.

### Can I sign in with Nostr?

Yes, for open projects, on `pad.le-space.de`. With a Nostr extension in the
browser (Alby, nos2x and others that follow NIP-07), the start card shows "Use
my Nostr key". pad finds the extension by looking for `window.nostr`, which
asks it nothing. On another copy of pad, an IPFS gateway's for one, the card
does not offer it: the statement would name that host, and pad accepts only
its own. After the click on "Start" or "Open", the extension asks twice: for
your public key, and to sign one statement, that this browser writes as you in
`pad.le-space.de`. Your Nostr key stays in the extension. The key this browser
writes with is made for the session and held in memory only, so the statement
is asked for again after every reload, unless you tell the extension to allow
it for pad.

Approve that statement on `pad.le-space.de` only, and never a request to "sign
schnorr", which Alby shows as a hex number: another site can get a statement
for pad either way, and it lets that site write as you in open projects for
good. The [threat model](threat-model.md) says more.

Every pad browser and the relay check a Nostr author like a passkey: an entry
counts only with a valid signature by the browser key the statement vouches
for, and only in pad. Others see the end of your `npub`, a colour of your
own, and the name you typed on the start card, if any: like a passkey user's,
it travels with your entries and nothing checks it. The identity provider is
[`@le-space/orbitdb-identity-provider-nostr`](https://github.com/Le-Space/orbitdb-identity-provider-nostr).

Private projects need a passkey for now: their key is sealed to a key the
passkey gives (PRF), and a Nostr extension can give none.
