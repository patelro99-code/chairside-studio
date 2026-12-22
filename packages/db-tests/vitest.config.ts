import { defineConfig } from "vitest/config";

// Each file builds a whole database first, which is slow when every suite runs at once.
export default defineConfig({ test: { hookTimeout: 60_000, testTimeout: 30_000 } });
