const { spawn } = require("node:child_process");

const nextBin = require.resolve("next/dist/bin/next");
const child = spawn(process.execPath, [nextBin, "dev", ...process.argv.slice(2)], {
  env: { ...process.env, NEXT_DIST_DIR: ".next-dev" },
  stdio: "inherit",
});

child.on("error", (error) => {
  process.stderr.write(`Could not start Next.js development server: ${error.message}\n`);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  process.exitCode = signal ? 1 : code ?? 1;
});
