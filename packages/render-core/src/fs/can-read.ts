/** Is this a file with bytes in it that can all be read? Asked after a copy failed, to tell which side failed. */
export async function canRead(file: Blob): Promise<boolean> {
  try {
    const reader = file.stream().getReader();
    while (!(await reader.read()).done);
    return true;
  } catch {
    return false;
  }
}
