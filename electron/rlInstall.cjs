// ── Localisation de l'installation de Rocket League ───────────────────────
// Le plus de launchers possible, chaque source étant indépendante et
// tolérante aux erreurs (fichier absent, format inattendu…) :
//   • Steam             : registre + steamapps/libraryfolders.vdf (ancien et nouveau format)
//   • Epic v1           : ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item
//                         + ProgramData\Epic\UnrealEngineLauncher\LauncherInstalled.dat
//   • Epic v2 (eglv2)   : %LOCALAPPDATA%\com.epicgames.eglv2\installations.jsonl
//   • Heroic / Legendary: installed.json
//   • Launch.log        : le jeu y écrit son dossier d'installation, quel que soit le launcher
//   • Chemins par défaut en dernier recours
// Module sans dépendance à Electron pour pouvoir être testé avec des fichiers factices.

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

// Identifiant Epic de Rocket League (AppName / artifactId)
const EPIC_APP_NAME = "Sugar";
const RL_NAME_RE = /rocket\s*league/i;

const readText = (p) => {
  try {
    return fs.readFileSync(p, "utf-8");
  } catch {
    return null;
  }
};

const readJson = (p) => {
  const txt = readText(p);
  if (txt == null) return null;
  try {
    return JSON.parse(txt.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
};

const isRocketLeague = (appName, displayName, dir) =>
  appName === EPIC_APP_NAME ||
  RL_NAME_RE.test(displayName ?? "") ||
  /[\\/]rocketleague[\\/]?$/i.test(dir ?? "");

// Lecture d'une valeur REG_SZ ; null si absente ou si reg.exe échoue
function regQuery(key, value) {
  try {
    const out = execFileSync("reg", ["query", key, "/v", value], {
      encoding: "utf-8",
      windowsHide: true,
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const m = out.match(new RegExp(`${value}\\s+REG_(?:EXPAND_)?SZ\\s+(.+)`, "i"));
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

// ── Steam ─────────────────────────────────────────────────────────────────
function steamRoots(ctx) {
  const roots = new Set();
  for (const r of ctx.steamRegistryPaths ?? []) if (r) roots.add(path.normalize(r));
  roots.add(path.join(ctx.programFilesX86, "Steam"));
  roots.add(path.join(ctx.programFiles, "Steam"));

  // Bibliothèques secondaires déclarées dans libraryfolders.vdf
  for (const root of [...roots]) {
    for (const vdfPath of [
      path.join(root, "steamapps", "libraryfolders.vdf"),
      path.join(root, "config", "libraryfolders.vdf"),
    ]) {
      const vdf = readText(vdfPath);
      if (!vdf) continue;
      // Format actuel : "path"  "D:\\SteamLibrary"
      for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/gi)) {
        roots.add(path.normalize(m[1].replace(/\\\\/g, "\\")));
      }
      // Ancien format (avant 2021) : "1"  "D:\\SteamLibrary"
      for (const m of vdf.matchAll(/"\d+"\s+"([A-Za-z]:\\\\[^"]*)"/g)) {
        roots.add(path.normalize(m[1].replace(/\\\\/g, "\\")));
      }
    }
  }
  return [...roots];
}

function steamDirs(ctx) {
  return steamRoots(ctx).map((root) => path.join(root, "steamapps", "common", "rocketleague"));
}

// ── Epic Games Launcher v1 ────────────────────────────────────────────────
function epicV1Dirs(ctx) {
  const dirs = [];

  const manifestsDir = path.join(
    ctx.programData, "Epic", "EpicGamesLauncher", "Data", "Manifests",
  );
  let files = [];
  try {
    files = fs.readdirSync(manifestsDir);
  } catch {
    /* Epic v1 absent */
  }
  for (const f of files) {
    if (!f.toLowerCase().endsWith(".item")) continue;
    const m = readJson(path.join(manifestsDir, f));
    if (m?.InstallLocation && isRocketLeague(m.AppName, m.DisplayName, m.InstallLocation)) {
      dirs.push(m.InstallLocation);
    }
  }

  const dat = readJson(
    path.join(ctx.programData, "Epic", "UnrealEngineLauncher", "LauncherInstalled.dat"),
  );
  for (const inst of dat?.InstallationList ?? []) {
    if (inst?.InstallLocation && isRocketLeague(inst.AppName, null, inst.InstallLocation)) {
      dirs.push(inst.InstallLocation);
    }
  }
  return dirs;
}

// ── Epic Games Launcher v2 (eglv2) ────────────────────────────────────────
function epicV2Dirs(ctx) {
  const txt = readText(path.join(ctx.localAppData, "com.epicgames.eglv2", "installations.jsonl"));
  if (!txt) return [];
  const dirs = [];
  for (const line of txt.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const inst = JSON.parse(line);
      if (inst?.dir && isRocketLeague(inst.artifactId, null, inst.dir)) dirs.push(inst.dir);
    } catch {
      /* ligne corrompue : ignorer */
    }
  }
  return dirs;
}

// ── Heroic Games Launcher / Legendary (Epic alternatif) ───────────────────
function legendaryDirs(ctx) {
  const dirs = [];
  for (const p of [
    path.join(ctx.appData, "heroic", "legendaryConfig", "legendary", "installed.json"),
    path.join(ctx.home, ".config", "legendary", "installed.json"),
  ]) {
    const installed = readJson(p);
    if (!installed || typeof installed !== "object") continue;
    for (const game of Object.values(installed)) {
      if (game?.install_path && isRocketLeague(game.app_name, game.title, game.install_path)) {
        dirs.push(game.install_path);
      }
    }
  }
  return dirs;
}

// ── Launch.log : "Init: Base directory: <install>\Binaries\Win64\" ────────
function launchLogDirs(ctx) {
  const log = readText(
    path.join(ctx.documents, "My Games", "Rocket League", "TAGame", "Logs", "Launch.log"),
  );
  const m = log?.match(/Base directory:\s*(.+?)[\\/]Binaries[\\/]Win64[\\/]?\s*$/im);
  return m ? [m[1].trim()] : [];
}

function defaultDirs(ctx) {
  return [
    path.join(ctx.programFiles, "Epic Games", "rocketleague"),
    path.join(ctx.programFilesX86, "Epic Games", "rocketleague"),
  ];
}

function defaultContext({ documents, home } = {}) {
  const env = process.env;
  home = home ?? env.USERPROFILE ?? require("os").homedir();
  return {
    home,
    documents: documents ?? path.join(home, "Documents"),
    appData: env.APPDATA ?? path.join(home, "AppData", "Roaming"),
    localAppData: env.LOCALAPPDATA ?? path.join(home, "AppData", "Local"),
    programData: env.ProgramData ?? "C:\\ProgramData",
    programFiles: env.ProgramFiles ?? "C:\\Program Files",
    programFilesX86: env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
    steamRegistryPaths: [
      regQuery("HKCU\\Software\\Valve\\Steam", "SteamPath"),
      regQuery("HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam", "InstallPath"),
      regQuery("HKLM\\SOFTWARE\\Valve\\Steam", "InstallPath"),
    ],
  };
}

const SOURCES = {
  steam: steamDirs,
  epicV1: epicV1Dirs,
  epicV2: epicV2Dirs,
  legendary: legendaryDirs,
  launchLog: launchLogDirs,
  default: defaultDirs,
};

// Tous les DefaultStatsAPI.ini existants, dédoublonnés, avec la source qui
// les a trouvés : [{ ini, source }]
function findStatsApiFiles(ctx = defaultContext()) {
  const found = new Map();
  for (const [source, fn] of Object.entries(SOURCES)) {
    let dirs = [];
    try {
      dirs = fn(ctx);
    } catch {
      /* une source en échec ne doit pas bloquer les autres */
    }
    for (const dir of dirs) {
      const ini = path.join(path.resolve(dir), "TAGame", "Config", "DefaultStatsAPI.ini");
      const key = ini.toLowerCase();
      if (found.has(key)) continue;
      try {
        if (fs.existsSync(ini)) found.set(key, { ini, source });
      } catch {
        /* chemin invalide */
      }
    }
  }
  return [...found.values()];
}

module.exports = { findStatsApiFiles, defaultContext };
