import { cp, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

export async function bundleMcp(gui, target) {
  gui = path.resolve(gui);
  target = path.resolve(target);
  const placed = new Set();

  async function install(name, parent, optional = false) {
    let directory = parent;
    let location;
    let manifest;
    while (directory === gui || directory.startsWith(gui + path.sep)) {
      location = path.join(directory, "node_modules", name);
      try {
        manifest = JSON.parse(await readFile(path.join(location, "package.json"), "utf8"));
        break;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        directory = path.dirname(directory);
      }
    }
    if (!manifest) {
      if (!optional) throw new Error(`MCP dependency unavailable: ${name}`);
      return;
    }
    if (placed.has(location)) return;
    placed.add(location);
    const destination = path.join(target, path.relative(gui, location));
    await mkdir(path.dirname(destination), { recursive: true });
    await cp(location, destination, { recursive: true, dereference: true,
      filter: (file) => file === location || path.basename(file) !== "node_modules" });
    const optionalDependencies = manifest.optionalDependencies ?? {};
    const dependencies = { ...manifest.peerDependencies, ...manifest.dependencies, ...optionalDependencies };
    for (const dependency of Object.keys(dependencies)) {
      await install(dependency, location, Object.hasOwn(optionalDependencies, dependency)
        || manifest.peerDependenciesMeta?.[dependency]?.optional === true);
    }
  }

  await mkdir(path.join(target, "scripts"), { recursive: true });
  await cp(path.join(gui, "scripts/mcp-bridge.mjs"), path.join(target, "scripts/mcp-bridge.mjs"));
  await install("@modelcontextprotocol/server-filesystem", gui);
  await install("@modelcontextprotocol/sdk", gui);
}
