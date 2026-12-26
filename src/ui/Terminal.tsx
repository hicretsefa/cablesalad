import { type KeyboardEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Device, Kind } from "../engine/world.ts";
import type { Console } from "./console.ts";
import { sim, useLab } from "./lab.ts";

type Cheat = [title: string, lines: string[]];

const IOS: Cheat = ["Get in", ["enable", "configure terminal"]];

const CHEATS: Record<Kind, Cheat[]> = {
  hub: [],
  pc: [
    ["Who am I", ["ipconfig", "arp -a"]],
    ["Is it there", ["ping 10.0.1.1", "tracert 10.0.2.5"]],
    ["Web and names", ["curl intranet.local", "nslookup intranet.local"]],
    ["Set it up", ["ip 10.0.1.10/24 10.0.1.1", "dns 10.0.2.5", "ip dhcp"]],
  ],
  server: [
    ["Set it up", ["ip 10.0.2.5/24 10.0.2.1"]],
    ["Website", ["service http Hello there"]],
    ["DNS", ["service dns", "record intranet.local 10.0.2.5"]],
    ["DHCP", ["service dhcp 10.0.2.100 10.0.2.150 255.255.255.0 10.0.2.1 10.0.2.5"]],
  ],
  switch: [
    IOS,
    ["VLAN", ["vlan 10", "interface f0/1", "switchport access vlan 10"]],
    ["Trunk", ["interface f0/8", "switchport mode trunk"]],
    ["Look", ["do show vlan", "do show mac address-table", "do show spanning-tree"]],
  ],
  router: [
    IOS,
    ["Address", ["interface g0/0", "ip address 10.0.1.1 255.255.255.0", "no shutdown"]],
    ["Way out", ["ip route 0.0.0.0 0.0.0.0 10.0.12.1"]],
    ["RIP", ["router rip", "network 10.0.0.0"]],
    ["VLAN on a stick", ["interface g0/0.10", "encapsulation dot1q 10", "ip address 10.0.10.1 255.255.255.0"]],
    ["DHCP", ["ip dhcp pool LAN", "network 10.0.1.0 255.255.255.0", "default-router 10.0.1.1"]],
    [
      "NAT",
      [
        "access-list 1 permit 10.0.1.0 0.0.0.255",
        "ip nat inside source list 1 interface g0/1 overload",
        "interface g0/0",
        "ip nat inside",
        "interface g0/1",
        "ip nat outside",
      ],
    ],
    [
      "Block things",
      [
        "access-list 100 deny icmp any any",
        "access-list 100 permit ip any any",
        "interface g0/0",
        "ip access-group 100 in",
      ],
    ],
    ["Look", ["do show ip route", "do show ip interface brief", "do show running-config"]],
  ],
};

export function Terminal({ dev }: { dev: Device }) {
  const gen = useLab(() => sim.gen);
  const c = sim.consoles.get(dev.id);
  if (!c?.shell) return null;
  return <Screen key={`${gen}/${dev.id}`} c={c} kind={dev.kind} />;
}

function Screen({ c, kind }: { c: Console; kind: Kind }) {
  useSyncExternalStore(c.subscribe, () => c.version);
  const [text, setText] = useState(c.draft);
  const [cheats, setCheats] = useState(false);
  const back = useRef(-1);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const count = c.lines.at(-1)?.id ?? 0;
  const { shell } = c;

  useEffect(() => {
    void count;
    void cheats;
    box.current?.scrollTo({ top: 1e9 });
  }, [count, cheats]);

  useEffect(() => {
    // on a phone this would throw the keyboard in your face
    if (matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
  }, []);

  if (!shell) return null;
  const put = (t: string) => {
    c.draft = t;
    setText(t);
  };
  const recall = (d: 1 | -1) => {
    const { history } = c;
    const from = back.current < 0 ? history.length : back.current;
    const i = Math.min(history.length, Math.max(0, from - d));
    back.current = i;
    put(history[i] ?? "");
  };
  const tab = () => {
    const done = shell.complete(text);
    if (done) put(done);
    else if (text.trim()) c.help(text);
  };
  const stop = () => {
    if (shell.running) shell.interrupt();
    else {
      c.add(`${shell.prompt} ${text}^C`, "in");
      put("");
    }
  };
  const enter = () => {
    if (shell.running) return;
    c.type(text);
    back.current = -1;
    put("");
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    e.stopPropagation();
    if (e.key === "Enter") enter();
    else if (e.key === "Tab" && !e.shiftKey && text.trim()) {
      e.preventDefault();
      tab();
    } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      recall(e.key === "ArrowUp" ? 1 : -1);
    } else if (e.key === "?" && !/^(curl|wget|service http)/.test(text)) {
      // like on the real ones, you dont even have to press enter
      e.preventDefault();
      c.help(text);
    } else if (e.ctrlKey && e.key === "c" && !getSelection()?.toString()) {
      e.preventDefault();
      stop();
    } else if (e.ctrlKey && e.key === "l") {
      e.preventDefault();
      c.clear();
    }
  };

  return (
    <div className="term">
      <div
        className="termtext"
        ref={box}
        role="log"
        aria-label="Terminal output"
        onPointerUp={() => {
          if (!getSelection()?.toString()) input.current?.focus({ preventScroll: true });
        }}
      >
        {c.lines.length === 0 && (
          <pre className="dim">
            {kind === "pc" || kind === "server"
              ? "Type help for a list, or just try ping."
              : "Type enable, then configure terminal. A ? shows what works, Tab finishes words."}
          </pre>
        )}
        {c.lines.map((l) => (
          <pre key={l.id} className={l.kind}>
            {l.text || " "}
          </pre>
        ))}
        {!shell.running && (
          <div className="termline">
            <label htmlFor={`t-${c.name}`}>{shell.prompt}</label>
            <input
              id={`t-${c.name}`}
              ref={input}
              value={text}
              onChange={(e) => put(e.target.value)}
              onKeyDown={key}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="go"
            />
          </div>
        )}
      </div>
      <div className="termkeys">
        <button type="button" onClick={tab}>
          Tab
        </button>
        <button type="button" onClick={() => c.help(text)}>
          ?
        </button>
        <button type="button" onClick={() => recall(1)} aria-label="Previous command">
          ↑
        </button>
        <button type="button" onClick={stop}>
          Ctrl C
        </button>
        <button type="button" className="cheatbutton" aria-expanded={cheats} onClick={() => setCheats(!cheats)}>
          Cheat sheet
        </button>
      </div>
      {cheats && (
        <div className="cheats">
          {CHEATS[kind].map(([title, lines]) => (
            <section key={title}>
              <h3>{title}</h3>
              {lines.map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => {
                    put(l);
                    input.current?.focus();
                  }}
                >
                  {l}
                </button>
              ))}
            </section>
          ))}
          <p>Click one to put it in the terminal, then change the numbers.</p>
        </div>
      )}
    </div>
  );
}
