// Small reusable mark used in both LandingPage's nav and Sidebar's
// header -- the project's real icon artwork (a shield enclosing a river
// bend, tracing tributaries either side of the main channel), replacing
// an earlier hand-drawn SVG placeholder. Purely decorative, no props
// needed beyond sizing via the `size` prop.
//
// A 192 px copy of public/icon.png (~750KB), which index.html's favicon
// uses too. HeroGraphic.jsx has a larger one.
export default function Logo({ size = 32 }) {
  return <img src={`${import.meta.env.BASE_URL}icon-small.png`} width={size} height={size} alt="" className="logo-mark" />
}
