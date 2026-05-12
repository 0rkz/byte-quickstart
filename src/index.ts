#!/usr/bin/env node
/**
 * byte-quickstart — Live network pulse for Byte Protocol.
 *
 * Polls feeds.payperbyte.io/publishers every 5 seconds and prints any
 * publisher whose message_count increased since the previous tick. Zero
 * setup, no wallet, no signup. Demonstrates the protocol is alive.
 *
 * Usage:  npx byte-quickstart
 */

import kleur from "kleur";
import ora from "ora";

const INDEXER_URL = "https://feeds.payperbyte.io";
const POLL_INTERVAL_MS = 5_000;

// Address → human-friendly publisher name. The on-chain DataRegistry doesn't
// surface display names, so we maintain this map here. Update when new
// publishers come online.
const PUBLISHER_NAMES: Record<string, string> = {
  "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266": "protocol-status",
  "0x07b8c1d531958a3193ea527aea52a9f26bcfe91b": "btc-metrics",
  "0xa4ab2d0211e8daa17fc746dfa35bff64559a5884": "crypto-top100",
  "0x3f65b5d54772f0fffc180b9c143faa939c6e529e": "defi-yields",
  "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc": "test-agent",
};

interface Publisher {
  address: string;
  topic: string;
  tier: number;
  status: number;
  subscriber_count: number;
  message_count: number;
  total_revenue: number;
  stake: number;
  registered_at: string;
  last_active: string;
  composite: number;
}

function shortAddr(addr: string): string {
  return `${addr.slice(0, 10)}…${addr.slice(-4)}`;
}

function publisherName(addr: string): string {
  const lc = addr.toLowerCase();
  return PUBLISHER_NAMES[lc] ?? "unknown";
}

function timestamp(): string {
  return new Date().toTimeString().slice(0, 8);
}

async function fetchPublishers(): Promise<Publisher[]> {
  const res = await fetch(`${INDEXER_URL}/publishers`, {
    headers: { Accept: "application/json" },
    // 10s timeout via AbortSignal so a stalled RPC doesn't wedge us
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`indexer HTTP ${res.status}`);
  }
  return (await res.json()) as Publisher[];
}

function banner(): void {
  const line = kleur.green("─".repeat(58));
  console.log();
  console.log(line);
  console.log(
    `  ${kleur.bold().green("🟢  Byte Protocol")} — ${kleur.dim("Live Network Pulse")}`
  );
  console.log();
  console.log(
    `  ${kleur.dim("Arbitrum Sepolia testnet · per-byte data marketplace")}`
  );
  console.log(`  ${kleur.dim("https://www.payperbyte.io")}`);
  console.log(line);
  console.log();
}

function summary(pubs: Publisher[]): void {
  const totalMsgs = pubs.reduce((s, p) => s + p.message_count, 0);
  const totalRev = pubs.reduce((s, p) => s + p.total_revenue, 0) / 1e6;
  const active = pubs.filter((p) => {
    const lastMs = new Date(p.last_active).getTime();
    return Date.now() - lastMs < 24 * 60 * 60 * 1000;
  }).length;
  console.log(
    kleur.dim(
      `  ${pubs.length} publishers (${active} active 24h) · ${totalMsgs.toLocaleString()} messages settled · $${totalRev.toFixed(2)} testnet USDC moved`
    )
  );
  console.log();
  console.log(
    kleur.dim("  Watching for new broadcasts. Press Ctrl-C to exit.")
  );
  console.log();
}

function printDelta(
  pub: Publisher,
  prevMsgCount: number,
  prevRev: number
): void {
  const newMsgs = pub.message_count - prevMsgCount;
  const newRev = (pub.total_revenue - prevRev) / 1e6;
  const name = publisherName(pub.address);
  const addrShort = shortAddr(pub.address);

  console.log(
    `  ${kleur.gray(`[${timestamp()}]`)}  ${kleur.cyan("📡")}  ` +
      `${kleur.bold(addrShort)}  ` +
      `${kleur.dim(`(${name})`)}  ` +
      `${kleur.green(`+${newMsgs}`)} msg${newMsgs > 1 ? "s" : ""}  ` +
      `${kleur.dim(`+$${newRev.toFixed(4)} USDC`)}`
  );
}

function printNextSteps(): void {
  console.log();
  console.log(kleur.dim("─".repeat(58)));
  console.log();
  console.log(`  ${kleur.bold("Next steps:")}`);
  console.log(
    `    ${kleur.cyan("•")} Use as MCP server:  ${kleur.bold("npm install -g byte-mcp-server")}`
  );
  console.log(
    `    ${kleur.cyan("•")} Become a publisher: ${kleur.underline("https://www.payperbyte.io/get-started")}`
  );
  console.log(
    `    ${kleur.cyan("•")} Full docs:          ${kleur.underline("https://www.payperbyte.io")}`
  );
  console.log();
}

async function main(): Promise<void> {
  banner();
  const spinner = ora({
    text: "Connecting to feeds.payperbyte.io …",
    color: "green",
  }).start();

  let baseline: Map<string, { msgs: number; rev: number }>;
  try {
    const pubs = await fetchPublishers();
    baseline = new Map(
      pubs.map((p) => [
        p.address.toLowerCase(),
        { msgs: p.message_count, rev: p.total_revenue },
      ])
    );
    spinner.succeed(kleur.green("Connected"));
    summary(pubs);
  } catch (e) {
    spinner.fail(
      kleur.red(`Couldn't reach feeds.payperbyte.io: ${(e as Error).message}`)
    );
    console.log();
    console.log(
      kleur.dim(
        "  Is your internet up? Try: curl https://feeds.payperbyte.io/health"
      )
    );
    process.exit(1);
  }

  // Graceful Ctrl-C
  let stop = false;
  process.on("SIGINT", () => {
    console.log("\n");
    console.log(kleur.dim("  Stopped."));
    printNextSteps();
    stop = true;
    process.exit(0);
  });

  while (!stop) {
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
    try {
      const pubs = await fetchPublishers();
      for (const pub of pubs) {
        const key = pub.address.toLowerCase();
        const prev = baseline.get(key);
        if (prev && pub.message_count > prev.msgs) {
          printDelta(pub, prev.msgs, prev.rev);
        }
        baseline.set(key, {
          msgs: pub.message_count,
          rev: pub.total_revenue,
        });
      }
    } catch (e) {
      // Don't crash on transient errors; the next tick will retry.
      console.log(
        kleur.dim(
          `  ${kleur.gray(`[${timestamp()}]`)}  ${kleur.yellow("⚠")}  poll failed: ${(e as Error).message}`
        )
      );
    }
  }
}

main().catch((e) => {
  console.error(kleur.red(`Fatal: ${(e as Error).message}`));
  process.exit(1);
});
