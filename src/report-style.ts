const backdrop = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><g opacity=".16">
<circle cx="40" cy="50" r="16" fill="#f0b92e"/><path d="M200 30h40v40A40 40 0 0 1 200 30z" fill="#efe7d4"/>
<path d="M270 170l22 40h-44z" fill="#e8452c"/><path d="M60 230a26 26 0 0 1 52 0z" fill="#3b6fd8"/>
<rect x="150" y="140" width="22" height="22" fill="#e8452c"/><circle cx="161" cy="151" r="6" fill="#101114"/>
<circle cx="300" cy="300" r="5" fill="#efe7d4"/><rect x="10" y="150" width="30" height="30" fill="none" stroke="#efe7d4" stroke-width="2"/>
<circle cx="230" cy="270" r="10" fill="#f0b92e"/></g></svg>`;

export const reportStyle = `
:root{color-scheme:dark;--bg:#101114;--tile:#1b1d22;--ink:#efe7d4;--mut:#aaa69c;--red:#e8452c;--alert:#ff8b76;--yel:#f0b92e;--blu:#3b6fd8;--line:#2b2d33;
--body:"Schibsted Grotesk",system-ui,sans-serif;--head:"League Spartan",sans-serif;--mono:"Geist Mono",monospace;--pixel:"Silkscreen",monospace}
*{box-sizing:border-box;min-width:0}
body{margin:0;color:var(--ink);font:16px/1.5 var(--body);overflow-wrap:anywhere;
background:url("data:image/svg+xml,${encodeURIComponent(backdrop)}") 0 0/320px 320px,radial-gradient(ellipse at 20% 20%,#1c1a14,transparent 60%),var(--bg);background-attachment:fixed}
main{max-width:1280px;margin:auto;padding:48px 32px 64px}
h1{font:900 clamp(40px,4.6vw,66px)/.98 var(--head);letter-spacing:-.035em;margin:0 0 30px;text-wrap:balance;max-width:16ch}
h2{font:900 40px/1 var(--head);letter-spacing:-.03em;margin:0}
h3{font-size:16px;margin:0}code,pre{font-family:var(--mono)}figure,dd{margin:0}
a{color:var(--ink);text-decoration-color:var(--yel);text-decoration-thickness:2px;text-underline-offset:4px}summary{cursor:pointer}
:focus-visible{outline:3px solid var(--yel);outline-offset:3px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.lede{color:var(--mut);max-width:66ch;margin:10px 0 18px}.note{color:var(--mut);font-size:14px;margin-top:14px;max-width:80ch}
.grid,.tally,.case-list,.bi,.timeline{list-style:none;padding:0;margin:0}
.poster{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:56px;align-items:center;min-height:calc(100vh - 96px)}
.grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}.grid svg{display:block;width:100%;height:auto}
svg .tile-bg{fill:var(--tile)}svg .y{fill:var(--yel)}svg .b{fill:var(--blu)}svg .dim-blue{fill:#2a3550}svg .r{fill:var(--red)}svg .c{fill:var(--ink)}svg .o{fill:none;stroke:#787b85;stroke-width:3}
.side{display:grid;grid-template-columns:auto minmax(0,1fr);gap:28px;align-items:start;background:var(--bg);padding:20px}
.vert{writing-mode:vertical-rl;font:700 13px var(--pixel);letter-spacing:.3em;color:var(--mut);margin:0}
.kicker,.kick{font:700 16px var(--pixel);color:var(--yel);margin:0 0 12px;letter-spacing:.08em}.kick{font-size:14px}
.tally{max-width:440px}.tally li{display:grid;grid-template-columns:22px auto minmax(0,1fr) auto;gap:12px;align-items:center;padding:6px 0}
.m{width:22px;height:22px;display:block}.dots{border-bottom:2px dotted #646772;height:0}
.tally b{font:900 24px var(--head);min-width:2ch;text-align:right}
.tally .total{border-top:2px solid var(--ink);margin-top:8px;padding-top:12px;grid-template-columns:auto minmax(0,1fr) auto}.total b{color:var(--yel)}
.time,.intro{color:var(--mut);font-size:15px}.time{margin:18px 0 0}.intro{margin-top:24px}.intro p{margin:0}
.story,.night,.score,.supplement{margin-top:80px}.results{margin-top:72px}
.story{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(0,1fr);gap:48px;align-items:start}.story h2{text-wrap:balance;max-width:20ch}
.bi{display:grid;gap:6px;margin-top:22px}.bi li{display:grid;grid-template-columns:minmax(90px,150px) minmax(0,1fr) auto;gap:12px;align-items:center;font-size:14px}
.bl,.left{color:var(--mut)}.bl code{color:var(--ink)}.left{text-align:right;font-variant-numeric:tabular-nums}
.cells{display:grid;grid-template-columns:repeat(var(--columns),minmax(0,1fr));gap:3px}
.cell{display:block;aspect-ratio:1;border-radius:1px;background:var(--tile)}.cell.candidate{background:#2a3550}.cell.good{background:var(--ink);border-radius:50%}.cell.bug{background:var(--red)}
.cell.untestable{background:repeating-linear-gradient(45deg,#646772 0 2px,var(--tile) 2px 4px)}
.bkey{list-style:none;display:flex;flex-wrap:wrap;gap:6px 20px;padding:0;margin:14px 0 0;color:var(--mut);font-size:14px}.bkey li{display:flex;align-items:center;gap:8px}.bkey .cell{width:12px}
.test{margin-top:22px}.test p{margin:6px 0}.failure,pre{padding:14px 16px;background:#1a1512;border:1px solid #3a2a22;white-space:pre-wrap;overflow-wrap:anywhere}.failure{color:#ff9a86;font:14px/1.6 var(--mono)}
.facts{margin:0;border-top:2px solid var(--ink)}.facts div{display:grid;grid-template-columns:100px minmax(0,1fr);gap:12px;padding:12px 0;border-bottom:1px solid var(--line)}.facts dt{color:var(--mut);font-size:14px}
.case-list{margin-top:18px;border-top:2px solid var(--ink)}.case-list>li{border-bottom:1px solid var(--line)}
.case-list summary{display:grid;grid-template-columns:22px var(--case-id-width) minmax(0,1fr) 170px 170px;gap:16px;align-items:center;padding:12px 0;list-style:none}
.case-list summary::-webkit-details-marker{display:none}
.cid{font:13px var(--mono);color:var(--mut);white-space:nowrap;overflow-wrap:normal}.ttl{font-weight:500}.sc{font-size:14px;font-weight:600;color:var(--mut)}
.r-match .sc{color:var(--yel)}.r-more .sc{color:#8fb0ff}.r-wrong .sc,.r-gate .sc{color:var(--alert)}.r-wrong{background:linear-gradient(90deg,#2a1510,transparent 70%)}
.sbar{margin:0 0 16px 38px;display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px 14px;max-width:820px}.sbar div{display:grid;grid-template-columns:max-content minmax(0,1fr);grid-template-columns:subgrid;grid-column:1/-1;column-gap:14px}.sbar dt{font:700 12px var(--pixel);white-space:nowrap;color:var(--yel);padding-top:3px}.sbar dd{font-size:15px;color:#d9d2c0}
.case-notes{margin:0 0 16px 38px;color:var(--mut);font-size:14px}.case-notes p{margin:4px 0;white-space:pre-line}
.night{--id-col:var(--case-id-width);--status-col:170px;--chart-gap:10px;--tick-pad:24px}
.ticks{position:relative;height:25px;margin:20px calc(var(--status-col) + var(--chart-gap) + var(--tick-pad)) 6px calc(var(--id-col) + var(--chart-gap) + var(--tick-pad));border-bottom:1px solid var(--line)}
.tick{position:absolute;transform:translateX(-50%);font:400 13px "Pixelify Sans",monospace;color:var(--mut);white-space:nowrap}
.timeline li{display:grid;grid-template-columns:var(--id-col) minmax(0,1fr) var(--status-col);gap:var(--chart-gap);align-items:center;min-height:20px}.timeline .cid{font-size:12px}.short{color:var(--mut);font-size:12px}
.track{position:relative;height:100%;min-height:20px;margin-inline:var(--tick-pad)}.bar,.mark{position:absolute}.bar{inset-block:5px;border-radius:2px;min-width:2px}
.g-match,.g-fixed{background:var(--yel)}.g-more,.g-waiting,.g-disputed{background:var(--blu)}.g-wrong,.g-gate,.g-rejected,.g-error{background:var(--red)}.g-nocmp{background:var(--ink)}.g-thin,.g-unreproduced{background:#7a7d86}.g-refused,.g-refusal,.g-unknown{background:#646772}
.bar.waiting{background:repeating-linear-gradient(90deg,#646772 0 8px,var(--tile) 8px 12px)}
.mark{inset-block:0 9px;background:var(--alert);width:3px;transform:translateX(-50%)}.mark.restart{inset-block:9px 0}.mark.restart,.key.restart{background:#8fb0ff;border-radius:4px}
.markers{display:flex;flex-wrap:wrap;gap:4px 18px;padding:0;list-style:none}.key{display:inline-block;width:4px;height:12px;margin-right:6px;vertical-align:middle;background:var(--alert)}
.seal{border:2px solid var(--ink);padding:12px 16px;max-width:760px;margin:0 0 20px}.score-table{overflow-x:auto;margin-block:20px}.score-table:focus-visible{outline-offset:0}
table{width:100%;border-collapse:collapse;border-top:2px solid var(--ink);font-size:15px}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);vertical-align:top}th{font-size:13px;color:var(--mut)}th.cid,.guilty{white-space:nowrap}
.res{display:flex;align-items:center;gap:10px}.res .m{width:18px;height:18px;flex:none}
.score-table tbody tr:first-child>*{border-bottom:0;padding-bottom:2px}.score-details{color:var(--mut);font-size:13px;padding-top:0}.score-details ul{margin:4px 0 0;padding-left:20px;white-space:pre-line}.bad{color:var(--alert);font-weight:600}
footer{margin-top:56px;color:var(--mut);font-size:14px}footer p{margin:6px 0}
.vert,.kicker,.kick,.sbar dt,.tick{font-variant-ligatures:none;font-feature-settings:"liga" 0,"calt" 0}
@media(prefers-reduced-motion:no-preference){
 body{animation:drift 60s linear infinite}.grid li{animation:arrive .5s cubic-bezier(.2,.8,.2,1) both}.grid li:nth-child(5n+2){animation-delay:.07s}.grid li:nth-child(5n+3){animation-delay:.14s}.grid li:nth-child(5n+4){animation-delay:.21s}.grid li:nth-child(5n){animation-delay:.28s}
 .tally li{animation:tick .35s .6s steps(3) both}.tally li:nth-child(2){animation-delay:.72s}.tally li:nth-child(3){animation-delay:.84s}.tally li:nth-child(4){animation-delay:.96s}.tally li:nth-child(5){animation-delay:1.08s}.tally li:nth-child(6){animation-delay:1.2s}.tally li:nth-child(7){animation-delay:1.32s}.tally li:nth-child(8){animation-delay:1.44s}
}
@keyframes arrive{from{opacity:0;transform:scale(.6) rotate(-8deg)}}@keyframes tick{from{opacity:0}}@keyframes drift{to{background-position:320px 320px,0 0,0 0}}
@media(max-width:900px){
 .poster,.story{grid-template-columns:minmax(0,1fr);gap:32px}.poster{min-height:0}.bi li{grid-template-columns:1fr;gap:3px}.left{text-align:left}
 .case-list summary{grid-template-columns:22px minmax(0,1fr) 150px;gap:6px 12px}.ttl{grid-column:2/-1}.sc{grid-column:2}.pr{text-align:right}.sbar,.case-notes{margin-left:0}.sbar,.sbar div{grid-template-columns:minmax(0,1fr)}.sbar div{gap:2px}
 .night{--id-col:min(var(--case-id-width),45vw);--status-col:130px}.timeline .cid{white-space:normal;overflow-wrap:anywhere}.tick:nth-child(even){visibility:hidden}
}
@media(max-width:560px){
 main{padding:24px 16px 40px}.side{gap:12px}.tally li{grid-template-columns:22px minmax(0,auto) minmax(4px,1fr) auto;gap:7px}.story,.night,.score,.results,.supplement{margin-top:48px}.facts div{grid-template-columns:75px minmax(0,1fr)}
 .case-list summary{grid-template-columns:22px minmax(0,1fr)}.pr{grid-column:2;text-align:left}.cid,th.cid{white-space:normal}
 .night{--tick-pad:20px}.timeline li{grid-template-columns:minmax(0,1fr) 130px;gap:0 8px;padding-block:2px}.timeline .track{grid-column:1/-1;grid-row:2}.ticks{margin-inline:var(--tick-pad)}
 table{min-width:680px}
}
@media print{*{print-color-adjust:exact}body{background:var(--bg);animation:none}.poster{min-height:0}section,summary{break-inside:avoid}details::details-content{content-visibility:visible;height:auto}}
`;
