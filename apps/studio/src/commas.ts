/** The comma of each script that people write tags in: Latin, Arabic and Persian, Japanese and Chinese. Unicode names all
 *  of them commas (U+002C, U+060C, U+3001, U+FF0C), and a keyboard for the script has its own, not the first. */
export const COMMA = /[,\u060C\u3001\uFF0C]/;
/** What was typed with commas between, as its parts. */
export const atCommas = (typed: string): string[] => typed.split(COMMA).map((part) => part.trim()).filter(Boolean);
