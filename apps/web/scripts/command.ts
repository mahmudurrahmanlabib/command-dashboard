/**
 * Command's admin CLI.
 *
 *   pnpm command hash-password   Prompt for a password and print a hash for command.yaml
 *   pnpm command check           Validate command.yaml without touching the database
 *   pnpm command apply           Apply command.yaml to the database now (the server also does this on start)
 */
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { hashPassword } from "better-auth/crypto";
import { createDb } from "@command/db";
import { applyConfig, findConfig, loadConfig } from "../src/lib/config";

async function promptHidden(question: string): Promise<string> {
  if (!stdin.isTTY) {
    // Piped input: read the first line.
    const rl = createInterface({ input: stdin });
    for await (const line of rl) return line;
    return "";
  }
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput.bind(rl);
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => write(s.startsWith(question) ? question : "");
    rl.question(question, (answer) => {
      rl.close();
      stdout.write("\n");
      resolve(answer);
    });
  });
}

async function main() {
  const [command] = process.argv.slice(2);
  switch (command) {
    case "hash-password": {
      const password = await promptHidden("Password: ");
      if (password.length < 10) throw new Error("Use at least 10 characters.");
      if (stdin.isTTY && (await promptHidden("Again: ")) !== password) throw new Error("The passwords don't match.");
      console.log(`\npassword_hash: "${await hashPassword(password)}"`);
      return;
    }
    case "check": {
      const { file, config } = loadConfig();
      console.log(`${file} is valid: ${config.users.length} users, ${config.organizations.length} organizations, ${config.connections.length} connections.`);
      return;
    }
    case "apply": {
      const url = process.env.DATABASE_URL;
      if (!url) throw new Error("DATABASE_URL is not set");
      const { db, pool } = createDb(url);
      try {
        const { file, result } = await applyConfig(db, findConfig());
        console.log(`Applied ${file}`);
        console.log(JSON.stringify({ users: result.users, organizations: result.organizations, memberships: result.memberships, connections: result.connections }, null, 2));
        for (const w of result.warnings) console.warn(`warning: ${w}`);
      } finally {
        await pool.end();
      }
      return;
    }
    default:
      console.log("Usage: pnpm command <hash-password | check | apply>");
      process.exitCode = command ? 1 : 0;
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
