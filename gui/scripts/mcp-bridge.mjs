import { createInterface } from "node:readline";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";

const [kind, target] = process.argv.slice(2);
const localEndpoint = /^http:\/\/127\.0\.0\.1:[0-9]+\/[A-Za-z0-9/_-]*$/;
if (!target || (kind !== "filesystem" && !(kind === "http" && localEndpoint.test(target)))) process.exit(2);

const client = new Client({ name: "mac-ai", version: "1.0.0" });
const validators = new Map();
const validator = new AjvJsonSchemaValidator();
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(payload) {
  process.stdout.write(JSON.stringify(payload) + "\n");
}
const transport = kind === "filesystem"
  ? new StdioClientTransport({
    command: process.execPath,
    args: [join(dirname(fileURLToPath(import.meta.url)), "../node_modules/@modelcontextprotocol/server-filesystem/dist/index.js"), target],
    env: { PATH: "/usr/bin:/bin", HOME: target },
    cwd: target,
    stderr: "ignore",
  })
  : new StreamableHTTPClientTransport(new URL(target), {
    fetch: (input, options) => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      const expected = new URL(target);
      if (url.origin !== expected.origin || url.pathname !== expected.pathname) throw new Error("Unexpected MCP endpoint");
      return fetch(input, { ...options, redirect: "error" });
    },
  });

client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
  validators.clear();
  send({ changed: true });
});

async function list() {
  const tools = new Map();
  const cursors = new Set();
  let cursor;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: 5000 });
    for (const tool of page.tools) {
      if (tools.has(tool.name) || tools.size >= 200) throw new Error("Invalid MCP tool catalog");
      tools.set(tool.name, tool);
    }
    cursor = page.nextCursor;
    if (cursor) {
      if (cursors.has(cursor) || cursors.size >= 32) throw new Error("Invalid MCP pagination");
      cursors.add(cursor);
    }
  } while (cursor);
  validators.clear();
  for (const tool of tools.values()) {
    try {
      validators.set(tool.name, validator.getValidator(tool.inputSchema));
    } catch {
      // Leave unsupported input schemas visible for administration.
    }
  }
  return [...tools.values()];
}

try {
  await client.connect(transport, { timeout: 5000 });
  send({ ready: true });
  for await (const line of lines) {
    let request;
    try {
      request = JSON.parse(line);
      let result;
      if (request.op === "list") {
        result = await list();
      } else if (request.op === "call") {
        const check = validators.get(request.name);
        if (!check || !check(request.args).valid) {
          send({ id: request.id, error: "INVALID_ARGUMENT" });
          continue;
        }
        result = await client.callTool({ name: request.name, arguments: request.args }, undefined, { timeout: 5000 });
      } else {
        throw new Error("Unknown MCP bridge operation");
      }
      const wire = JSON.stringify({ id: request.id, result });
      if (Buffer.byteLength(wire) > 512 * 1024) send({ id: request.id, error: "MCP_RESULT_LIMIT" });
      else process.stdout.write(wire + "\n");
    } catch {
      send({ id: request?.id, error: "MCP_REQUEST_FAILED" });
    }
  }
} finally {
  lines.close();
  await client.close();
}
