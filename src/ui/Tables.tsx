import type { ReactNode } from "react";
import { type Ip, showIp, showNet } from "../engine/addr.ts";
import { Host } from "../engine/host.ts";
import { Router } from "../engine/router.ts";
import { Switch } from "../engine/switch.ts";
import type { Device } from "../engine/world.ts";
import { sim, useLab } from "./lab.ts";

/** "02:ca:b1:e5:03:01" says nothing to anyone, so add whose it is */
function owner(mac: string): string {
  for (const d of sim.world.devices.values()) for (const p of d.ports) if (p.mac === mac) return d.name;
  return "?";
}

function whoHas(a: Ip): string {
  for (const d of sim.world.devices.values())
    if ((d instanceof Host || d instanceof Router) && d.mine(a)) return d.name;
  return "";
}

function Table({
  title,
  help,
  head,
  rows,
  empty,
}: {
  title: string;
  help: string;
  head: string[];
  rows: ReactNode[][];
  empty: string;
}) {
  return (
    <section className="memo">
      <h3>{title}</h3>
      <p className="quiet">{help}</p>
      {rows.length ? (
        <table>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: rows come and go all the time
              <tr key={i}>
                {r.map((c, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: columns dont
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="none">{empty}</p>
      )}
    </section>
  );
}

export function Tables({ dev }: { dev: Device }) {
  useLab((s) => s.beat);
  useLab((s) => s.rev);
  if (dev instanceof Switch) {
    const macs = [...dev.macs.values()].sort((a, b) => a.port.n - b.port.n || a.vlan - b.vlan);
    return (
      <>
        <Table
          title="Who is where"
          help="A switch reads the sender of every frame and remembers which port it came from."
          head={["MAC", "Whose", "VLAN", "Port"]}
          rows={macs.map((m) => [m.mac, owner(m.mac), m.vlan, m.port.name])}
          empty="Empty. Until it knows better it sends everything everywhere."
        />
        {dev.stpOn && (
          <Table
            title="Spanning tree"
            help={
              dev.isRoot
                ? "This one is the root."
                : `Root is ${owner(dev.rootBridge.mac.replace(/..$/, "01"))}, ${dev.rootCost} away.`
            }
            head={["Port", "Role", "State"]}
            rows={dev.ports.filter((p) => p.live).map((p) => [p.name, dev.stp[p.n].role, dev.stp[p.n].state])}
            empty="Nothing plugged in."
          />
        )}
      </>
    );
  }
  if (!(dev instanceof Host || dev instanceof Router)) return null;
  const arp = [...dev.arp].map(([a, e]) => [showIp(a), e.mac, owner(e.mac)]);
  const routes = dev instanceof Router ? dev.routes() : [];
  return (
    <>
      {dev instanceof Router && (
        <Table
          title="Routes"
          help="For every packet it takes the most exact match. No match means the packet dies here."
          head={["Network", "Next", "Port", "Knows it from"]}
          rows={routes.map((r) => [
            r.bits ? showNet(r.net, r.bits) : "everything else",
            r.via ? `${showIp(r.via)} ${whoHas(r.via)}` : "right here",
            r.iface.name,
            r.from === "rip" ? `rip, ${r.cost} hop${r.cost === 1 ? "" : "s"}` : r.from,
          ])}
          empty="No routes. Give a port an address and turn it on."
        />
      )}
      <Table
        title="ARP"
        help="Which MAC address belongs to which IP. It asks everyone once and then remembers."
        head={["IP", "MAC", "Whose"]}
        rows={arp}
        empty="Empty. It hasn't talked to a neighbour yet."
      />
      {dev instanceof Router && (dev.natRule || dev.nat.table.length > 0) && (
        <Table
          title="NAT"
          help="Who is hiding behind the outside address right now."
          head={["Outside", "Inside", ""]}
          rows={dev.nat.table.map((e) => [
            `${showIp(e.outIp)}:${e.outPort}`,
            `${showIp(e.inIp)}:${e.inPort}`,
            e.fixed ? "always" : `${e.proto}`,
          ])}
          empty="Nobody at the moment."
        />
      )}
      {dev instanceof Router && dev.acls.size > 0 && (
        <p className="quiet">Access lists: type show access-lists, it counts the matches too.</p>
      )}
    </>
  );
}
