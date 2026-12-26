# cablesalad

A network lab in a browser tab. Drag cables, type real commands, watch every packet travel, and see why it died.

**[cablesalad.vercel.app](https://cablesalad.vercel.app)**

![Somebody plugs a cash register into a switch. Envelopes start moving through the cables and the ticket gets a red FIXED stamp](docs/cablesalad.gif)

No install, no login, nothing gets sent to a server. The whole network runs in your tab.

- switches, routers, hubs, computers and servers. VLANs, trunks, spanning tree, RIP, DHCP, DNS, NAT, access lists, and a small honest TCP
- the terminals speak the Cisco dialect, short forms and `?` and Tab included. `conf t`, `int g0/1`, `no shut`, you know the drill
- don't like terminals? The forms type the commands for you, and you can see what they typed
- every packet that dies leaves a sticky note that says why
- [11 tickets](https://cablesalad.vercel.app/#ticket=till) from a family bakery with more cables than customers. The first one is an unplugged cash register, the last one is a whole new shop
- **Toss it** breaks one random thing in your lab. Find it, then dare a friend to fix the same one
- save what you captured and open it in Wireshark

![Every byte of a packet, with the fields next to it](docs/packet.jpg)

## How it works

It's plain TypeScript. React draws the cards and the paper, the envelopes are on a canvas, and the network itself doesn't know that a browser exists.

**The simulator** ([src/engine](src/engine)) is a clock and a list of things that happen next. One cable costs one millisecond. Every device only knows what a real one would know: a switch learns who is where by reading the senders, a computer has to ask who has 10.0.1.1 before it can say anything to it. Nothing looks up the answer from the outside, so when a ping works it's because every step on the way worked.

**The bytes are real.** Each frame gets encoded with lengths, checksums and all ([wire.ts](src/engine/wire.ts)), which is why the hex view and the `.pcapng` file aren't fake. I ran the captures through Wireshark's own dissectors: no malformed packets, no bad checksums. The reason a packet died is saved as a packet comment, so you can read it in Wireshark too.

**The command line** ([src/cli](src/cli)) is one list of patterns like `ip address <ip:ip> <mask:mask>`. Short forms, Tab, the `?` help, typo hints and the error that points at the wrong word all come out of that list.

**A lab file is just commands.** There's no secret format for settings, a saved lab holds the same lines you would type. Undo, share links and tickets all go through that one path.

**Tickets get checked by trying.** When you change something, a second copy of your lab runs a few seconds in fast forward, and every goal is a real ping or a real page load in there. The tests do the same with every ticket: it has to be broken at the start, and the official solution has to fix it. Toss it also checks its own work, it only keeps faults that somebody would notice.

**Links.** A lab squeezed with deflate fits into the link itself. For a shorter one it goes to Postgres, where the public key can do exactly two things: put a lab in, get a lab out ([schema.sql](supabase/schema.sql)). If the database naps you just get the long one.

## Where I cheated

- spanning tree needs 4 seconds here and not 50, and RIP talks every 10 seconds and not 30. Nobody has time for that
- no IPv6, no OSPF, no wifi (yet)
- TCP resends what got lost, but there's no congestion control. The pages are like 300 bytes
- a switch has 8 ports and a router has 4, buying a bigger one is not possible

## Bugs I liked

- half a command inside an interface could run a different command from global mode. `sh` is a very dangerous word
- dragging a computer out of the tray gave you two computers, because browsers send a click after you let go
- the linter kept telling me I left focused tests in the code. It was a function called `fit`

## Run it

```bash
npm install
npm run dev      # localhost:3102
npm test         # 117 tests, takes about a second
npm run e2e      # a real browser drags real cables
```

The pictures in here come out of the app too: `scripts/pictures.ts`.

## Credits

[Archivo](https://fonts.google.com/specimen/Archivo), [Martian Mono](https://github.com/evilmartians/mono) and [Shantell Sans](https://shantellsans.com) are under the Open Font License. Everything else on the mat is drawn in SVG, and the sounds are generated.

Not made or endorsed by Cisco, and not by the Wireshark Foundation either. Baklava & Sons doesn't exist, sadly.

MIT, see [LICENSE](LICENSE). By [Hicret Sefa](https://github.com/hicretsefa).
