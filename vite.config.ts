import { defineConfig } from "vitest/config";

export default defineConfig({
  build: {
    lib: {
      entry: "src/index.ts",
      name: "AgentIsland",
      formats: ["es", "umd"],
      fileName: (format) => (format === "es" ? "agent-island.js" : "agent-island.umd.cjs"),
      cssFileName: "agent-island",
    },
    sourcemap: true,
    target: "es2022",
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./tests/setup.ts"],
    restoreMocks: true,
  },
});
