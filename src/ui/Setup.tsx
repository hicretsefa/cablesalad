import { type FormEvent, type ReactNode, useId, useState } from "react";
import { classBits, maskOf, netOf, parseIp, showIp, showNet } from "../engine/addr.ts";
import { Host } from "../engine/host.ts";
import { Router, type RouterIface } from "../engine/router.ts";
import { Switch } from "../engine/switch.ts";
import type { Device, Port } from "../engine/world.ts";
import { vlanColor } from "./colors.ts";
import { guess, guessLines } from "./guess.ts";
import { Bin } from "./icons.tsx";
import { light, plug, portId, portName, portOf, set, sim, typeFor, unplug, useLab } from "./lab.ts";

// forms for people who dont want to type commands. they type the commands for you

type Run = (lines: string[]) => boolean;

function useRun(dev: Device): [Run, ReactNode] {
  const [errors, setErrors] = useState<string[]>([]);
  const run: Run = (lines) => {
    const bad = typeFor(dev, lines);
    setErrors(bad);
    return !bad.length;
  };
  return [
    run,
    errors.length > 0 && (
      <p className="error" role="alert">
        {errors.join(" ")}
      </p>
    ),
  ];
}

function Field(p: { label: string; name: string; value?: string; hint?: string; wide?: boolean; mono?: boolean }) {
  const id = useId();
  return (
    <div className={p.wide ? "field wide" : "field"}>
      <label htmlFor={id}>{p.label}</label>
      <input
        id={id}
        name={p.name}
        defaultValue={p.value}
        placeholder={p.hint}
        className={p.mono === false ? "" : "mono"}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="off"
      />
    </div>
  );
}

function Toggle(p: { on: boolean; label: string; set: (on: boolean) => void; hidden?: boolean }) {
  return (
    <button
      type="button"
      className="toggle"
      role="switch"
      aria-checked={p.on}
      onClick={() => p.set(!p.on)}
      aria-label={p.hidden ? p.label : undefined}
    >
      <i />
      {!p.hidden && <span>{p.label}</span>}
    </button>
  );
}

const read = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const f = new FormData(e.currentTarget);
  return (k: string) => String(f.get(k) ?? "").trim();
};

/** plugging cables without a mouse */
export function PortPicker({ port }: { port: Port }) {
  useLab((s) => s.rev);
  const far = port.other;
  const free = [...sim.world.devices.values()]
    .filter((d) => d !== port.dev)
    .flatMap((d) => d.ports.filter((p) => !p.link));
  return (
    <select
      className={far ? "picker" : "picker empty"}
      aria-label={`${port.name} is plugged into`}
      value={far ? portId(far) : ""}
      onChange={(e) => {
        const { link } = port;
        const to = portOf(e.target.value);
        const color = link?.color;
        if (link) unplug(link);
        if (to) plug(port, to, color);
      }}
    >
      <option value="">nothing</option>
      {far && <option value={portId(far)}>{portName(far)}</option>}
      {free.map((p) => (
        <option key={portId(p)} value={portId(p)}>
          {portName(p)}
        </option>
      ))}
    </select>
  );
}

export function Setup({ dev }: { dev: Device }) {
  useLab((s) => s.rev);
  if (dev instanceof Host) return <HostSetup dev={dev} />;
  if (dev instanceof Switch) return <SwitchSetup dev={dev} />;
  if (dev instanceof Router) return <RouterSetup dev={dev} />;
  return <HubSetup dev={dev} />;
}

function HubSetup({ dev }: { dev: Device }) {
  return (
    <>
      <p className="lead">
        Nothing to set up. A hub repeats everything to everyone, which is why nobody buys them anymore. Good for seeing
        what a switch saves you from.
      </p>
      <table className="ports">
        <tbody>
          {dev.ports.map((p) => (
            <tr key={p.n}>
              <th scope="row">port {p.name}</th>
              <td>
                <PortPicker port={p} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function HostSetup({ dev }: { dev: Host }) {
  useLab((s) => s.beat);
  const [run, errors] = useRun(dev);
  const { eth, gateway, dns, dhcp } = dev;
  const now = `${eth.ip}/${eth.bits}/${gateway}/${dns}/${dhcp}`;
  const save = (e: FormEvent<HTMLFormElement>) => {
    const f = read(e);
    const a = f("ip");
    if (!a) {
      run(["no ip"]);
      return;
    }
    const lines = [`ip ${a.includes("/") ? a : `${a}/24`}${f("gw") ? ` ${f("gw")}` : ""}`];
    if (f("dns") !== (dns ? showIp(dns) : "")) lines.push(f("dns") ? `dns ${f("dns")}` : "no dns");
    run(lines);
  };
  return (
    <>
      <div className="line">
        <span>Cable goes to</span>
        <PortPicker port={dev.ports[0]} />
      </div>
      <fieldset className="either">
        <legend>Address</legend>
        <button
          type="button"
          aria-pressed={!dhcp}
          onClick={() =>
            dhcp &&
            run([
              dev.eth.ip && !dev.madeUp
                ? `ip ${showIp(eth.ip)}/${eth.bits} ${gateway ? showIp(gateway) : ""}`
                : "no ip",
            ])
          }
        >
          By hand
        </button>
        <button type="button" aria-pressed={dhcp} onClick={() => run(["ip dhcp"])}>
          Automatic (DHCP)
        </button>
      </fieldset>
      {dhcp ? (
        <p className="lead">
          {dev.madeUp
            ? `Nobody answered, so this one made up ${showIp(eth.ip)}. It needs a DHCP server in the same network, or a router that helps out.`
            : eth.ip
              ? `Got ${showIp(eth.ip)}/${eth.bits} from ${showIp(dev.leasedFrom)}. Gateway ${gateway ? showIp(gateway) : "none"}, DNS ${dns ? showIp(dns) : "none"}.`
              : dev.ports[0].live
                ? "Asking around for an address..."
                : "Plug it in first."}
        </p>
      ) : (
        <form key={now} onSubmit={save} className="fields">
          <Field
            label="IP address / mask"
            name="ip"
            value={eth.ip ? `${showIp(eth.ip)}/${eth.bits}` : ""}
            hint="10.0.1.10/24"
          />
          <Field label="Gateway" name="gw" value={gateway ? showIp(gateway) : ""} hint="the router" />
          <Field label="DNS server" name="dns" value={dns ? showIp(dns) : ""} hint="optional" />
          <div className="row">
            <button type="submit" className="main">
              Save
            </button>
            <button type="button" onClick={() => run(guessLines(guess(sim.world, dev)))}>
              Pick one for me
            </button>
          </div>
        </form>
      )}
      {errors}
      {eth.ip !== 0 && !dev.madeUp && (
        <p className="quiet">
          Neighbours are {showNet(eth.ip, eth.bits)}. Everything else goes{" "}
          {gateway ? `through ${showIp(gateway)}` : "nowhere, there's no gateway"}.
        </p>
      )}
      {dev.kind === "server" && <Services dev={dev} run={run} />}
    </>
  );
}

function Services({ dev, run }: { dev: Host; run: Run }) {
  const { eth, pool } = dev;
  const net = netOf(eth.ip, eth.bits);
  const guessPool = [net + 100, net + 150, maskOf(eth.bits), dev.gateway || eth.ip, eth.ip].map((x) => showIp(x >>> 0));
  const p = pool ? [pool.from ?? 0, pool.to ?? 0, maskOf(pool.bits), pool.router, pool.dns].map(showIp) : guessPool;
  return (
    <>
      <h2>Website</h2>
      <Toggle
        on={dev.page !== null}
        label={dev.page === null ? "Off" : `Running, opened ${dev.hits} time${dev.hits === 1 ? "" : "s"}`}
        set={(on) => run([on ? "service http Hello from the server room" : "no service http"])}
      />
      {dev.page !== null && (
        <form
          key={dev.page}
          className="inline"
          onSubmit={(e) => {
            const f = read(e);
            if (f("page")) run([`service http ${f("page")}`]);
          }}
        >
          <Field label="It says" name="page" value={dev.page} mono={false} wide />
          <button type="submit">Save</button>
        </form>
      )}
      <h2>Names (DNS)</h2>
      <Toggle
        on={dev.dnsOn}
        label={dev.dnsOn ? "Answering" : "Off"}
        set={(on) => run([on ? "service dns" : "no service dns"])}
      />
      {dev.dnsOn && (
        <>
          {dev.records.size > 0 && (
            <ul className="records">
              {[...dev.records].map(([name, a]) => (
                <li key={name}>
                  <span className="mono">
                    {name} is {showIp(a)}
                  </span>
                  <button
                    type="button"
                    className="icon"
                    aria-label={`Delete ${name}`}
                    onClick={() => run([`no record ${name}`])}
                  >
                    <Bin />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            key={dev.records.size}
            className="inline"
            onSubmit={(e) => {
              const f = read(e);
              run([`record ${f("name")} ${f("a")}`]);
            }}
          >
            <Field label="Name" name="name" hint="intranet.local" />
            <Field label="Address" name="a" hint={eth.ip ? showIp(eth.ip) : "10.0.1.5"} />
            <button type="submit">Add</button>
          </form>
        </>
      )}
      <h2>Handing out addresses (DHCP)</h2>
      <Toggle
        on={pool !== null}
        label={pool ? `On, ${dev.dhcpd.leases.size} given away` : "Off"}
        set={(on) => run([on ? `service dhcp ${guessPool.join(" ")}` : "no service dhcp"])}
      />
      {pool && (
        <form
          key={p.join()}
          className="fields"
          onSubmit={(e) => {
            const f = read(e);
            run([`service dhcp ${["from", "to", "mask", "gw", "dns"].map(f).join(" ")}`]);
          }}
        >
          <Field label="From" name="from" value={p[0]} />
          <Field label="To" name="to" value={p[1]} />
          <Field label="Mask" name="mask" value={p[2]} />
          <Field label="Gateway" name="gw" value={p[3]} />
          <Field label="DNS" name="dns" value={p[4]} />
          <div className="row">
            <button type="submit">Save</button>
          </div>
        </form>
      )}
    </>
  );
}

const STATE = { off: "nothing here", on: "", wait: "checking for loops", block: "asleep, stops a loop" };

function SwitchSetup({ dev }: { dev: Switch }) {
  useLab((s) => s.beat);
  const [run, errors] = useRun(dev);
  const vlans = [...dev.vlans].sort((a, b) => a[0] - b[0]);
  const root = [...sim.world.devices.values()].find((d) => d instanceof Switch && d.bridge.mac === dev.rootBridge.mac);
  const others = dev.ports.some((p) => p.live && p.other?.dev instanceof Switch);
  return (
    <>
      <table className="ports">
        <thead>
          <tr>
            <th scope="col">Port</th>
            <th scope="col">Goes to</th>
            <th scope="col" className="slim">
              VLAN
            </th>
            <th scope="col">On</th>
          </tr>
        </thead>
        <tbody>
          {dev.ports.map((p) => {
            const c = dev.cfg[p.n];
            const l = light(p);
            return (
              <tr key={p.n} className={l}>
                <th scope="row">
                  <i className={`dot ${l}`} />
                  {p.name}
                </th>
                <td>
                  <PortPicker port={p} />
                  {(l === "wait" || l === "block") && <small>{STATE[l]}</small>}
                </td>
                <td>
                  <select
                    aria-label={`VLAN of ${p.name}`}
                    value={c.mode === "trunk" ? "trunk" : c.vlan}
                    onChange={(e) =>
                      run([
                        `interface ${p.name}`,
                        ...(e.target.value === "trunk"
                          ? ["switchport mode trunk"]
                          : [
                              ...(c.mode === "trunk" ? ["switchport mode access"] : []),
                              `switchport access vlan ${e.target.value}`,
                            ]),
                      ])
                    }
                  >
                    {vlans.map(([id]) => (
                      <option key={id} value={id}>
                        {id}
                      </option>
                    ))}
                    {!dev.vlans.has(c.vlan) && <option value={c.vlan}>{c.vlan}?</option>}
                    <option value="trunk">trunk</option>
                  </select>
                </td>
                <td>
                  <Toggle
                    hidden
                    label={`${p.name} on`}
                    on={!p.shut}
                    set={(on) => run([`interface ${p.name}`, on ? "no shutdown" : "shutdown"])}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {errors}
      <h2>VLANs</h2>
      <ul className="vlans">
        {vlans.map(([id, name]) => (
          <li key={id}>
            <b style={{ background: vlanColor(id) }}>{id}</b>
            {name}
            {id !== 1 && (
              <button
                type="button"
                className="icon"
                aria-label={`Delete VLAN ${id}`}
                onClick={() => run([`no vlan ${id}`])}
              >
                <Bin />
              </button>
            )}
          </li>
        ))}
      </ul>
      <form
        key={vlans.length}
        className="inline"
        onSubmit={(e) => {
          const f = read(e);
          run([`vlan ${f("id")}`, ...(f("name") ? [`name ${f("name")}`] : [])]);
        }}
      >
        <Field label="New VLAN" name="id" hint="10" />
        <Field label="Name" name="name" hint="kitchen" mono={false} />
        <button type="submit">Add</button>
      </form>
      <h2>Spanning tree</h2>
      <Toggle
        on={dev.stpOn}
        label={dev.stpOn ? "On, loops are fine" : "Off, don't plug in a loop"}
        set={(on) => run([on ? "spanning-tree" : "no spanning-tree"])}
      />
      {dev.stpOn && others && (
        <p className="quiet">
          {dev.isRoot
            ? "This switch is the root, everyone else measures the way to it."
            : `The root is ${root?.name ?? "somewhere else"}.`}
        </p>
      )}
    </>
  );
}

function RouterSetup({ dev }: { dev: Router }) {
  useLab((s) => s.beat);
  const [run, errors] = useRun(dev);
  const saveIp = (i: RouterIface, text: string) => {
    const old = i.ip ? `${showIp(i.ip)}/${i.bits}` : "";
    const t = text.trim();
    if (t === old) return;
    const [a, b = "24"] = t.split("/");
    const bits = /^\d{1,2}$/.test(b) ? Number(b) : 24;
    run([`interface ${i.name}`, t ? `ip address ${a} ${showIp(maskOf(Math.min(32, bits)))}` : "no ip address"]);
  };
  const toggleRip = (on: boolean) => {
    if (!on) {
      run(["no router rip"]);
      return;
    }
    const nets = new Set(dev.ifaces.filter((i) => i.ip).map((i) => showIp(netOf(i.ip, classBits(i.ip)))));
    run(["router rip", ...[...nets].map((n) => `network ${n}`)]);
  };
  return (
    <>
      <table className="ports">
        <thead>
          <tr>
            <th scope="col">Port</th>
            <th scope="col">Goes to</th>
            <th scope="col" className="addr">
              Address
            </th>
            <th scope="col">On</th>
          </tr>
        </thead>
        <tbody>
          {dev.ifaces.map((i) => (
            <tr key={i.name}>
              <th scope="row">
                <i className={`dot ${dev.isUp(i) ? "on" : "off"}`} />
                {i.name}
              </th>
              <td>
                {i.sub ? (
                  <small>{(i.vlan ?? i.tag) ? `VLAN ${i.vlan ?? i.tag}` : "no VLAN yet"}</small>
                ) : (
                  <PortPicker port={i.port} />
                )}
              </td>
              <td>
                <input
                  key={`${i.ip}/${i.bits}`}
                  className="mono"
                  aria-label={`Address of ${i.name}`}
                  defaultValue={i.ip ? `${showIp(i.ip)}/${i.bits}` : ""}
                  placeholder="10.0.1.1/24"
                  spellCheck={false}
                  onBlur={(e) => saveIp(i, e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                />
              </td>
              <td>
                <Toggle
                  hidden
                  label={`${i.name} on`}
                  on={!i.shut}
                  set={(on) => run([`interface ${i.name}`, on ? "no shutdown" : "shutdown"])}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {errors}
      {dev.phys.some((i) => i.port.link && i.shut) && (
        <p className="quiet">Router ports are off until you turn them on. Everyone forgets this once.</p>
      )}
      <h2>Routes by hand</h2>
      {dev.statics.length > 0 && (
        <ul className="records">
          {dev.statics.map((r) => (
            <li key={`${r.net}/${r.bits}/${r.via}`}>
              <span className="mono">
                {r.bits ? showNet(r.net, r.bits) : "everything else"} via {showIp(r.via)}
              </span>
              <button
                type="button"
                className="icon"
                aria-label="Delete this route"
                onClick={() => run([`no ip route ${showIp(r.net)} ${showIp(maskOf(r.bits))} ${showIp(r.via)}`])}
              >
                <Bin />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        key={dev.statics.length}
        className="inline"
        onSubmit={(e) => {
          const f = read(e);
          const [a, b = "24"] = (f("to") || "0.0.0.0/0").split("/");
          const bits = Math.min(32, Number(b) || 0);
          const net = parseIp(a);
          run([`ip route ${net === null ? a : showIp(net)} ${showIp(maskOf(bits))} ${f("via")}`]);
        }}
      >
        <Field label="To network" name="to" hint="0.0.0.0/0" />
        <Field label="Next router" name="via" hint="10.0.12.2" />
        <button type="submit">Add</button>
      </form>
      <h2>RIP</h2>
      <Toggle on={dev.rip.on} label={dev.rip.on ? "On, tells other routers what it knows" : "Off"} set={toggleRip} />
      <p className="quiet">
        VLAN subinterfaces, NAT, access lists and DHCP pools live in the terminal.{" "}
        <button type="button" className="textlink" onClick={() => set({ tab: "terminal" })}>
          Go there
        </button>
      </p>
    </>
  );
}
