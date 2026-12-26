// A static illustration for the sign-in screen.
export function LoginArtwork() {
  return (
    <svg className="map" viewBox="0 0 640 840" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <pattern id="streets" width="152" height="104" patternUnits="userSpaceOnUse">
          <path d="M0 0H152V104H0ZM38 0v104m38 0V0m38 0v104M0 52h152"
            fill="none" stroke="currentColor" strokeWidth="1.5" opacity=".15" />
          <path d="M0 0H152V104" fill="none" stroke="currentColor" strokeWidth="5" opacity=".18" />
        </pattern>
        <pattern id="city" width="640" height="840" patternUnits="userSpaceOnUse">
          <rect x="-320" y="-200" width="1280" height="1280" fill="url(#streets)"
            transform="rotate(-26 320 420)" />
        </pattern>
        <g id="stop">
          <circle r="11" fill="var(--navy)" stroke="currentColor" strokeWidth="6" />
        </g>
      </defs>
      <rect width="640" height="840" fill="var(--navy)" />
      <rect width="640" height="840" fill="url(#city)" />
      <path d="M-40 415C130 160 195 608 371 436S495 175 711 238"
        stroke="var(--water)" strokeWidth="66" fill="none" />
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M-24 215h150q26 0 45 19l277 277q19 19 45 19h180M305 680v190"
          stroke="currentColor" strokeWidth="8" opacity=".35" />
        <path d="M-24 738h224q40 0 68-28l192-192q22-22 22-54V298q0-32 22-54L678 70"
          stroke="var(--navy)" strokeWidth="22" />
        <path d="M-24 738h224q40 0 68-28l192-192q22-22 22-54V298q0-32 22-54L678 70"
          stroke="var(--secondary)" strokeWidth="9" />
        <path d="M-40 603h157q23 0 40-17l118-118q17-17 17-42V263q0-27 20-47l102-102q17-17 17-41V-22"
          stroke="var(--navy)" strokeWidth="26" />
        <path d="M-40 603h157q23 0 40-17l118-118q17-17 17-42V263q0-27 20-47l102-102q17-17 17-41V-22"
          stroke="currentColor" strokeWidth="11" />
      </g>
      <g color="var(--secondary)">
        <use href="#stop" x="145" y="738" />
        <use href="#stop" x="354" y="624" />
        <use href="#stop" x="482" y="394" />
        <use href="#stop" x="562" y="186" />
      </g>
      <use href="#stop" x="83" y="603" />
      <use href="#stop" x="199" y="544" />
      <use href="#stop" x="292" y="355" />
      <use href="#stop" x="380" y="148" />
      <g transform="translate(292 410)">
        <circle r="79" fill="currentColor" opacity=".12" />
        <circle r="58" fill="currentColor" opacity=".2" />
        <circle r="39" fill="currentColor" stroke="var(--navy)" strokeWidth="5" />
        <path d="M0-21 17 17 0 9-17 17Z" fill="var(--navy)" stroke="var(--navy)" strokeLinejoin="round" strokeWidth="3" />
      </g>
    </svg>
  )
}
