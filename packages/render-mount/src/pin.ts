// The small plate with a note's number, at the mark's corner. A light plate with a rim in the reading's colour, because
// an author may pick any colour: the number stays dark on light whatever it is. The rim's shape tells the readings
// apart without the colour (WCAG 1.4.1).
import { NS } from "./overlay-core.js";
import { PIN_PATH, type MarkerPin } from "@render/core";

/** Built with createElementNS and textContent only (ADR-0019). */
export function drawPin({ text, shape }: MarkerPin, colour: string): SVGElement {
  const pin = document.createElementNS(NS, "g");
  pin.setAttribute("class", "archie-pin");
  const rim = document.createElementNS(NS, "path");
  rim.setAttribute("d", PIN_PATH[shape]);
  rim.setAttribute("fill", "#fff");
  rim.setAttribute("stroke", colour);
  rim.setAttribute("stroke-width", "2.5");
  const number = document.createElementNS(NS, "text");
  number.setAttribute("text-anchor", "middle");
  number.setAttribute("y", shape === "triangle" ? "7" : "4");
  number.setAttribute("fill", "#1a1a1a");
  number.setAttribute("font-size", text.length > 2 ? "8" : "11");
  number.setAttribute("font-weight", "700");
  number.setAttribute("font-family", "system-ui, sans-serif");
  number.textContent = text;
  pin.append(rim, number);
  return pin;
}
