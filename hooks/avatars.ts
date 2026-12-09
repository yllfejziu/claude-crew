/**
 * The crew's characters: one small figure per role, drawn on a 64-unit grid. Each keeps its role's color from the
 * board and gets a shape and a prop that says what it does, so a role reads at a glance even at 20 px.
 * A drawing defines each figure it shows once, as a <symbol>, and places it with <use>.
 */

const EYES = (lx: number, rx: number, y: number, px = 0, py = 0): string =>
  `<circle cx="${lx}" cy="${y}" r="5.5" fill="#fff"/><circle cx="${rx}" cy="${y}" r="5.5" fill="#fff"/>` +
  `<circle cx="${lx + px}" cy="${y + py}" r="2.6" fill="#0f172a"/><circle cx="${rx + px}" cy="${y + py}" r="2.6" fill="#0f172a"/>`

const SMILE = (y: number): string => `<path d="M27 ${y}Q32 ${y + 4} 37 ${y}" fill="none" stroke="#0f172a" stroke-width="2" stroke-linecap="round"/>`
const FLAT = (y: number): string => `<path d="M28 ${y}H36" stroke="#0f172a" stroke-width="2" stroke-linecap="round"/>`

/** Body, props and face of each figure. Roles that are not crew roles (Explore, general-purpose, …) use `agent`. */
const FIGURE: Record<string, string> = {
  // Captain's cap: runs the show.
  lead:
    '<rect x="10" y="17" width="44" height="41" rx="16" fill="#64748b"/><path d="M15 21Q32 4 49 21Z" fill="#1e293b"/>' +
    '<rect x="9" y="19" width="32" height="4.5" rx="2.2" fill="#1e293b"/><circle cx="34" cy="14" r="2.6" fill="#eab308"/>' +
    EYES(25, 39, 35, 1, 1) + SMILE(45),
  // A flag: points the way.
  pm:
    '<path d="M32 16V4" stroke="#0f172a" stroke-width="2.5" stroke-linecap="round"/><path d="M32 4L43 7.5L32 11Z" fill="#f472b6"/>' +
    '<circle cx="32" cy="38" r="22" fill="#6e8bff"/>' + EYES(25, 39, 35, 0, -1) + SMILE(45),
  // Beret and a blush.
  designer:
    '<path d="M11 41C9 24 23 16 35 17C50 18 57 31 52 45C47 57 17 59 11 41Z" fill="#f472b6"/>' +
    '<ellipse cx="28" cy="18" rx="15" ry="5.5" fill="#7e22ce" transform="rotate(-12 28 18)"/><circle cx="25" cy="11.5" r="2.2" fill="#7e22ce"/>' +
    EYES(25, 39, 35, -1, 0) + SMILE(45) + '<circle cx="45" cy="43" r="2.5" fill="#fda4af"/>',
  // Hard hat on a square build.
  architect:
    '<rect x="11" y="18" width="42" height="40" rx="9" fill="#2dd4bf"/><path d="M16 22A16 13 0 0 1 48 22Z" fill="#f59e0b"/>' +
    '<rect x="30" y="9" width="4" height="13" rx="2" fill="#d97706"/><rect x="11" y="20" width="42" height="5" rx="2.5" fill="#d97706"/>' +
    EYES(25, 39, 36, 0, 1) + FLAT(47),
  // Headphones on.
  developer:
    '<circle cx="32" cy="38" r="21" fill="#22c55e"/><path d="M12 35A20 20 0 0 1 52 35" fill="none" stroke="#0f172a" stroke-width="4"/>' +
    '<rect x="7" y="31" width="9" height="15" rx="4" fill="#0f172a"/><rect x="48" y="31" width="9" height="15" rx="4" fill="#0f172a"/>' +
    EYES(25, 39, 36, 1, 2) + SMILE(47),
  // A magnifier and one raised brow.
  reviewer:
    '<ellipse cx="32" cy="38" rx="20" ry="22" fill="#f59e0b"/><path d="M20 27L29 29" stroke="#0f172a" stroke-width="2" stroke-linecap="round"/>' +
    EYES(25, 39, 35, 1, 0) + '<path d="M27 47Q32 45 37 47" fill="none" stroke="#0f172a" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="40" cy="35" r="9" fill="#fff" fill-opacity=".3" stroke="#0f172a" stroke-width="3"/><path d="M47 42L55 50" stroke="#0f172a" stroke-width="4" stroke-linecap="round"/>',
  // Safety goggles.
  qa:
    '<rect x="12" y="17" width="40" height="41" rx="20" fill="#a78bfa"/>' + EYES(25, 39, 35) +
    '<rect x="10" y="33" width="5" height="4" fill="#4c1d95"/><rect x="49" y="33" width="5" height="4" fill="#4c1d95"/>' +
    '<circle cx="25" cy="35" r="7.5" fill="none" stroke="#4c1d95" stroke-width="3"/><circle cx="39" cy="35" r="7.5" fill="none" stroke="#4c1d95" stroke-width="3"/>' +
    '<path d="M27 48Q32 51 37 48" fill="none" stroke="#0f172a" stroke-width="2" stroke-linecap="round"/>',
  // Mortarboard and a straight face.
  grader:
    '<rect x="12" y="20" width="40" height="38" rx="14" fill="#eab308"/><rect x="21" y="15" width="22" height="8" rx="2" fill="#0f172a"/>' +
    '<path d="M32 5L56 13L32 21L8 13Z" fill="#0f172a"/><path d="M50 14V25" stroke="#f472b6" stroke-width="2"/><circle cx="50" cy="26.5" r="2.3" fill="#f472b6"/>' +
    EYES(25, 39, 36, 0, 1) + FLAT(47),
  // Any other agent: a plain figure with a spark on its head.
  agent:
    '<rect x="12" y="19" width="40" height="39" rx="17" fill="#60a5fa"/><path d="M32 4l1.6 5.4L39 11l-5.4 1.6L32 18l-1.6-5.4L25 11l5.4-1.6Z" fill="#1e3a8a"/>' +
    EYES(25, 39, 36) + SMILE(46),
}

export type Pose = 'working' | 'waiting' | 'done' | 'failed'

/** The figure a role is drawn with. */
export const figureOf = (role: string): string => (FIGURE[role] === undefined ? 'agent' : role)

/** The <symbol> for each figure named, for the drawing's <defs>. */
export function figureSymbols(roles: Iterable<string>): string {
  return [...new Set([...roles].map(figureOf))].map(r => `<symbol id="crewAv-${r}" viewBox="0 0 64 64">${FIGURE[r]}</symbol>`).join('')
}

/**
 * One figure, `size` px across with its top-left corner at x, y, in a pose: a done or stopped figure wears a badge,
 * a waiting one is faded. `bob` makes it bounce gently; `since` is the animation's begin, so a redraw picks up where
 * the last one left it.
 */
export function figure(role: string, x: number, y: number, size: number, pose: Pose, o: { bob?: boolean; halo?: string; since?: string } = {}): string {
  const s = Number(size.toFixed(1))
  const parts: string[] = []
  if (o.halo !== undefined) parts.push(`<circle cx="${x + s / 2}" cy="${y + s * 0.58}" r="${(s * 0.5 + 5).toFixed(1)}" fill="${o.halo}" opacity=".2"/>`)
  parts.push(`<use href="#crewAv-${figureOf(role)}" x="${x}" y="${y}" width="${s}" height="${s}"${pose === 'waiting' ? ' opacity=".5"' : ''}/>`)
  const r = Math.max(4.5, s * 0.16)
  const bx = x + s - r * 0.9
  const by = y + s - r * 0.9
  const k = r / 6.5
  if (pose === 'done') {
    parts.push(`<circle cx="${bx}" cy="${by}" r="${r}" class="ok" stroke="#fff" stroke-width="1.5"/><path d="M${bx - 2.8 * k} ${by}l${1.9 * k} ${1.9 * k} ${3.6 * k}-${3.7 * k}" fill="none" stroke="#fff" stroke-width="${(1.6 * Math.max(1, k * 0.8)).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"/>`)
  } else if (pose === 'failed') {
    parts.push(`<circle cx="${bx}" cy="${by}" r="${r}" class="bad" stroke="#fff" stroke-width="1.5"/><path d="M${bx - 2.3 * k} ${by - 2.3 * k}l${4.6 * k} ${4.6 * k}M${bx + 2.3 * k} ${by - 2.3 * k}l-${4.6 * k} ${4.6 * k}" stroke="#fff" stroke-width="${(1.6 * Math.max(1, k * 0.8)).toFixed(1)}" stroke-linecap="round"/>`)
  }
  if (o.bob !== true) return parts.join('')
  return `<g><animateTransform attributeName="transform" type="translate" values="0 0;0 -4;0 0" dur="1.2s" begin="${o.since ?? '0s'}" repeatCount="indefinite"/>${parts.join('')}</g>`
}
