/** HTML-escape a value destined for text content or a double-quoted attribute. The apostrophe is left
 *  alone: escaping it would change the bytes of every published static page that contains one. */
export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
