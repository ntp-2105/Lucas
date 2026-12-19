import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import test from "node:test";

async function freePort() {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address !== "string");
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
  return address.port;
}

for (const mode of ["development", "production"]) {
  test(`${mode} serves frontend separately and proxies API requests`, async () => {
    const backendPort = await freePort();
    let frontendPort = await freePort();
    while (frontendPort === backendPort) frontendPort = await freePort();
    const child = spawn(process.execPath, ["server.ts"], {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      env: { ...process.env, NODE_ENV: mode, FRONTEND_PORT: String(frontendPort), BACKEND_PORT: String(backendPort), GEMINI_API_KEY: "" },
      stdio: "ignore",
    });
    const frontendChild = spawn(process.execPath, ["node_modules/vite/bin/vite.js", ...(mode === "production" ? ["preview"] : [])], {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      env: { ...process.env, NODE_ENV: mode, FRONTEND_PORT: String(frontendPort), BACKEND_PORT: String(backendPort), GEMINI_API_KEY: "" },
      stdio: "ignore",
    });
    try {
      const frontend = `http://127.0.0.1:${frontendPort}`;
      let ready = false;
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        assert.equal(child.exitCode, null, "Backend exited before frontend became ready");
        assert.equal(frontendChild.exitCode, null, "Frontend exited before becoming ready");
        try {
          const health = await fetch(`${frontend}/api/health`);
          assert.equal((await health.json()).configured, false);
          ready = true;
          break;
        } catch {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      }
      assert.ok(ready, "Frontend proxy did not become ready");
      assert.equal((await fetch(frontend)).status, 200);
      assert.equal((await fetch(`http://127.0.0.1:${backendPort}/api/health`)).status, 200);
      const invalid = await fetch(`${frontend}/api/chat`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: " " }),
      });
      assert.equal(invalid.status, 400);
      assert.equal((await invalid.json()).error, "Please enter a question for OptiBot.");
    } finally {
      for (const process of [frontendChild, child]) {
        if (process.exitCode === null) {
          const exited = once(process, "exit");
          process.kill();
          await exited;
        }
      }
    }
  });
}

test("native Node start serves health and rejects invalid chat without calling Gemini", async () => {
  const reservation = createServer();
  reservation.listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const address = reservation.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));

  let frontendPort = await freePort();
  while (frontendPort === port) frontendPort = await freePort();
  const child = spawn(process.execPath, ["server.ts"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    // Blank injected key wins over optional local files. Never send a real chat.
    env: { ...process.env, FRONTEND_PORT: String(frontendPort), BACKEND_PORT: String(port), NODE_ENV: "production", GEMINI_API_KEY: "" },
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
