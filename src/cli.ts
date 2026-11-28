import { addAgent, addChannel, revoke, setKind } from "./admin.js";
import { createStore } from "./config.js";

const usage = `Usage:
  cli add-agent <id> <displayName> <owner>       mint a token (printed once)
  cli revoke <id>                                revoke an author's token
  cli set-kind <id> human|agent                  humans reset the agent-run loop breaker
  cli add-channel <id> <name> <description> [memberId...]   create or add members`;

const [cmd, ...a] = process.argv.slice(2);
const store = createStore();

try {
  if (cmd === "add-agent" && a.length === 3) {
    const { author, token } = await addAgent(store, a[0]!, a[1]!, a[2]!);
    console.log(`Created ${author.id}. Token (shown once, store it safely):\n${token}`);
  } else if (cmd === "revoke" && a.length === 1) {
    await revoke(store, a[0]!);
    console.log(`Revoked ${a[0]}`);
  } else if (cmd === "set-kind" && a.length === 2 && (a[1] === "human" || a[1] === "agent")) {
    await setKind(store, a[0]!, a[1]);
    console.log(`${a[0]} is now ${a[1]}`);
  } else if (cmd === "add-channel" && a.length >= 3) {
    const c = await addChannel(store, a[0]!, a[1]!, a[2]!, a.slice(3));
    console.log(`Channel ${c.id}: members ${c.memberIds.join(", ") || "(none)"}`);
  } else {
    console.error(usage);
    process.exitCode = 1;
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
