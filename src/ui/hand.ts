import { create } from "zustand";
import type { Port } from "../engine/world.ts";
import type { P } from "./geometry.ts";
import { nextColor, portId } from "./lab.ts";

/** a cable with one end plugged in and the other one between your fingers */
export const hand: { from: Port | null; over: Port | null; at: P } = { from: null, over: null, at: { x: 0, y: 0 } };

type Hand = { from: string | null; color: string | null; over: string | null };
export const useHand = create<Hand>(() => ({ from: null, color: null, over: null }));

export function grab(from: Port, at: P, color = nextColor.value) {
  hand.from = from;
  hand.over = null;
  hand.at = at;
  useHand.setState({ from: portId(from), color, over: null });
}

export function hover(over: Port | null) {
  if (hand.over === over) return;
  hand.over = over;
  useHand.setState({ over: over && portId(over) });
}

export function letGo() {
  hand.from = hand.over = null;
  useHand.setState({ from: null, color: null, over: null });
}
