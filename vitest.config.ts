import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, ".next/**"],
    // Many suites boot PGlite and replay every migration lazily inside their first test.
    // That takes ~5s on a shared CI runner, so the 5s default flakes. 30s leaves headroom.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
