import { mkdir, copyFile } from "node:fs/promises";
import sharp from "sharp";

await mkdir("dist/assets", { recursive: true });
for (const name of [
  "index.html",
  "favicon.svg",
  "legal.html",
  "style.css",
  "dashboard.css",
  "dashboard.js",
  "app.js",
  "convoys.js",
  "profiles.js",
  "europe.roads",
  "usa.roads",
  "map.js",
  "NorrFoodSetup.exe",
  "tracker.zip",
  "tracker-release.json",
]) {
  await copyFile("public/" + name, "dist/assets/" + name);
}
await sharp("public/road.jpg")
  .rotate()
  .resize({ width: 2400, withoutEnlargement: true })
  .jpeg({ quality: 88 })
  .toFile("dist/assets/road.jpg");
