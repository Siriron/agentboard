import { useTheme } from '../theme/useTheme'

// A snapshot of the 3D robot (public/robot-poster-*.webp). Shown while the 3D scene downloads, so the placeholder
// already looks like the live robot, and as the fallback if WebGL cannot start. Height-fit and centred like the camera.
export default function RobotPoster({ gone = false }) {
  const { resolved } = useTheme()
  const theme = resolved === 'dark' ? 'dark' : 'light'
  const props = { alt: '', 'aria-hidden': true, width: '791', height: '800', decoding: 'async', draggable: 'false' }
  return (
    <>
      <img className={`mascot-poster ${gone ? 'is-gone' : ''}`} src={`/robot-poster-${theme}.webp`} fetchpriority="high" {...props} />
      {/* Closed eyes laid over the snapshot so it blinks while the 3D robot is being built. */}
      {!gone && <img className="mascot-poster mascot-blink" src={`/robot-poster-${theme}-blink.webp`} {...props} />}
    </>
  )
}
