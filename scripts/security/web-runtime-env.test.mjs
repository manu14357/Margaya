import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";

const root = resolve(import.meta.dirname, "../..");
// Uses the production standalone-web runtime, without networking or published ports.
// Pull this public image explicitly before running the test; never pull implicitly.
const image = "nginx:1.29.5-alpine";
const scenarios = [
  {
    name: "ordinary URLs",
    api: "https://api.example.test/api/",
    client: "https://app.example.test",
    key: "site-key",
  },
  {
    name: "literal punctuation, control characters, UTF-8, and placeholder-like data",
    api: 'https://api.example.test/a&b/$host/"quoted"/\\path/api#fragment',
    client:
      // biome-ignore lint/suspicious/noTemplateCurlyInString: Must remain literal hostile configuration data.
      "https://app.example.test/#'\"` ${globalThis.injected = true} & \\ \n\r\t\u0001\u001f Grüße 😀   ",
    key: 'MARGAYA_CLIENT_URL ";globalThis.injected=true;//',
  },
  { name: "unset public values", api: "", client: "", key: "" },
];

test("production runtime starts and serves configuration as its default non-root user", () => {
  const fixture = mkdtempSync(resolve(tmpdir(), "margaya-web-runtime-"));
  const runtimeImage = `margaya-web-runtime-test:${process.pid}`;
  const container = `margaya-web-runtime-test-${process.pid}`;
  const docker = (args, timeout = 30_000) => {
    const result = spawnSync("docker", args, { encoding: "utf8", timeout });
    assert.equal(result.status, 0, result.error?.message ?? result.stderr);
    return result.stdout;
  };
  try {
    mkdirSync(resolve(fixture, "dist/assets"), { recursive: true });
    mkdirSync(resolve(fixture, "apps/web"), { recursive: true });
    writeFileSync(resolve(fixture, "dist/index.html"), "runtime fixture");
    for (const asset of ["root.js", "assets/app.js"]) {
      writeFileSync(resolve(fixture, "dist", asset), '"MARGAYA_API_URL"');
    }
    for (const file of ["nginx.conf", "env.sh", "env.awk"]) {
      copyFileSync(
        resolve(root, "apps/web", file),
        resolve(fixture, "apps/web", file),
      );
    }
    // Exercise the real runtime stage, substituting only the frontend build.
    // A writable bind mount over the web root would hide image ownership bugs.
    const dockerfile = readFileSync(
      resolve(root, "apps/web/Dockerfile"),
      "utf8",
    );
    const runtime = dockerfile.match(/^FROM nginx:.* AS runtime\r?\n[\s\S]*/m);
    assert.ok(runtime, "standalone web runtime stage must exist");
    writeFileSync(
      resolve(fixture, "Dockerfile"),
      `FROM scratch AS builder\nCOPY dist /app/apps/web/dist\n${runtime[0]}`,
    );
    docker(["image", "inspect", image]);
    docker(["build", "--network=none", "-t", runtimeImage, fixture], 120_000);
    const output = docker([
      "run",
      "--rm",
      "--name",
      container,
      "--pull=never",
      "--network=none",
      "--env",
      "MARGAYA_API_URL=https://api.example.test/api",
      "--env",
      "MARGAYA_EXTENSION_ORIGINS=https://apps.example.test,https://bad.example.test/path,https://x.test;script-src",
      runtimeImage,
      "sh",
      "-eu",
      "-c",
      [
        'test "$(id -u)" = 1001',
        "/docker-entrypoint.sh nginx -t",
        "nginx > /tmp/nginx-output.log 2>&1",
        'test "$(wget -qO- http://127.0.0.1:5173/)" = "runtime fixture"',
        // Extension origins: the checked one joins frame-src, the rest don't.
        "wget -S -O /dev/null http://127.0.0.1:5173/ 2> /tmp/headers",
        "grep -q 'dailymotion.com https://apps.example.test; media-src' /tmp/headers",
        "! grep -qE 'bad.example.test|x.test;script-src' /tmp/headers || exit 1",
        "wget -qO- http://127.0.0.1:5173/root.js",
        "wget -qO- http://127.0.0.1:5173/assets/app.js",
        "wget -qO- http://127.0.0.1:5173/.well-known/oauth-protected-resource/api/mcp",
        "wget -qO- http://127.0.0.1:5173/.well-known/oauth-authorization-server/api",
        "nginx -s quit",
      ].join("; "),
    ]);
    const responses = output
      .trim()
      .split("\n")
      .slice(-4)
      .map((line) => JSON.parse(line));
    assert.equal(responses[0], "https://api.example.test/api");
    assert.equal(responses[1], "https://api.example.test/api");
    assert.equal(responses[2].resource, "https://api.example.test/api/mcp");
    assert.equal(responses[3].issuer, "https://api.example.test/api");
  } finally {
    spawnSync("docker", ["rm", "-f", container], { timeout: 30_000 });
    spawnSync("docker", ["image", "rm", runtimeImage], { timeout: 30_000 });
    rmSync(fixture, { recursive: true, force: true });
  }
});

for (const scenario of scenarios) {
  test(scenario.name, () => {
    const fixture = mkdtempSync(resolve(tmpdir(), "margaya-web-env-"));
    try {
      chmodSync(fixture, 0o777);
      const asset = resolve(fixture, "app with spaces\nand newline.js");
      writeFileSync(
        asset,
        'globalThis.config = {api:"MARGAYA_API_URL",client:\'MARGAYA_CLIENT_URL\',callback:`MARGAYA_CLIENT_URL/auth/sign-in`,key:`MARGAYA_TURNSTILE_SITE_KEY`,private:"MARGAYA_SERVER_SECRET"};\n',
      );
      copyFileSync(
        resolve(root, "apps/web/nginx.conf"),
        resolve(fixture, "server.conf"),
      );
      writeFileSync(
        resolve(fixture, "nginx.conf"),
        "pid /tmp/nginx.pid;\nerror_log /tmp/nginx-error.log;\nevents {}\nhttp { access_log off; client_body_temp_path /tmp/client; proxy_temp_path /tmp/proxy; fastcgi_temp_path /tmp/fastcgi; uwsgi_temp_path /tmp/uwsgi; scgi_temp_path /tmp/scgi; include /usr/share/nginx/html/server.conf; }\n",
      );
      const result = spawnSync(
        "docker",
        [
          "run",
          "--rm",
          "--pull=never",
          "--network=none",
          "--user=1001:1001",
          "--mount",
          `type=bind,source=${fixture},target=/usr/share/nginx/html`,
          "--mount",
          `type=bind,source=${resolve(root, "apps/web")},target=/renderer,readonly`,
          "--env",
          "MARGAYA_API_URL",
          "--env",
          "MARGAYA_CLIENT_URL",
          "--env",
          "MARGAYA_TURNSTILE_SITE_KEY",
          "--env",
          "MARGAYA_SERVER_SECRET",
          "--entrypoint",
          "sh",
          image,
          "-eu",
          "-c",
          "sh /renderer/env.sh; nginx -t -c /usr/share/nginx/html/nginx.conf; nginx -c /usr/share/nginx/html/nginx.conf; wget -qO /usr/share/nginx/html/resource-response.json http://127.0.0.1:5173/.well-known/oauth-protected-resource/api/mcp; wget -qO /usr/share/nginx/html/authorization-response.json http://127.0.0.1:5173/.well-known/oauth-authorization-server/api; nginx -s quit -c /usr/share/nginx/html/nginx.conf",
        ],
        {
          encoding: "utf8",
          timeout: 30_000,
          env: {
            ...process.env,
            MARGAYA_API_URL: scenario.api,
            MARGAYA_CLIENT_URL: scenario.client,
            MARGAYA_TURNSTILE_SITE_KEY: scenario.key,
            MARGAYA_SERVER_SECRET: "must-not-be-published",
          },
        },
      );
      assert.equal(result.status, 0, result.stderr);
      const source = readFileSync(asset, "utf8");
      const context = {};
      runInNewContext(source, context);
      assert.equal(context.config.api, scenario.api);
      assert.equal(context.config.client, scenario.client);
      assert.equal(context.config.callback, `${scenario.client}/auth/sign-in`);
      assert.equal(context.config.key, scenario.key);
      assert.equal(context.config.private, "MARGAYA_SERVER_SECRET");
      assert.equal(context.injected, undefined);
      assert.ok(!source.includes("must-not-be-published"));
      assert.ok(!result.stdout.includes("site-key"));
      const resource = JSON.parse(
        readFileSync(resolve(fixture, "resource-response.json"), "utf8"),
      );
      const authorization = JSON.parse(
        readFileSync(resolve(fixture, "authorization-response.json"), "utf8"),
      );
      if (!scenario.api) {
        assert.deepEqual(resource, {});
        assert.deepEqual(authorization, {});
      } else {
        const base = scenario.api
          .replace(/[?#].*$/, "")
          .replace(/\/*$/, "")
          .replace(/\/api$/, "");
        assert.equal(resource.resource, `${base}/api/mcp`);
        assert.deepEqual(resource.authorization_servers, [`${base}/api`]);
        assert.equal(authorization.issuer, `${base}/api`);
        assert.equal(
          authorization.registration_endpoint,
          `${base}/api/mcp/register`,
        );
      }
      assert.equal(
        readFileSync(resolve(fixture, "server.conf"), "utf8"),
        readFileSync(resolve(root, "apps/web/nginx.conf"), "utf8"),
      );
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
}
