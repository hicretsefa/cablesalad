import { useState } from "react";
import { TICKETS } from "../tickets/tickets.ts";
import { Down, Servers, Tick } from "./icons.tsx";
import {
  backToMine,
  hint,
  type Job,
  nextTicket,
  restart,
  say,
  set,
  small,
  solveIt,
  takeTicket,
  tossIt,
  tryGoal,
  useLab,
} from "./lab.ts";
import { give, shareLink } from "./share.ts";

/** looks like a barcode, scans like nothing */
function Barcode({ text }: { text: string }) {
  let x = 0;
  const bars: string[] = [];
  let n = 7;
  for (const c of text.repeat(6).slice(0, 34)) {
    n = (n * 31 + c.charCodeAt(0)) % 997;
    const w = 1 + (n % 3);
    bars.push(`M${x} 0h${w}v30h-${w}z`);
    x += w + 1 + (n % 4 === 0 ? 2 : n % 2);
  }
  return (
    <svg viewBox={`0 0 ${x} 30`} className="barcode" preserveAspectRatio="none" aria-hidden="true">
      <path d={bars.join("")} />
    </svg>
  );
}

const no = (i: number) => String(4100 + i * 7).padStart(5, "0");

/** on a phone these two float over the mat, so the camera has to know about them */
const above = () => (small() ? "top" : undefined);

export function Receipt() {
  const job = useLab((s) => s.job);
  const desk = useLab((s) => s.desk);
  const picked = useLab((s) => s.picked?.is === "dev");
  if (picked || !desk) {
    if (job) return <Stub />;
    return picked ? null : (
      <button type="button" className="deskbutton" data-cover={above()} onClick={() => set({ desk: true })}>
        Tickets
      </button>
    );
  }
  return (
    <section className="receipt" aria-label="Helpdesk">
      <div className="roll">
        <header>
          <b>BAKLAVA & SONS</b>
          <span>IT helpdesk, thats you now</span>
        </header>
        {job ? <Current /> : <List />}
      </div>
    </section>
  );
}

function List() {
  const fixed = useLab((s) => s.fixed);
  const next = nextTicket();
  return (
    <>
      <p>
        A family bakery with more cables than customers. You're the new co-op student. Every ticket is a network that
        somebody broke.
      </p>
      <hr />
      <ol className="tickets">
        {TICKETS.map((t, i) => {
          const done = fixed.includes(t.id);
          return (
            <li key={t.id}>
              <button type="button" className={done ? "done" : t === next ? "next" : ""} onClick={() => takeTicket(t)}>
                <span>{no(i)}</span>
                <b>{t.subject}</b>
                <i>{done ? "fixed" : t === next ? "new" : ""}</i>
              </button>
            </li>
          );
        })}
      </ol>
      <hr />
      <div className="total">
        <span>FIXED</span>
        <span>
          {fixed.length}/{TICKETS.length}
        </span>
      </div>
      {next ? (
        <button type="button" className="main" onClick={() => takeTicket(next)}>
          {fixed.length ? "Take the next one" : "Take the first one"}
        </button>
      ) : (
        <p>All of them. Uncle Orhan says you can have one free tea.</p>
      )}
      <Barcode text="cablesalad" />
      <button type="button" className="fold" onClick={() => set({ desk: false })}>
        <Down /> Put it away
      </button>
    </>
  );
}

function Goals() {
  const job = useLab((s) => s.job);
  if (!job) return null;
  return (
    <ul className="goals">
      {job.results.map((r, i) => (
        <li key={r.text} className={r.ok ? "ok" : ""}>
          <i>{r.ok && <Tick />}</i>
          <span>
            {r.text}
            <span className="sr">{r.ok ? ", done" : ", not yet"}</span>
          </span>
          {job.ticket.goals[i]?.cmd && (
            <button type="button" onClick={() => tryGoal(i)} title="Plays it on the mat, so you can watch">
              try it
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

const clock = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} seconds` : `${Math.floor(s / 60)} min ${s % 60} s`;
};
const help = (n: number) => (n === 0 ? "no hints" : n === 1 ? "1 hint" : `${n} hints`);

function Friend({ job }: { job: Job }) {
  const [busy, setBusy] = useState(false);
  const { dare, solved, took = 0, hints } = job;
  if (!dare) return null;
  const go = async () => {
    setBusy(true);
    const { url } = await shareLink(dare.lab, dare.seed);
    setBusy(false);
    const text = solved
      ? `I fixed this broken network in ${clock(took)}, ${help(hints)}. Your turn:`
      : "This network is broken and I can't find out why. Can you?";
    const how = await give(url, text);
    if (how === "copied") say("Copied. Paste it to somebody who knows networks.");
    else if (!how) say(url);
  };
  return (
    <button type="button" className={solved ? "main" : ""} onClick={go} disabled={busy}>
      {solved ? "Dare a friend" : "Ask a friend"}
    </button>
  );
}

function Current() {
  const job = useLab((s) => s.job);
  if (!job) return null;
  const { ticket, solved, hints, broke, dare, took = 0 } = job;
  const i = TICKETS.findIndex((t) => t.id === ticket.id);
  const next = nextTicket();
  return (
    <>
      <dl>
        <dt>Ticket</dt>
        <dd>{dare ? String(dare.seed).padStart(5, "0") : no(i)}</dd>
        <dt>From</dt>
        <dd>{ticket.from}</dd>
      </dl>
      <hr />
      <h2>{ticket.subject}</h2>
      <p>{ticket.body}</p>
      <hr />
      <Goals />
      {solved ? (
        <div className="after">
          <div className="stamp" role="status">
            Fixed
          </div>
          <p>
            Took you {clock(took)}, {help(hints)}. {ticket.learned}
          </p>
          {dare ? (
            <Friend job={job} />
          ) : next ? (
            <button type="button" className="main" onClick={() => takeTicket(next)}>
              Next ticket
            </button>
          ) : (
            <p>That was the last one.</p>
          )}
        </div>
      ) : (
        <>
          {hints > 0 && (
            <ol className="hints">
              {ticket.hints.slice(0, hints).map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ol>
          )}
          <div className="row">
            <button type="button" className="main foldup" onClick={() => set({ desk: false })}>
              Let me look
            </button>
            {hints < ticket.hints.length ? (
              <button type="button" onClick={hint}>
                {hints ? "Another hint" : "I need a hint"}
              </button>
            ) : ticket.solution.length ? (
              <button type="button" onClick={solveIt}>
                Do it for me
              </button>
            ) : (
              <button type="button" onClick={() => say(`Here is what I did: ${broke}.`)}>
                I give up, what was it?
              </button>
            )}
            <button type="button" onClick={restart}>
              Start over
            </button>
            <Friend job={job} />
          </div>
        </>
      )}
      <hr />
      <button type="button" className="fold" onClick={backToMine}>
        Back to my own lab
      </button>
      <Barcode text={ticket.id} />
    </>
  );
}

/** what stays visible of the ticket while a device is open */
function Stub() {
  const job = useLab((s) => s.job);
  if (!job) return null;
  const done = job.results.filter((r) => r.ok).length;
  return (
    <button
      type="button"
      className={job.solved ? "stub solved" : "stub"}
      data-cover={above()}
      onClick={() => set({ picked: null, desk: true })}
    >
      <b>{job.ticket.subject}</b>
      <span>{job.solved ? "FIXED" : `${done}/${job.results.length} done`}</span>
    </button>
  );
}

export function TossButton() {
  return (
    <button
      type="button"
      className="toss"
      onClick={() => tossIt()}
      title="Breaks one random thing in your lab. Find it."
    >
      <Servers />
      Toss it
    </button>
  );
}
