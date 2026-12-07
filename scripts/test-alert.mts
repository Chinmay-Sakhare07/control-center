// Sends one test message to DISCORD_WEBHOOK_URL. Usage: npm run alert:test
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (!process.env.DISCORD_WEBHOOK_URL) {
  console.error("DISCORD_WEBHOOK_URL is not set");
  process.exit(1);
}

const { sendDiscord } = await import("../src/lib/alerts");
await sendDiscord({
  embeds: [
    {
      title: "🟢 Command Center is connected",
      description: "You'll get a message here when a service goes down, recovers, or a seed run fails.",
      color: 0x0aac23,
      footer: { text: "Command Center" },
      timestamp: new Date().toISOString(),
    },
  ],
});
console.log("Sent.");
