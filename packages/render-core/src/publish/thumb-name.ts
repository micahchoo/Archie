import { mimeFromName } from "../mime-from-name.js";

/**
 * The file in a published `assets-thumb/` that stands for the asset `name`. Every writer and reader of a
 * published tree asks here.
 *
 * An image's thumbnail has the image's own name, and any picture type will do for it: a browser looks at the
 * bytes. The poster of a recording is a JPEG (`av-probe.ts` in Studio), so it cannot keep a name like
 * `talk.mp4`: hosts would send it as `video/mp4`, and WebKit then refuses to draw it.
 *
 * Studio's own store keeps the poster under the recording's name. So do trees from before 27 December 2026.
 */
export const thumbFileName = (name: string): string =>
  /^(?:audio|video)\//.test(mimeFromName(name)) ? `${name}.jpg` : name;

/** The type of a thumbnail, from its file name in a tree of any age or in Studio's store. */
export const thumbMime = (name: string): string => mimeFromName(thumbFileName(name));
