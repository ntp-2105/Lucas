import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("native Node start serves health and rejects invalid chat without calling Gemini", async () => {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));

  const child = spawn(process.execPath, ["server.ts"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    // Blank injected key wins over optional local files. Never send a real chat.
    env: { ...process.env, PORT: String(port), NODE_ENV: "production", GEMINI_API_KEY: "" },
    stdio: "ignore",
  });
  let launchError: Error | undefined;
  child.on("error", error => { launchError = error; });
  try {
    const base = `http://127.0.0.1:${port}`;
    let health: Response | undefined;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (launchError) throw launchError;
      assert.equal(child.exitCode, null, "Native server exited before becoming healthy");
      try {
        health = await fetch(`${base}/api/health`);
        break;
      } catch {
        await new Promise(resolve => setTimeout(resolve, 50));
      }
    }
    assert.ok(health, "Server did not become healthy within 10 seconds");
    assert.equal(health.status, 200);
    const body = await health.json();
    assert.equal(body.ok, true);
    assert.equal(body.configured, false);
    const invalid = await fetch(`${base}/api/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: " " }),
    });
    assert.equal(invalid.status, 400);
    const missingKey = await fetch(`${base}/api/chat`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: "Offline config check" }),
    });
    assert.equal(missingKey.status, 403);
    assert.equal((await missingKey.json()).code, "CONFIG_ERROR");
  } finally {
    if (child.exitCode === null && !launchError) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
});
