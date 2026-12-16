const MONO = 'font-family="ui-monospace, Menlo, monospace"';
const screw = (x: number, y: number, r = 3.4) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#mnScrew)" stroke="#2a2f2c" stroke-width=".6"/><path d="M${x - r * 0.7} ${y + r * 0.35}l${r * 1.4} ${-r * 0.7}" stroke="#262a28" stroke-width="1"/>`;
const rivet = (x: number, y: number) =>
  `<circle cx="${x}" cy="${y}" r="1.6" fill="url(#mnRivet)"/>`;
const louvres = (x: number, y: number, n: number, w: number) =>
  Array.from(
    { length: n },
    (_, i) =>
      `<rect x="${x}" y="${y + i * 8}" width="${w}" height="3" rx="1.5" fill="#1a1e1c"/><path d="M${x + 1} ${y + i * 8 + 3.6}h${w - 2}" stroke="#b9c3b8" stroke-opacity=".55" stroke-width=".9"/>`,
  ).join('');
// each tier of the cowl over the tube neck: a lit top-left edge, a dark bottom-right edge and a cast shadow
const tier = (x: number, y: number, w: number, h: number) =>
  `<rect x="${x + 2.5}" y="${y + 3}" width="${w}" height="${h}" rx="5" fill="#000" fill-opacity=".35"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="url(#mnTier)" stroke="#2f3833" stroke-width=".8"/><path d="M${x + 5} ${y + 0.8}h${w - 10}M${x + 0.8} ${y + 5}v${h - 10}" stroke="#d6dfd3" stroke-opacity=".6" stroke-width="1"/>`;

// each ear's slot and screw, kept round and pinned to its corner however the chassis stretches
const ear = (right: boolean, top: boolean) => {
  const vx = right ? 276 : 0;
  const sy = top ? 34 : 159;
  return `<svg x="${right ? 92 : 0}%" y="${top ? 0 : 50}%" width="8%" height="50%" viewBox="${vx} ${top ? 4 : 104} 24 100" preserveAspectRatio="xMid${top ? 'YMin' : 'YMax'} meet"><rect x="${vx + 8}" y="${sy}" width="8" height="15" rx="4" fill="#202422"/>${screw(vx + 12, sy + 7.5, 3.6)}</svg>`;
};

/** The rear of a rack-mounted 1970s Soviet-style CRT monitor: hammertone steel, a stepped cowl over the tube neck, a riveted rating plate. The chassis stretches to fill its slot; the parts on it keep their shape. */
export const TV_BACK = `<svg aria-hidden="true" width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
<defs>
<filter id="mnHam" x="0" y="0" width="1" height="1"><feTurbulence type="fractalNoise" baseFrequency=".34" numOctaves="2" seed="7"/><feDiffuseLighting surfaceScale=".7" lighting-color="#fff"><feDistantLight azimuth="225" elevation="58"/></feDiffuseLighting><feBlend in="SourceGraphic" mode="multiply"/><feComposite in2="SourceGraphic" operator="in"/></filter>
<linearGradient id="mnPanel" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8b9a8d"/><stop offset="1" stop-color="#6c7a6e"/></linearGradient>
<linearGradient id="mnTier" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#93a295"/><stop offset="1" stop-color="#667468"/></linearGradient>
<linearGradient id="mnEar" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9aa09b"/><stop offset="1" stop-color="#6d736f"/></linearGradient>
<radialGradient id="mnScrew" cx="35%" cy="35%" r="70%"><stop offset="0" stop-color="#e4e7e2"/><stop offset="1" stop-color="#7d837e"/></radialGradient>
<radialGradient id="mnRivet" cx="35%" cy="35%" r="70%"><stop offset="0" stop-color="#f1ede0"/><stop offset="1" stop-color="#8a8570"/></radialGradient>
<radialGradient id="mnBlack" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#4a4d4b"/><stop offset="1" stop-color="#121413"/></radialGradient>
</defs>
<svg viewBox="0 4 300 200" preserveAspectRatio="none">
<rect x="2" y="6" width="296" height="196" rx="3" fill="url(#mnEar)" stroke="#3d423f" stroke-width=".8" vector-effect="non-scaling-stroke"/>
<rect x="27" y="13" width="250" height="186" rx="2" fill="#000" fill-opacity=".45"/>
<rect x="24" y="10" width="250" height="186" rx="2" fill="url(#mnPanel)" stroke="#36403a" stroke-width="1" vector-effect="non-scaling-stroke" filter="url(#mnHam)"/>
<path d="M27 10.8h244M24.8 13v180" stroke="#cbd5c8" stroke-opacity=".55" stroke-width="1" vector-effect="non-scaling-stroke"/>
</svg>
${ear(false, true)}${ear(false, false)}${ear(true, true)}${ear(true, false)}
<svg x="8%" y="3%" width="83.4%" height="93%" viewBox="24 10 250 186" preserveAspectRatio="xMidYMid meet">
<g filter="url(#mnHam)">${tier(82, 20, 136, 120)}${tier(96, 32, 108, 104)}${tier(112, 44, 76, 80)}</g>
${louvres(36, 28, 14, 34)}${louvres(230, 28, 14, 34)}
${louvres(124, 52, 4, 52)}
<circle cx="150" cy="104" r="13" fill="url(#mnBlack)" stroke="#0c0d0c" stroke-width="1"/>
<circle cx="150" cy="104" r="5" fill="#2a2d2b" stroke="#6a6f6b" stroke-width=".6"/>
${screw(119, 51, 2.4)}${screw(181, 51, 2.4)}${screw(119, 117, 2.4)}${screw(181, 117, 2.4)}
<text x="150" y="147.5" text-anchor="middle" ${MONO} font-weight="800" font-size="5" letter-spacing=".6" fill="#7e1c14">ОСТОРОЖНО · ВЫСОКОЕ НАПРЯЖЕНИЕ</text>
<g transform="translate(34 152)">
<rect width="104" height="38" rx="1.5" fill="#cfc9b4" stroke="#5f5a48" stroke-width=".6"/>
<rect x="3" y="3" width="98" height="32" fill="none" stroke="#5f5a48" stroke-width=".5"/>
<text x="52" y="11" text-anchor="middle" ${MONO} font-weight="800" font-size="6" letter-spacing=".3" fill="#2b2a22">ВИДЕОКОНТРОЛЬНОЕ</text>
<text x="52" y="18.5" text-anchor="middle" ${MONO} font-weight="800" font-size="6" letter-spacing=".3" fill="#2b2a22">УСТРОЙСТВО ВКУ-31</text>
<text x="52" y="25.5" text-anchor="middle" ${MONO} font-size="4.4" fill="#2b2a22">~220 В 50 Гц 65 Вт</text>
<text x="52" y="31.5" text-anchor="middle" ${MONO} font-size="4.4" fill="#2b2a22">№ 004718 · 1974 г.</text>
${rivet(5.5, 5.5)}${rivet(98.5, 5.5)}${rivet(5.5, 32.5)}${rivet(98.5, 32.5)}
</g>
<g transform="translate(154 171)">
<rect x="-8" y="-17" width="16" height="34" rx="2" fill="#000" fill-opacity=".3"/>
<rect x="-6" y="-14" width="12" height="28" rx="3" fill="url(#mnBlack)" stroke="#0b0c0b" stroke-width=".6"/>
<path d="M-6 -6h12M-6 6h12" stroke="#5c605d" stroke-width=".8"/>
<text x="0" y="23" text-anchor="middle" ${MONO} font-size="4" fill="#20251f">ПР 1А</text>
</g>
<g transform="translate(210 168)">
<circle r="13.5" fill="#000" fill-opacity=".3" transform="translate(1.5 2)"/>
<circle r="13.5" fill="url(#mnScrew)" stroke="#3b403c" stroke-width=".8"/>
<circle r="9.5" fill="url(#mnBlack)"/>
<circle cx="0" cy="-4.5" r="1.4" fill="#b3a77e"/><circle cx="-4.3" cy="1.4" r="1.4" fill="#b3a77e"/><circle cx="4.3" cy="1.4" r="1.4" fill="#b3a77e"/><circle cx="-2.6" cy="5" r="1.4" fill="#b3a77e"/><circle cx="2.6" cy="5" r="1.4" fill="#b3a77e"/>
<rect x="-1.4" y="-10.2" width="2.8" height="2.4" fill="#9ea39f"/>
<text x="0" y="-16.5" text-anchor="middle" ${MONO} font-size="4" fill="#20251f">СЕТЬ</text>
</g>
<g transform="translate(252 168)">
<circle r="10" fill="#000" fill-opacity=".3" transform="translate(1.5 2)"/>
<polygon points="0,-11 9.5,-5.5 9.5,5.5 0,11 -9.5,5.5 -9.5,-5.5" fill="url(#mnScrew)" stroke="#3b403c" stroke-width=".7"/>
<circle r="6.5" fill="url(#mnScrew)" stroke="#4a504b" stroke-width=".7"/>
<circle r="4.2" fill="#1a1c1b"/><circle r="1.2" fill="#d9c27a"/>
<path d="M-7.6 -1.2h2.2M5.4 1.2h2.2" stroke="#5a5f5b" stroke-width="1.6" stroke-linecap="round"/>
<text x="0" y="-14.5" text-anchor="middle" ${MONO} font-size="4" fill="#20251f">ВХОД ВИДЕО</text>
</g>
</svg>
</svg>`;
