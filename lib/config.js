import { readFileSync, writeFileSync, existsSync, mkdirSync } from "fs";
import { dirname } from "path";

export function loadConfig(configPath) {
  if (!existsSync(configPath)) {
    throw new Error(`Конфиг не найден: ${configPath}\nЗапусти: node cli.js setup`);
  }
  return JSON.parse(readFileSync(configPath, "utf-8"));
}

export function saveConfig(configPath, cfg) {
  mkdirSync(dirname(configPath), { recursive: true });
  writeFileSync(configPath, JSON.stringify(cfg, null, 2));
}

export function resolveChild(cfg, name) {
  const n = name.toLowerCase().trim();
  for (const [key, child] of Object.entries(cfg.children)) {
    if (key === n || (child.aliases || []).some((a) => a.toLowerCase() === n)) {
      return [key, child];
    }
  }
  const available = Object.values(cfg.children)
    .map((c) => `  ${c.display_name} (${(c.aliases || []).join(", ")})`)
    .join("\n");
  throw new Error(`Ребёнок '${name}' не найден. Доступные:\n${available}`);
}

export function getTokenSource(cfg, childKey) {
  const child = cfg.children[childKey];
  const parentKey = child.parent || null;
  const source = parentKey ? cfg.children[parentKey] : child;
  if (!source || !source.token || source.token === "USE_PARENT") {
    throw new Error(`Токен не задан для ${child.display_name}. Сначала: node cli.js login <имя>`);
  }
  return { sourceKey: parentKey || childKey, source };
}
