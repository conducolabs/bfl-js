import { defineConfig } from "vitest/config";

export default defineConfig({
    test: {
        include: ["test/**/*.test.ts"],
        environment: "node",
        coverage: {
            provider: "v8",
            include: ["src/**/*.ts"],
            exclude: ["src/generated/**"],
            reporter: ["text", "html", "lcov"],
            thresholds: {
                lines: 95,
                functions: 95,
                statements: 95,
                branches: 90,
            },
        },
    },
});
