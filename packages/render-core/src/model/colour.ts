// What a library may put into a style. A library is a file from anyone, and a style can do more than colour: load a
// picture from a server (`url(…)`) or lay an element over the reader (`position: fixed`).
import type { Reading } from "./model.js";

const NAMED = new Set(
  ("aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue "
  + "chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey "
  + "darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray "
  + "darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen "
  + "fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki "
  + "lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen "
  + "lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime "
  + "limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue "
  + "mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive "
  + "olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum "
  + "powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver "
  + "skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white "
  + "whitesmoke yellow yellowgreen").split(" "),
);
const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const PART = String.raw`[-+]?(?:\d+(?:\.\d+)?|\.\d+)(?:%|deg|rad|grad|turn)?`;
const FUNCTION = new RegExp(String.raw`^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\( ?${PART}(?:(?: ?[,/] ?| )${PART}){2,3} ?\)$`, "i");

/** `value` when it is one CSS colour that stands by itself: `#3a6b4c`, `rgb(58 107 76)`, `teal`. Undefined for all else. */
export function safeColour(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 80) return undefined;
  const colour = value.trim().replace(/\s+/g, " ");
  return HEX.test(colour) || NAMED.has(colour.toLowerCase()) || FUNCTION.test(colour) ? colour : undefined;
}

/** The readings of a library that is read. One whose colour is no colour has none, and shows as a reading without. */
export function readReadings(stored: readonly Reading[] | null | undefined): Reading[] {
  return (stored ?? []).map((reading) => {
    if (reading.colour === undefined) return reading;
    const { colour, ...rest } = reading;
    const safe = safeColour(colour);
    if (safe === colour) return reading;
    return safe === undefined ? rest : { ...rest, colour: safe };
  });
}

/** An address as a CSS image. In quotes, and with nothing in it that ends them. */
export function cssImage(address: string): string {
  return `url("${address.replace(/["\\\n\r\f]/g, (c) => encodeURIComponent(c))}")`;
}
