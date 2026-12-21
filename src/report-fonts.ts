import { readFileSync } from "node:fs";

const faces = [
  ["Schibsted Grotesk", "schibsted-grotesk", "400 900"],
  ["Geist Mono", "geist-mono", "100 900"],
  ["League Spartan", "league-spartan", "100 900"],
  ["Pixelify Sans", "pixelify-sans", "400 700"],
  ["Silkscreen", "silkscreen-400", "400"],
  ["Silkscreen", "silkscreen-700", "700"],
] as const;

export function reportFonts(): string {
  return faces.map(([family, file, weight]) => {
    const bytes = readFileSync(new URL(`../assets/fonts/${file}.woff2`, import.meta.url));
    return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${bytes.toString("base64")}) format("woff2")}`;
  }).join("\n");
}
