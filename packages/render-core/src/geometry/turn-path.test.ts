import { describe, expect, it } from "vitest";
import type { W3CSelector, W3CTarget } from "../wadm/types.js";
import { turnTarget, type Quarter } from "./turn.js";

const W = 400, H = 300;
const target = (svg: string): W3CTarget => ({ type: "SpecificResource", source: "https://x.example/c", selector: { type: "SvgSelector", value: svg } });
const valueOf = (t: W3CTarget) => ((t as { selector: W3CSelector }).selector as { value: string }).value;
const turn = (svg: string, quarter: Quarter = 1, w = W, h = H) => { const { value, unscalable } = turnTarget(target(svg), w, h, quarter); expect(unscalable).toBeUndefined(); return valueOf(value); };
const path = (d: string, quarter: Quarter = 1) => /\bd="([^"]*)"/.exec(turn(`<svg><path d="${d}"/></svg>`, quarter))![1];
const times = (n: number, svg: string, quarter: Quarter = 1) => { let [w, h, now] = [W, H, svg]; for (let i = 0; i < n; i++) { now = turn(now, quarter, w, h); [w, h] = [h, w]; } return now; };

describe("path data after a quarter turn of a 400 × 300 picture", () => {
  it.each([
    ["lines", "M 10 20 L 60 20 L 60 60 Z", "M 280 10 L 280 60 L 240 60 Z"],
    ["points after a move are lines", "M10,20 60,20 60,60z", "M 280 10 L 280 60 L 240 60 Z"],
    ["across and down", "M10 20H60V60h-50v-10", "M 280 10 L 280 60 L 240 60 L 240 10 L 250 10"],
    ["relative, no spaces, no zeros", "m10 20l.5.5-1-1", "M 280 10 L 279.5 10.5 L 280.5 9.5"],
    ["more than one part: a relative one starts where the last one closed", "M10 20l10 0 0 10zm5 5l1 0", "M 280 10 L 280 20 L 270 20 Z M 275 15 L 275 16"],
    ["curves", "M10 20C1 2 3 4 5 6s1 2 3 4Q1 2 3 4t1 2", "M 280 10 C 298 1 296 3 294 5 S 292 6 290 8 Q 298 1 296 3 T 294 4"],
    ["arcs: the radii change place, the angle and the flags stay", "M10 20A7 4 30 0 1 60 20", "M 280 10 A 4 7 30 0 1 280 60"],
    ["flags without spaces", "M10 20a7 4 30 0110-5", "M 280 10 A 4 7 30 0 1 285 20"],
    ["an exponent", "M1e1 2E+1L6e1 20", "M 280 10 L 280 60"],
  ])("%s", (_name, d, right) => expect(path(d)).toBe(right));
  it("to the left", () => expect(path("M10 20A7 4 30 0 1 60 20", -1)).toBe("M 20 390 A 4 7 30 0 1 20 340"));

  /** Points along an arc or line, by the formulas of SVG 1.1, F.6.5. */
  function arcPoints([x1, y1]: number[], [rx, ry, deg, large, sweep, x2, y2]: number[]): [number, number][] {
    const phi = deg! * Math.PI / 180, cos = Math.cos(phi), sin = Math.sin(phi), dx = (x1! - x2!) / 2, dy = (y1! - y2!) / 2;
    const px = cos * dx + sin * dy, py = -sin * dx + cos * dy, grow = Math.sqrt(Math.max(1, (px / rx!) ** 2 + (py / ry!) ** 2)), a = rx! * grow, b = ry! * grow;
    const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (a * a * b * b - a * a * py * py - b * b * px * px) / (a * a * py * py + b * b * px * px)));
    const cx = k * a * py / b, cy = -k * b * px / a, from = Math.atan2((py - cy) / b, (px - cx) / a);
    let by = Math.atan2((-py - cy) / b, (-px - cx) / a) - from;
    if (sweep && by < 0) by += 2 * Math.PI; if (!sweep && by > 0) by -= 2 * Math.PI;
    return Array.from({ length: 9 }, (_, i) => { const t = from + by * i / 8, u = a * Math.cos(t), v = b * Math.sin(t); return [cos * u - sin * v + cos * cx - sin * cy + (x1! + x2!) / 2, sin * u + cos * v + sin * cx + cos * cy + (y1! + y2!) / 2]; });
  }
  it("each point of an arc goes where the turn takes it", () => {
    for (const large of [0, 1]) for (const sweep of [0, 1]) for (const deg of [0, 30, 120]) for (const quarter of [1, -1] as const) {
      const n = path(`M100 80A70 40 ${deg} ${large} ${sweep} 160 110`, quarter)!.match(/-?[\d.]+/g)!.map(Number);
      const is = arcPoints(n.slice(0, 2), n.slice(2));
      arcPoints([100, 80], [70, 40, deg, large, sweep, 160, 110]).forEach(([x, y], i) => {
        expect(is[i]![0]).toBeCloseTo(quarter === 1 ? H - y : y, 6);
        expect(is[i]![1]).toBeCloseTo(quarter === 1 ? x : W - x, 6);
      });
    }
  });
});

// As these programs write them. The form is taken from their code: Annotorious 3.8.2 (serializeSVGSelector), and paper.js,
// which draws for Mirador 2 and mirador-annotations (relative curves, a comma or a minus between numbers).
const WRITTEN: [string, string][] = [
  ["Annotorious: an outline with a curve", '<svg><path d="M 10.5 20 C 10.5 20 40 5.25 60 20 L 60 60 Z" /></svg>'],
  ["Annotorious: a shape with a hole", '<svg><g><path fill-rule="evenodd" d="M 10 20 L 90 20 L 90 80 Z M 30 30 L 50 30 L 50 50 Z" /></g></svg>'],
  ["Annotorious: a box at an angle", '<svg><rect x="100" y="50" width="80" height="40" transform="rotate(30 140 70)" /></svg>'],
  ["paper.js: an ellipse", `<svg xmlns='http://www.w3.org/2000/svg'><path xmlns="http://www.w3.org/2000/svg" d="M100,80c0,-11.04569 8.95431,-20 20,-20c11.04569,0 20,8.95431 20,20c0,11.04569 -8.95431,20 -20,20c-11.04569,0 -20,-8.95431 -20,-20z" data-paper-data="{&quot;strokeWidth&quot;:1}" id="ellipse_1" fill-opacity="0" stroke="#00bfff"/></svg>`],
  ["paper.js: a box", '<svg xmlns="http://www.w3.org/2000/svg"><path d="M10,60l0,-40l50,0l0,40z" stroke-width="3"/></svg>'],
  ["paper.js: a line in moved groups", '<svg><g transform="translate(5,-7.5)"><path transform="matrix(0.5,0,0,0.5,10,20)" d="M10,10h20"/></g></svg>'],
];
describe("shapes as other programs write them", () => {
  it.each(WRITTEN)("%s: four turns, and one there and back, change nothing after the first", (_name, svg) => {
    for (const quarter of [1, -1] as const) {
      const first = turn(turn(svg, quarter), quarter === 1 ? -1 : 1, H, W); // as Archie writes it
      expect(times(4, svg, quarter)).toBe(first);
      expect(times(4, first, quarter)).toBe(first);
    }
  });
  it.each(WRITTEN.slice(0, 3))("%s: that is the text as it came", (_name, svg) => expect(times(4, svg)).toBe(svg));
});

describe("a transform turns too, so a program that reads it and one that does not (Archie) both see the shape turn", () => {
  type Matrix = [number, number, number, number, number, number];
  const times2 = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  function read(text: string): Matrix {
    return [...text.matchAll(/(\w+)\(([^)]*)\)/g)].reduce<Matrix>((all, [, name, args]) => {
      const [a = 0, b, c = 0, d = 0, e = 0, f = 0] = args!.trim().split(/[\s,]+/).map(Number), r = a * Math.PI / 180;
      const one: Matrix = name === "matrix" ? [a, b!, c, d, e, f] : name === "translate" ? [1, 0, 0, 1, a, b ?? 0] : name === "scale" ? [a, 0, 0, b ?? a, 0, 0]
        : name === "skewX" ? [1, 0, Math.tan(r), 1, 0, 0] : name === "skewY" ? [1, Math.tan(r), 0, 1, 0, 0]
        : times2(times2([1, 0, 0, 1, b ?? 0, c], [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]), [1, 0, 0, 1, -(b ?? 0), -c]);
      return times2(all, one);
    }, [1, 0, 0, 1, 0, 0]);
  }
  const shownAt = (svg: string): [number, number] => { // of the line's first end, with each transform round it
    const m = [...svg.matchAll(/transform="([^"]*)"/g)].map((t) => read(t[1]!)).reduce(times2, [1, 0, 0, 1, 0, 0]);
    const x = Number(/x1="([^"]*)"/.exec(svg)![1]), y = Number(/y1="([^"]*)"/.exec(svg)![1]);
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  };
  it.each(["translate(5)", "translate(5,-7.5)", "scale(2)", "scale(2 .5)", "rotate(30)", "rotate(30 140 70)", "rotate(-30,140,70)", "skewX(20)", "skewY(20)", "matrix(.5 .1 -.2 1.5 10 20)", "translate(5 6) rotate(45), scale(1.5)"])("%s", (transform) => {
    const svg = `<svg><g transform="${transform}"><line transform="rotate(10) translate(1 2)" x1="10" y1="20" x2="60" y2="30"/></g></svg>`, [x, y] = shownAt(svg);
    for (const quarter of [1, -1] as const) {
      const now = turn(svg, quarter), [nx, ny] = shownAt(now);
      expect(nx).toBeCloseTo(quarter === 1 ? H - y : y, 6);
      expect(ny).toBeCloseTo(quarter === 1 ? x : W - x, 6);
      expect(now).toContain(quarter === 1 ? 'x1="280" y1="10"' : 'x1="20" y1="390"');
      const back = shownAt(times(4, svg, quarter));
      expect(back[0]).toBeCloseTo(x, 6);
      expect(back[1]).toBeCloseTo(y, 6);
    }
  });
});

it.each([
  ["no start", '<path d="L 1 2"/>'], ["half a pair", '<path d="M 1 2 L 3"/>'], ["no path data", "<path/>"], ["another command", '<path d="M 1 2 R 3 4"/>'],
  ["a flag that is not one", '<path d="M 1 2 A 1 1 0 2 0 3 4"/>'], ["a number that is not one", '<path d="M 1 NaN"/>'], ["a number without end", '<path d="M 1 2 L 1e999 3"/>'],
  ["a transform in other units", '<line transform="rotate(5deg)" x1="1" y1="1" x2="2" y2="2"/>'], ["one with too few numbers", '<g transform="matrix(1 2)"><line x1="1" y1="1" x2="2" y2="2"/></g>'],
])("damaged: %s is told, and comes back as it was", (_name, shape) => {
  const odd = target(`<svg>${shape}</svg>`);
  expect(turnTarget(odd, W, H, 1)).toEqual({ value: odd, unscalable: expect.any(String) });
});
