/** What a recording is called on its tile; nothing for a picture, which shows itself. */
export const mediaWord = (mediaType?: string): string => (mediaType === "video" ? "Video" : mediaType === "sound" ? "Audio" : "");
