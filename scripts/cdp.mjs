// Minimal WebView2 DevTools-protocol driver used to verify the running app.
// Usage:
//   node scripts/cdp.mjs targets
//   node scripts/cdp.mjs wait            -> wait until the app shell has booted
//   node scripts/cdp.mjs shot out.png
//   node scripts/cdp.mjs eval "document.title"
import { writeFileSync } from "node:fs";

const PORT = Number(process.env.CDP_PORT ?? 9222);
const BASE = `http://127.0.0.1:${PORT}`;

async function targets() {
  const response = await fetch(`${BASE}/json/list`);
  const list = await response.json();
  return list.filter((target) => target.type === "page");
}

async function pickTarget() {
  const pages = await targets();
  const app = pages.find((page) => page.url.includes("127.0.0.1:1420") || page.url.startsWith("tauri://"));
  return app ?? pages[0];
}

async function connect() {
  const target = await pickTarget();
  if (!target?.webSocketDebuggerUrl) {
    throw new Error("no debuggable page target found");
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const events = [];
  let nextId = 0;

  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    } else if (message.method) {
      events.push(message);
    }
  };

  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = (event) => reject(new Error(`websocket error: ${event.message ?? "unknown"}`));
  });

  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });

  return { send, close: () => socket.close(), url: target.url, events };
}

async function evaluate(send, expression, awaitPromise = false) {
  const response = await send("Runtime.evaluate", {
    expression,
    awaitPromise,
    returnByValue: true,
    userGesture: true,
  });
  if (response.error) throw new Error(JSON.stringify(response.error));
  const result = response.result?.result;
  if (response.result?.exceptionDetails) {
    throw new Error(JSON.stringify(response.result.exceptionDetails));
  }
  return result?.value;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const [command, ...rest] = process.argv.slice(2);

  if (command === "targets") {
    console.log(JSON.stringify(await targets(), null, 2));
    return;
  }

  const { send, close, url, events } = await connect();
  try {
    if (command === "wait") {
      const deadline = Date.now() + 120_000;
      for (;;) {
        const state = await evaluate(
          send,
          `(() => { const root = document.getElementById('root'); return { children: root ? root.children.length : 0, text: document.body.innerText.slice(0, 120) }; })()`,
        );
        if (state?.children > 0 && !state.text.includes("Starting ModFortress")) {
          console.log("ready:", JSON.stringify(state));
          return;
        }
        if (Date.now() > deadline) throw new Error(`app did not boot: ${JSON.stringify(state)}`);
        await sleep(700);
      }
    }

    if (command === "shot") {
      const out = rest[0] ?? "shot.png";
      const screenshot = await send("Page.captureScreenshot", { format: "png" });
      const data = screenshot.result?.data;
      if (!data) throw new Error(JSON.stringify(screenshot));
      writeFileSync(out, Buffer.from(data, "base64"));
      console.log(`wrote ${out} (${url})`);
      return;
    }

    if (command === "eval") {
      const expression = rest.join(" ");
      const value = await evaluate(send, expression, true);
      console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
      return;
    }

    if (command === "click") {
      const selector = rest.join(" ");
      const clicked = await evaluate(
        send,
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`,
      );
      console.log(clicked ? `clicked ${selector}` : `not found: ${selector}`);
      return;
    }

    if (command === "logs") {
      // Enable Runtime and print console entries for a few seconds.
      await send("Runtime.enable");
      await sleep(Number(rest[0] ?? 2500));
      console.log("collected (see DevTools console output below)");
      return;
    }

    if (command === "console") {
      await send("Runtime.enable");
      await send("Log.enable");
      await sleep(Number(rest[0] ?? 2500));
      const interesting = events.filter((event) =>
        ["Runtime.consoleAPICalled", "Runtime.exceptionThrown", "Log.entryAdded"].includes(event.method),
      );
      for (const event of interesting) {
        const payload = event.params;
        if (event.method === "Runtime.consoleAPICalled") {
          const text = payload.args.map((arg) => arg.value ?? arg.description ?? arg.type).join(" ");
          console.log(`[${payload.type}] ${text}`);
        } else if (event.method === "Log.entryAdded") {
          console.log(`[${payload.entry.level}] ${payload.entry.text}`);
        } else {
          console.log(`[exception] ${payload.exceptionDetails?.text} ${payload.exceptionDetails?.exception?.description ?? ""}`);
        }
      }
      if (interesting.length === 0) console.log("no console output");
      return;
    }

    throw new Error(`unknown command: ${command}`);
  } finally {
    close();
  }
}

main().catch((error) => {
  console.error("cdp error:", error.message);
  process.exit(1);
});
