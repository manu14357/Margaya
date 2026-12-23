// A page that reads the scanner itself (the floor Scan page, a count being
// counted) claims it while it is open. The scan router, which opens what a
// code names from anywhere, stays quiet meanwhile: one scan, one listener.

let claims = 0;

/** Takes the scanner; call the returned function to give it back. */
export function claimScanner(): () => void {
  claims += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    claims -= 1;
  };
}

export function isScannerClaimed(): boolean {
  return claims > 0;
}
