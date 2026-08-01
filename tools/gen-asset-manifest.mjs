#!/usr/bin/env node
// Generates assets/manifest.json and assets/fetch.log by resolving every shipped
// asset file to its provenance in the Dragon Asset Library
// (https://storage.googleapis.com/mithrandir-game-assets/index.json).
//
// Run: node tools/gen-asset-manifest.mjs
import { writeFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const INDEX_URL = "https://storage.googleapis.com/mithrandir-game-assets/index.json";
const ROOT = path.resolve(new URL("..", import.meta.url).pathname);

// Helper for GLB-format texture paths inside a pack.
const tex = (name) => `Models/GLB format/Textures/${name}`;

const SHIPPED = [
  // characters
  { local: "public/models/blocky-characters/character-a.glb", libId: "blocky-characters", libPath: "character-a.glb", gameId: "player0" },
  { local: "public/models/blocky-characters/character-b.glb", libId: "blocky-characters", libPath: "character-b.glb", gameId: "player1" },
  { local: "public/models/blocky-characters/character-c.glb", libId: "blocky-characters", libPath: "character-c.glb", gameId: "enemy-drone" },
  { local: "public/models/blocky-characters/character-d.glb", libId: "blocky-characters", libPath: "character-d.glb", gameId: "enemy-sentinel" },
  { local: "public/models/blocky-characters/character-e.glb", libId: "blocky-characters", libPath: "character-e.glb", gameId: "enemy-corruptor" },
  { local: "public/models/blocky-characters/Textures/texture-a.png", libId: "blocky-characters", libPath: tex("texture-a.png") },
  { local: "public/models/blocky-characters/Textures/texture-b.png", libId: "blocky-characters", libPath: tex("texture-b.png") },
  { local: "public/models/blocky-characters/Textures/texture-c.png", libId: "blocky-characters", libPath: tex("texture-c.png") },
  { local: "public/models/blocky-characters/Textures/texture-d.png", libId: "blocky-characters", libPath: tex("texture-d.png") },
  { local: "public/models/blocky-characters/Textures/texture-e.png", libId: "blocky-characters", libPath: tex("texture-e.png") },
  // space-kit
  { local: "public/models/space-kit/barrel.glb", libId: "space-kit", libPath: "barrel.glb", gameId: "barrel" },
  { local: "public/models/space-kit/rock.glb", libId: "space-kit", libPath: "rock.glb", gameId: "rock" },
  { local: "public/models/space-kit/meteor.glb", libId: "space-kit", libPath: "meteor.glb", gameId: "meteor" },
  { local: "public/models/space-kit/machine_barrel.glb", libId: "space-kit", libPath: "machine_barrel.glb", gameId: "machine" },
  { local: "public/models/space-kit/Textures/colormap.png", libId: "space-kit", derived: true, note: "GLB embedded texture; extracted during build pipeline" },
  // space-station-kit
  { local: "public/models/space-station-kit/container.glb", libId: "space-station-kit", libPath: "container.glb", gameId: "crate" },
  { local: "public/models/space-station-kit/Textures/colormap.png", libId: "space-station-kit", libPath: tex("colormap.png") },
  // modular-space-kit
  { local: "public/models/modular-space-kit/template-wall.glb", libId: "modular-space-kit", libPath: "template-wall.glb", gameId: "wall" },
  { local: "public/models/modular-space-kit/template-wall-half.glb", libId: "modular-space-kit", libPath: "template-wall-half.glb", gameId: "wall-half" },
  { local: "public/models/modular-space-kit/template-floor.glb", libId: "modular-space-kit", libPath: "template-floor.glb", gameId: "floor" },
  { local: "public/models/modular-space-kit/template-floor-big.glb", libId: "modular-space-kit", libPath: "template-floor-big.glb", gameId: "floor-big" },
  { local: "public/models/modular-space-kit/gate.glb", libId: "modular-space-kit", libPath: "gate.glb", gameId: "gate" },
  { local: "public/models/modular-space-kit/corridor.glb", libId: "modular-space-kit", libPath: "corridor.glb", gameId: "corridor" },
  { local: "public/models/modular-space-kit/Textures/colormap.png", libId: "modular-space-kit", libPath: tex("colormap.png") },
  // blaster-kit
  { local: "public/models/blaster-kit/blaster-a.glb", libId: "blaster-kit", libPath: "blaster-a.glb", gameId: "blaster" },
  { local: "public/models/blaster-kit/blaster-b.glb", libId: "blaster-kit", libPath: "blaster-b.glb", gameId: "blaster-enemy" },
  { local: "public/models/blaster-kit/bullet-foam.glb", libId: "blaster-kit", libPath: "bullet-foam.glb", gameId: "bullet" },
  { local: "public/models/blaster-kit/Textures/colormap.png", libId: "blaster-kit", libPath: tex("colormap.png") },
  // music (local .m4a are transcoded copies of library originals)
  { local: "public/assets/music/menu.m4a", libId: "menu-music", libPath: "awesomeness.wav", note: "transcoded to m4a for web" },
  { local: "public/assets/music/level1.m4a", libId: "battle-theme-a", libPath: "battleThemeA.mp3", note: "transcoded to m4a for web" },
  { local: "public/assets/music/level2.m4a", libId: "boss-battle-music", libPath: "Juhani Junkala - Epic Boss Battle [Seamlessly Looping].wav", note: "transcoded to m4a for web" },
  { local: "public/assets/music/level3.m4a", libId: "5-chiptunes-action", libPath: "5 Action Chiptunes By Juhani Junkala.zip", note: "track extracted from zip and transcoded to m4a for web" },
  { local: "public/assets/music/victory.m4a", libId: "winning-the-race", libPath: "S31-Winning the Race.ogg", note: "transcoded to m4a for web" },
  // sfx
  { local: "public/assets/sfx/shoot.ogg", libId: "sci-fi-sounds", libPath: "laserRetro_000.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/sfx/explode.ogg", libId: "sci-fi-sounds", libPath: "explosionCrunch_000.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/sfx/hit.ogg", libId: "sci-fi-sounds", libPath: "impactMetal_000.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/sfx/ui.ogg", libId: "interface-sounds", libPath: "confirmation_001.ogg", note: "renamed for game audio bus" },
  // vo
  { local: "public/assets/vo/go.ogg", libId: "voiceover-pack", libPath: "Female/go.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/level.ogg", libId: "voiceover-pack", libPath: "Female/level.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/mission_completed.ogg", libId: "voiceover-pack", libPath: "Female/mission_completed.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/congratulations.ogg", libId: "voiceover-pack", libPath: "Female/congratulations.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/ready.ogg", libId: "voiceover-pack", libPath: "Female/ready.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/war_call_for_backup.ogg", libId: "voiceover-pack", libPath: "Female/war_call_for_backup.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/objective_achieved.ogg", libId: "voiceover-pack", libPath: "Female/objective_achieved.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/mission_failed.ogg", libId: "voiceover-pack", libPath: "Female/mission_failed.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/war_hold.ogg", libId: "voiceover-pack", libPath: "Female/war_hold.ogg", note: "renamed for game audio bus" },
  { local: "public/assets/vo/war_look_out.ogg", libId: "voiceover-pack", libPath: "Female/war_look_out.ogg", note: "renamed for game audio bus" },
];

async function main() {
  const res = await fetch(INDEX_URL, { headers: { "Accept-Encoding": "gzip" } });
  const index = await res.json();
  const byId = new Map(index.assets.map((a) => [a.id, a]));

  const manifest = [];
  const logLines = [];
  let fetched = 0;
  for (const item of SHIPPED) {
    const localPath = path.join(ROOT, item.local);
    const exists = existsSync(localPath);
    const asset = byId.get(item.libId);
    if (!asset) throw new Error(`library asset not found: ${item.libId}`);

    let file = null;
    let sourceUrl = null;
    if (!item.derived) {
      file = asset.files.find((f) => f.url.endsWith("/" + item.libPath));
      if (!file) throw new Error(`path ${item.libPath} not found in asset ${item.libId}`);
      sourceUrl = file.url;
      fetched++;
    }

    const entry = {
      id: item.gameId || (item.libPath && item.libPath.split("/").pop()) || item.local.split("/").pop(),
      family: asset.family,
      category: asset.category,
      pack: item.libId,
      local: item.local,
      localExists: exists,
      source_url: sourceUrl,
      sourceSize: file?.size ?? undefined,
      sourceType: file?.type ?? "derived",
      license: asset.license,
      attribution: asset.attribution,
      note: item.note || undefined,
    };
    manifest.push(entry);
    if (sourceUrl) {
      logLines.push(`[${new Date().toISOString()}] FETCH ${sourceUrl} -> ${item.local} (${file.size} bytes, ${asset.license})`);
    } else {
      logLines.push(`[${new Date().toISOString()}] DERIVED ${item.local} (${item.note})`);
    }
  }

  await mkdir(path.join(ROOT, "assets"), { recursive: true });
  await writeFile(path.join(ROOT, "assets/manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const header = `# Asset fetch log — Dragon Asset Library (storage.googleapis.com/mithrandir-game-assets)
# Generated ${new Date().toISOString()} by tools/gen-asset-manifest.mjs
# Index: ${INDEX_URL}
# Total files: ${SHIPPED.length}  fetched: ${fetched}  derived: ${SHIPPED.length - fetched}
`;
  await writeFile(path.join(ROOT, "assets/fetch.log"), header + logLines.join("\n") + "\n");
  console.log(`Wrote assets/manifest.json (${SHIPPED.length} entries, ${fetched} fetched) and assets/fetch.log`);
}

main().catch((e) => { console.error(e); process.exit(1); });
