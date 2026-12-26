import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/martian-mono/wdth.css";
import "@fontsource-variable/shantell-sans/wght.css";
import "./app.css";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App.tsx";
import { begin, open, say } from "./ui/lab.ts";
import { fromLink } from "./ui/share.ts";

const root = document.getElementById("root");
if (!root) throw new Error("no root?");

const shared = await fromLink(location.hash);
const fresh = begin(shared === "gone" ? null : shared);
if (shared === "gone") say("I couldn't open that link. The lab is gone or the link got cut off.");

createRoot(root).render(<App fresh={fresh} />);

addEventListener("hashchange", async () => {
  const lab = await fromLink(location.hash);
  if (lab && lab !== "gone") open(lab);
});
