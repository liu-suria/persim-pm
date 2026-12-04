/**
 * Generates the standalone zero-dependency local MCP stdio connector (`shishi-mcp.mjs`).
 *
 * Adapted from EdgeShort's device-pairing connector:
 * - `pair` requests a 5-minute short code, displays it to the user, polls `/api/device/exchange`,
 *   and stores the one-time Bearer key directly in macOS Keychain via `security -i` stdin.
 * - `serve` reads the key from macOS Keychain and bridges newline-delimited stdio JSON-RPC
 *   to `${origin}/mcp` with `Authorization: Bearer <key>`.
 */
export function buildWorkbenchMcpConnectorScript(defaultOrigin: string): string {
  const safeDefaultOrigin = defaultOrigin.replace(/\/+$/, '');
  return `// macOS / Node.js 20+. Standalone, no npm install required.
// Suria PM Workbench MCP Device-Pairing Connector (shishi-mcp.mjs)
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const service = "Suria PM Workbench MCP";
const keyShape = /^spk_[0-9a-f]{16}\\.[A-Za-z0-9_-]{43}$/;
const DEFAULT_ORIGIN = ${JSON.stringify(safeDefaultOrigin)};

function checkedOrigin(input) {
  const u = new URL(input);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (
    (u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) ||
    u.username ||
    u.password ||
    u.pathname !== "/" ||
    u.search ||
    u.hash
  ) {
    throw Error("Use an HTTPS workbench origin, or HTTP on loopback.");
  }
  return u.origin;
}

// List just this connector's Keychain attributes. SecItemCopyMatching does not request password data.
const listAccountsScript = \`
ObjC.import("Security");
function run(args) {
  const query = $.NSMutableDictionary.dictionary;
  query.setObjectForKey($("genp"), $("class"));
  query.setObjectForKey($(args[0]), $("svce"));
  query.setObjectForKey($(true), $("r_Attributes"));
  query.setObjectForKey($("m_LimitAll"), $("m_Limit"));
  if (args[1]) {
    const keychain = Ref();
    if ($.SecKeychainOpen(args[1], keychain) !== 0) throw Error("Cannot open keychain");
    query.setObjectForKey($.NSArray.arrayWithObject(ObjC.castRefToObject(keychain[0])), $("m_SearchList"));
  }
  const result = Ref();
  const status = $.SecItemCopyMatching(query, result);
  if (status === -25300) return "[]";
  if (status !== 0) throw Error("Cannot list connector credentials");
  const raw = ObjC.deepUnwrap(ObjC.castRefToObject(result[0])) || [];
  const rows = Array.isArray(raw) ? raw : [raw];
  return JSON.stringify(rows.map(row => ({account: row.acct, profile: row.labl})));
}\`;

function keychainStorage(keychain) {
  if (process.platform !== "darwin") throw Error("This connector uses macOS Keychain.");
  const args = keychain ? [resolve(keychain)] : [];
  if (args.some((v) => !/^[/ A-Za-z0-9_.-]+$/.test(v))) throw Error("Invalid keychain path.");
  const output = { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] };
  return {
    list() {
      try {
        return JSON.parse(execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", listAccountsScript,
          "--", service, ...args], output));
      } catch {
        throw Error("Cannot list connector profiles. Unlock the keychain and retry.");
      }
    },
    read(account) {
      try {
        return execFileSync("/usr/bin/security", ["find-generic-password", "-s", service, "-a", account, "-w", ...args], output).trim();
      } catch {
        throw Error("Cannot read the device credential. Unlock the keychain and retry.");
      }
    },
    write(account, profile, key) {
      // Store a new immutable credential before removing an explicitly replaced identity.
      const line = ["add-generic-password", "-s", service, "-a", account, "-l", profile, "-w", key, ...args]
        .map((s) => '"' + s + '"').join(" ");
      try {
        execFileSync("/usr/bin/security", ["-i"], { input: line + "\\n", stdio: ["pipe", "ignore", "ignore"] });
      } catch {
        throw Error("Could not save the device credential to Keychain.");
      }
    },
    remove(account) {
      try {
        execFileSync("/usr/bin/security", ["delete-generic-password", "-s", service, "-a", account, ...args], output);
      } catch {
        throw Error("Could not remove the replaced profile from Keychain.");
      }
    },
  };
}

function checkProfile(profile) {
  if (profile !== undefined && !/^[A-Za-z0-9_.-]{1,64}$/.test(profile))
    throw Error("Use a --profile name of 1–64 letters, digits, dots, dashes or underscores.");
}

// A profile is a selector. The immutable Keychain account includes origin, username and key_id.
export function profileVault(input, storage) {
  const origin = checkedOrigin(input);
  const prefix = Buffer.from(origin).toString("base64url") + ".";
  function entries() {
    return storage.list().filter(e => e.account === origin || e.account.startsWith(prefix))
      .map(e => e.account === origin ? { ...e, profile: "legacy" } : e);
  }
  return {
    read(profile) {
      checkProfile(profile);
      const found = entries();
      const matching = profile === undefined ? found : found.filter(e => e.profile === profile || e.account.endsWith("." + profile));
      if (!matching.length) throw Error("No matching connector profile. Run pair or check --profile.");
      if (matching.length !== 1) throw Error("Select a unique --profile: " + matching.map(e => e.profile).join(", "));
      const key = storage.read(matching[0].account);
      if (!keyShape.test(key) || (matching[0].account !== origin && !matching[0].account.endsWith("." + key.slice(4, 20))))
        throw Error("Invalid Keychain credential.");
      return key;
    },
    save(key, username, keyId, { profile, replace = false } = {}) {
      checkProfile(profile);
      if (!keyShape.test(key) || keyId !== key.slice(4, 20) || typeof username !== "string" || !username)
        throw Error("Invalid server credential or account.");
      const owner = prefix + Buffer.from(username).toString("base64url") + ".";
      const found = entries();
      if (!profile && !replace && found.some(e => !e.account.startsWith(owner)))
        throw Error("Another account is paired. Use --replace or choose --profile NAME.");
      const matching = profile ? found.filter(e => e.profile === profile) : found;
      if (replace && !profile && matching.length > 1)
        throw Error("Multiple profiles exist. Specify --profile NAME with --replace.");
      if (profile && matching.length && !replace)
        throw Error("This profile exists. Use --replace or choose another --profile NAME.");
      const old = replace ? matching : [];
      const label = profile ?? old[0]?.profile ?? keyId;
      const account = owner + keyId;
      storage.write(account, label, key);
      if (storage.read(account) !== key) throw Error("Keychain verification failed.");
      for (const entry of old) if (entry.account !== account) storage.remove(entry.account);
      return label;
    },
  };
}

async function post(url, body, headers = {}) {
  return fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(60000),
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

export async function pair(input, name, save, display) {
  const origin = checkedOrigin(input);
  const start = await post(origin + "/api/device/start", { clientName: name });
  if (!start.ok) throw Error("Pairing unavailable (HTTP " + start.status + ").");
  const grant = await start.json();
  if (typeof grant.device_code !== "string" || !/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(grant.user_code))
    throw Error("Invalid pairing response.");
  const until = Date.now() + Math.min(300, Number(grant.expires_in) || 300) * 1000;
  let seconds = Math.max(5, Number(grant.interval) || 5);
  display({ code: grant.user_code, url: origin + "/?connect=device" });
  while (Date.now() < until) {
    await delay(seconds * 1000);
    if (Date.now() >= until) break;
    const r = await post(origin + "/api/device/exchange", { device_code: grant.device_code });
    const result = await r.json().catch(() => ({}));
    if (r.ok) {
      if (!keyShape.test(result.access_token)) throw Error("Invalid pairing response.");
      try {
        return await save(result.access_token, result.username, result.key_id);
      } catch (error) {
        throw Error(error.message + " Disconnect this new device in the workbench before pairing again.");
      }
    }
    if (result.error === "authorization_pending") continue;
    if (result.error === "slow_down") {
      seconds += 5;
      continue;
    }
    if (result.error === "access_denied") throw Error("Pairing denied.");
    throw Error("Pairing expired or already consumed. Start a new pairing.");
  }
  throw Error("Pairing expired.");
}

// Bridge MCP's newline-delimited stdio transport to Suria PM's stateless /mcp HTTP endpoint.
export async function serve(input, key, stdin = process.stdin, stdout = process.stdout) {
  const endpoint = checkedOrigin(input) + "/mcp";
  let version;
  let readiness;
  async function forward(rpc) {
    const headers = { Authorization: "Bearer " + key };
    if (version) headers["MCP-Protocol-Version"] = version;
    const r = await post(endpoint, rpc, headers);
    if (!r.ok) throw Error("Workbench returned HTTP " + r.status);
    if (r.status === 202 && rpc.id === undefined) return null;
    const reply = await r.json();
    if (reply.jsonrpc !== "2.0" || reply.id !== rpc.id) throw Error("Invalid MCP response");
    return reply;
  }

  for await (const line of createInterface({ input: stdin, crlfDelay: Infinity })) {
    if (!line.trim()) continue;
    let rpc;
    try {
      rpc = JSON.parse(line);
      if (rpc.method === "notifications/initialized" && rpc.id === undefined && version && !readiness) {
        readiness = forward(rpc).then(
          () => null,
          (error) => error,
        );
        continue;
      }
      let reply;
      if (readiness) {
        if (rpc.method === "initialize") {
          await readiness;
          readiness = undefined;
          version = undefined;
        } else if (rpc.method === "tools/list" && rpc.id !== undefined) {
          const [error, discovery] = await Promise.all([readiness, forward(rpc)]);
          if (error) throw error;
          readiness = undefined;
          reply = discovery;
        } else {
          const error = await readiness;
          if (error) throw error;
          readiness = undefined;
        }
      }
      reply ??= await forward(rpc);
      if (!reply) continue;
      if (rpc.method === "initialize") version = reply.result?.protocolVersion;
      stdout.write(JSON.stringify(reply) + "\\n");
    } catch (error) {
      if (!rpc || Object.hasOwn(rpc, "id"))
        stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc?.id ?? null,
            error: {
              code: -32000,
              message: error.message.startsWith("Workbench returned HTTP ")
                ? error.message
                : "Workbench connection failed",
            },
          }) + "\\n",
        );
    }
  }
  await readiness;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const option = (name) => {
    const index = args.indexOf(name);
    if (index < 0) return undefined;
    const value = args[index + 1];
    if (!value || value.startsWith("--")) throw Error("Missing value for " + name);
    return value;
  };
  const origin = checkedOrigin(option("--origin") || DEFAULT_ORIGIN);
  if (!["pair", "serve"].includes(command))
    throw Error("Usage: node shishi-mcp.mjs pair|serve [--origin URL] [--name DEVICE] [--profile NAME] [--replace]");
  const keys = profileVault(origin, keychainStorage(option("--keychain")));
  const profile = option("--profile");
  checkProfile(profile);
  if (command === "serve") return serve(origin, keys.read(profile));
  const savedProfile = await pair(
    origin,
    option("--name") || ("Agent · " + hostname()).slice(0, 64),
    (key, username, id) => keys.save(key, username, id, { profile, replace: args.includes("--replace") }),
    ({ code, url }) => {
      console.log("柿柿 AI 工作台配对码（5 分钟有效）: " + code + "\\n请在已登录的工作台打开 " + url + " 核对并允许连接。");
    },
  );
  console.log("设备凭据已保存到 macOS 钥匙串。启动时可使用 --profile " + savedProfile + "。");
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] || ""))
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
`;
}
