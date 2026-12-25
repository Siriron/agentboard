// Diagnostic switch: open any page with ?still=1 to show the robot as a still image (no WebGL), ?still=0 to undo.
// Kept for this tab only, so it survives in-app navigation.
function read() {
  if (typeof window === 'undefined') return false
  try {
    const q = new URLSearchParams(window.location.search).get('still')
    if (q !== null) sessionStorage.setItem('ab:still', q === '1' ? '1' : '0')
    return sessionStorage.getItem('ab:still') === '1'
  } catch { return false }
}
export const stillRobot = read()
