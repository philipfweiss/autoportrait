import { fileURLToPath } from "node:url";
import { build, defineConfig } from "vite";

// Build the same engine as a standalone script for saved HTML. The playground
// loads this chunk only when someone requests an HTML download.
const engineModule = "virtual:autoportrait-engine";
const engineEntry = fileURLToPath(new URL("../src/index.js", import.meta.url));

export default defineConfig({
  base: process.env.BASE_PATH || "/",
  server: { fs: { allow: [".."] } },
  plugins: [
    {
      name: "standalone-autoportrait",
      resolveId(id) {
        if (id === engineModule) return "\0" + id;
      },
      async load(id) {
        if (id !== "\0" + engineModule) return;
        const [{ output }] = await build({
          configFile: false,
          logLevel: "silent",
          build: {
            write: false,
            lib: { entry: engineEntry, name: "Autoportrait", formats: ["iife"] },
          },
        });
        const chunk = output.find((entry) => entry.type === "chunk");
        for (const file of chunk.moduleIds) this.addWatchFile(file);
        return `export default ${JSON.stringify(chunk.code)};`;
      },
    },
  ],
});
