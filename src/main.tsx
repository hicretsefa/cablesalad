import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/martian-mono/wdth.css";
import "@fontsource-variable/shantell-sans/wght.css";
import "./app.css";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App.tsx";
import { begin, receive } from "./ui/lab.ts";
import { fromLink } from "./ui/share.ts";

const root = document.getElementById("root");
if (!root) throw new Error("no root?");

const fresh = begin(await fromLink(location.hash));

createRoot(root).render(<App fresh={fresh} />);

addEventListener("hashchange", async () => receive(await fromLink(location.hash)));
