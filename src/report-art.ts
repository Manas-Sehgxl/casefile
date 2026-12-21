export const reportStyle = String.raw`
*{box-sizing:border-box;min-width:0}
:root{color-scheme:light;--paper:#e8eeeb;--rule:#bccac4;--ink:#14201c;--dark:#232a3b;--cream:#ece9dc;--red:#ff5436;--blue:#2447f5;--muted:#43524c;--mono:"Geist Mono",ui-monospace,monospace}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.55 "Schibsted Grotesk",Arial,sans-serif;overflow-wrap:anywhere}
h1,h2,h3,p,ul,ol,dl,dd,figure{margin:0;padding:0}svg{display:block}a{color:#1934bb;text-underline-offset:.17em}a:focus-visible,summary:focus-visible{outline:3px solid var(--blue);outline-offset:3px}
.x{max-width:1280px;margin-inline:auto;border-inline:1px solid var(--rule)}.pad{padding:clamp(20px,3.4vw,44px)}.rule{border-top:1px solid var(--rule)}
.hd{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr)}
.hd>*+*{border-left:1px solid var(--rule)}.hd>*+*{display:flex;flex-direction:column;justify-content:flex-end}
h1,h2{text-wrap:balance}h1{font-size:clamp(34px,4.4vw,58px);font-weight:500;line-height:1.02;letter-spacing:-.045em;max-width:14ch}
h2{font-size:clamp(26px,2.8vw,36px);font-weight:500;letter-spacing:-.035em;line-height:1.1}h3{font-size:19px;line-height:1.3}
.lead{font-size:18px}.when,.muted{color:var(--muted)}.when{margin-top:18px}.meta,time,code,pre{font-family:var(--mono)}.meta,time{font-size:14px}
.ev{background:white;border-block:1px solid var(--rule)}.ev .x{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr)}.ev .x>*+*{border-left:1px solid var(--rule)}.ev h2{margin-bottom:20px}
.mug{background:var(--blue)}.mug svg{width:min(100%,230px);height:auto;margin-inline:auto}.evidence-facts{padding-block:10px 18px}.evidence-main{display:flex;flex-direction:column;justify-content:space-between;gap:22px}
.effect{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}.releases{margin-bottom:14px}
.facts div{display:grid;grid-template-columns:6em 1fr;gap:10px;padding:11px 0}.facts div+div{border-top:1px solid var(--rule)}dt{font-weight:600}
.bi{display:grid;gap:7px;list-style:none}.bi>li{display:grid;grid-template-columns:minmax(6.5em,1fr) minmax(0,4fr);gap:8px;align-items:center;font-size:14px}
.cells{display:grid;grid-template-columns:repeat(var(--columns),minmax(0,1fr));gap:2px}.cell{height:24px;background:#e1e8e5}.candidate{background:#aebdf9}.good{background:var(--ink)}.bug{background:var(--red)}.untestable{background:repeating-linear-gradient(45deg,#43524c 0 2px,#fff 2px 4px)}
figcaption,.spaced{margin-top:14px}figcaption{font-size:15px}.failure,pre{padding:12px 16px;background:#eef2f0;white-space:pre-wrap;overflow-wrap:anywhere}.failure{color:#91230d}.test h3{margin-bottom:6px}.test details{margin-top:10px}.test pre+pre{margin-top:8px}
.three{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));list-style:none;border-top:1px solid var(--rule)}.three>li{padding:16px clamp(16px,2vw,26px) 20px;border:1px solid var(--rule);border-width:0 1px 1px 0}.three b{display:block;font-family:var(--mono);margin-bottom:4px}
.night>p.muted{margin:6px 0 16px}.timeline{list-style:none}.timeline li{display:grid;grid-template-columns:minmax(6em,12ch) minmax(0,1fr) minmax(7em,16ch);column-gap:14px;align-items:center;min-height:28px}.timeline .short{font-size:14px;line-height:1.2}
.track{position:relative;height:100%;min-height:20px;border-bottom:1px solid var(--rule)}.guide,.bar,.mark,.ticks .track span{position:absolute}.guide{inset-block:0;border-left:1px solid var(--rule);pointer-events:none}.bar{inset-block:6px;min-width:3px;background:var(--blue);border-radius:1px}.bar.unfixed{background:var(--red)}.bar.waiting{background:repeating-linear-gradient(90deg,#43524c 0 3px,transparent 3px 8px)}
.ticks .track{border:0}.ticks .track span{transform:translateX(-50%);font:12px var(--mono);white-space:nowrap}.mark{inset-block:3px;background:var(--ink);width:3px;transform:translateX(-50%)}.mark.restart{background:var(--blue);width:5px;border-radius:4px}.markers{display:flex;flex-wrap:wrap;gap:4px 18px;font-size:14px}.key{display:inline-block;width:4px;height:12px;background:var(--ink);margin-right:6px;vertical-align:middle}.key.restart{background:var(--blue);border-radius:4px}
.dark{background:var(--dark);color:var(--cream)}.dark .in{max-width:1280px;margin:auto;padding:clamp(34px,5vw,74px) clamp(20px,3.4vw,44px)}
.side{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:clamp(22px,4vw,60px)}.torn{width:100%;max-width:430px;height:auto}.tear{width:100%;height:34px;margin-bottom:-1px}
.tear.into-dark{background:var(--dark);fill:var(--paper)}.tear.into-paper{background:var(--paper);fill:var(--dark)}.score-table{overflow-x:auto}
.rows article{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:6px 28px;padding:18px 0;border-top:1px solid #667086}.rows article:first-child{border-top:0;padding-top:0}.rows small{color:#c0c4cf}.rows p{color:#e0ded4;white-space:pre-line}.rows a{color:#c7d3ff}
.solved details{border-top:1px solid var(--rule)}summary{cursor:pointer}summary.case{display:grid;grid-template-columns:110px minmax(0,1fr) minmax(0,200px) 22px;gap:14px;padding:17px clamp(20px,3.4vw,44px);list-style:none;align-items:baseline}summary.case::-webkit-details-marker{display:none}summary.case::after{content:"+";font-size:22px;line-height:1}details[open] summary.case::after{content:"−"}summary strong{font-size:20px;font-weight:550}
.case-facts{display:grid;grid-template-columns:minmax(5em,110px) minmax(0,1fr);gap:6px 14px;padding:0 clamp(20px,3.4vw,44px) 22px}.end{border-bottom:1px solid var(--rule)}.ft{padding-bottom:46px}.ft p+p{margin-top:6px}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(max-width:800px){.hd,.side,.ev .x,.rows article{grid-template-columns:minmax(0,1fr)}.hd>*+*,.ev .x>*+*{border-left:0;border-top:1px solid var(--rule)}.ticks .track span:nth-child(even):not(:last-child){display:none}.bi>li{grid-template-columns:1fr;gap:3px}.torn{max-width:260px}summary.case{grid-template-columns:minmax(0,1fr) 20px;gap:4px 14px}summary.case strong,summary.case span{grid-column:1}summary.case::after{grid-column:2;grid-row:1}}
@media(max-width:540px){.timeline li{grid-template-columns:minmax(0,1fr) auto;column-gap:8px;padding-inline:12px}.timeline .track{grid-column:1/-1;grid-row:2;height:22px}.timeline .short{text-align:right}.timeline .ticks{min-height:22px}.ticks .track span{font-size:10px}}
.sbar{display:grid;grid-template-columns:8.5em minmax(0,1fr);gap:6px 14px;margin-top:14px}.solved .sbar{padding:0 clamp(20px,3.4vw,44px) 22px}
@media(max-width:540px){.sbar{grid-template-columns:minmax(0,1fr);gap:0}.sbar dd+dt{margin-top:8px}}
@media print{*{print-color-adjust:exact;-webkit-print-color-adjust:exact}body{background:white;font-size:11pt}.x{border:0}.pad,.dark .in{padding:12pt}.mug svg{max-width:150pt}.tear{height:12pt}.rows article,.three li,.bi li,.timeline>li,summary{break-inside:avoid}details::details-content{content-visibility:visible;height:auto}h1,h2,h3{break-after:avoid}a{color:#14201c}}
`;

export function beetle(sign: string, label: string): string {
  return `<svg viewBox="0 0 480 480" role="img" aria-label="${label}">
<path d="M0 480V0h480v480z" fill="#2447f5"/><path d="M130 0h220l90 480H40z" fill="#4d69ff"/>
<g stroke="#14201c" stroke-width="15" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M105 290l-58-30-25 34M98 372l-62 14-10 46M375 290l58-30 25 34M382 372l62 14 10 46"/><path d="M188 98q-10-58-62-60M292 98q10-58 62-60"/></g><circle cx="122" cy="38" r="13" fill="#14201c"/><circle cx="358" cy="38" r="13" fill="#14201c"/>
<path d="M92 480V330q0-112 148-112t148 112v150z" fill="#ff5436"/><path d="M240 218q148 0 148 112v150h-70q20-160-78-262z" fill="#d93a20"/>
<ellipse cx="240" cy="168" rx="122" ry="96" fill="#26342e"/><path d="M128 146q40-74 112-74 46 0 80 28-90-14-192 46z" fill="#3d5148"/>
<ellipse cx="194" cy="172" rx="40" ry="46" fill="#fff"/><ellipse cx="286" cy="172" rx="40" ry="46" fill="#fff"/><circle cx="206" cy="186" r="22" fill="#14201c"/><circle cx="274" cy="186" r="22" fill="#14201c"/><circle cx="214" cy="177" r="8" fill="#fff"/><circle cx="282" cy="177" r="8" fill="#fff"/>
<path d="M150 116l62 16M330 116l-62 16" stroke="#14201c" stroke-width="13" stroke-linecap="round"/><path d="M216 240q24-18 48 0" stroke="#fff" stroke-width="8" fill="none" stroke-linecap="round"/>
<rect x="112" y="334" width="256" height="92" fill="#fff" stroke="#14201c" stroke-width="9"/><text x="240" y="395" text-anchor="middle" font-family="Geist Mono,monospace" font-weight="500" font-size="49" fill="#14201c">${sign}</text>
<path d="M98 366q4-26 30-22v58q-28 6-30-18zM382 366q-4-26-30-22v58q28 6 30-18z" fill="#26342e"/></svg>`;
}

export function tear(direction: "into-dark" | "into-paper"): string {
  const edge = Array.from({ length: 61 }, (_, i) => `L${i * 24} ${8 + i * 37 % 23}`).join("");
  return `<svg class="tear ${direction}" viewBox="0 0 1440 34" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0${edge}L1440 0z"/></svg>`;
}

export function coldLettering(): string {
  const cut = "0,130 55,119 105,128 158,112 212,117 267,105 310,112 365,101 411,106 471,92 523,102 582,91 635,94 700,85";
  return `<svg class="torn" viewBox="0 0 700 416" aria-hidden="true"><defs>
<clipPath id="art-top"><polygon points="0,0 700,0 ${cut.split(" ").reverse().join(" ")}"/></clipPath>
<clipPath id="art-bottom"><polygon points="0,220 700,220 ${cut.split(" ").reverse().join(" ")}"/></clipPath>
<filter id="art-tear" x="-6%" width="112%"><feTurbulence type="fractalNoise" baseFrequency=".035 .05" numOctaves="3" seed="4"/><feDisplacementMap in="SourceGraphic" scale="10" xChannelSelector="R" yChannelSelector="G"/></filter></defs>
${["COLD", "CASES"].map((word, i) => {
    const text = `<text x="18" y="174" fill="#ece9dc" font-family="League Spartan,Arial Black,sans-serif" font-size="192" font-weight="900" letter-spacing="-10" transform="skewX(-8) translate(24 0)">${word}</text>`;
    return `<g transform="translate(0 ${i * 196})" filter="url(#art-tear)"><g transform="translate(${i ? -9 : 9} -4)" clip-path="url(#art-top)">${text}</g><g transform="translate(${i ? 10 : -4} 5)" clip-path="url(#art-bottom)">${text}</g></g>`;
  }).join("")}</svg>`;
}
