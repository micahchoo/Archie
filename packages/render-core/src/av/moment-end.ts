/** What of a media element this needs. */
interface Player { currentTime: number; readonly paused: boolean; readonly playbackRate: number; pause(): void }

/**
 * Who goes to a moment hears the moment: the recording pauses at its end, once (W3C Media Fragments, 6.1). Play goes on
 * from there. Who moves the time is somewhere else, so nothing stops them.
 */
export function createMomentEnd(player: () => Player | null) {
  let stopAt: number | undefined, sentTo = -1, soon: ReturnType<typeof setTimeout> | undefined;
  /** For `timeupdate`. */
  function tick(): void {
    const p = player();
    clearTimeout(soon);
    if (!p || stopAt === undefined || p.paused) return;
    const left = stopAt - p.currentTime;
    if (left <= 0) { stopAt = undefined; p.pause(); }
    else if (left < 0.5) soon = setTimeout(tick, (left * 1000) / p.playbackRate); // the player tells the time 4 times in a second
  }
  return {
    tick,
    goTo(t: number, end?: number): void {
      sentTo = t;
      stopAt = end !== undefined && end > t ? end : undefined;
      const p = player();
      if (p) p.currentTime = t;
    },
    /** For `seeking`: not to where `goTo` went, so a person did it. */
    seeking(): void { if (Math.abs((player()?.currentTime ?? 0) - sentTo) > 0.05) stopAt = undefined; },
    /** Play on past the end. */
    forget(): void { stopAt = undefined; },
  };
}
