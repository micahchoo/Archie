// Working-store refs to imported bytes. Import-free, so headless harnesses can load it without the barrel.

/** The source prefix marking an object as an imported asset (vs an external URL). */
export const ASSET_PREFIX = "/assets/";
/** For the desktop app: where else a recording may play. The Flatpak is the copy for Linux that can play them (ADR-0035).
 *  Inside it the library is in the folder that Flatpak gives to an app, and then nobody is sent there. */
export const playsElsewhere = (address: string): string =>
  `Archie in a web browser may play it.${/\.var(?:\/|%2F)app(?:\/|%2F)/i.test(address) ? "" : " On Linux, so may the Flatpak of Archie."}`;
/** The thumbnail prefix marking a baked thumbnail of an imported asset. */
export const THUMB_PREFIX = "/assets-thumb/";
