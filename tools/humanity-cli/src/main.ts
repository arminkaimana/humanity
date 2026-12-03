/**
 * humanity — command-line tool for the Humanity Memory Protocol, version 2 (docs/specification/HMP-2.md).
 *
 * Exit codes: 0 success / valid; 1 verification failed; 2 usage or input error.
 */

import { CliError, readKeyFile, writeKeyFile } from "./files.js";

type Flags = Record<string, string | boolean>;

function parse(argv: string[]): { positional: string[]; flags: Flags } {
  const positional: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) flags[k] = argv[++i]!;
      else flags[k] = true;
    } else positional.push(a);
  }
  return { positional, flags };
}

const str = (f: Flags, k: string, fallback?: string): string => {
  const v = f[k];
  if (typeof v === "string") return v;
  if (fallback !== undefined) return fallback;
  throw new CliError(`Missing required option --${k}`);
};

const out = (v: unknown) => console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));

const HELP = `humanity — Humanity Memory Protocol tool

Memories (docs/specification/HMP-2.md): no accounts, no permission
  memory create --network NAME --out FILE (--content TEXT | --content-file FILE) [--key FILE | --save-key FILE]
       [--language en --category other --name NAME --identity pseudonym|self_declared_name
        --recipient next_generation|future_year|all_future_generations --year YYYY --country CC --region TEXT
        --note TEXT --authorship human|ai_assisted|undisclosed --difficulty 16 --prev ID --hold-hours 24]
                                                  Write and sign a memory; it stays on this device for the window
  event publish --file FILE --relay URL[,URL] [--now]   Send a held event to relays (after the window)
  event verify --file FILE [--network NAME]       Verify a signed event offline
  event retract --key FILE --network NAME --target ID --out FILE [--reason author_withdrawal --note TEXT]
  event rotate --key OLD --new-key NEW --network NAME --out FILE [--compromised-since TIME]
  node init --dir DIR --network NAME --mode relay|guardian [--peers URL,URL --segments BITS:SEG,SEG
       --quota-mb N --port P --host H --label TEXT --min-difficulty N --timestamps]
                                                  Prepare an HMP 2 Relay or Guardian
  node start --config node.json                   Run it (serve, sync from peers, timestamps, manifests)
  node sync --config node.json                    Copy new events from peers once
  node status --config node.json                  Counts, scope and timestamp commitments
  node manifest --config node.json [--label TEXT --submit-to URL]   Sign manifests of the copy
  node announce --config node.json --to URL[,URL] [--endpoint https://HOST --roles relay,guardian --label T --region T --withdraw]
  node export --config node.json --out DIR        Write an HMP 2 archive and verify it
  node import --config node.json --dir DIR        Add the valid events of an archive
  node timestamp --config node.json               Commit to new events and submit/upgrade proofs
  archive verify --dir DIR                        Verify an HMP 2 archive directory offline
Keys
  key generate --out FILE [--label TEXT]          Create an Ed25519 key file (mode 0600)
  key show-public --key FILE                      Print the public key and key id

Guide: docs/operations/HMP2_NODE.md. Exit codes: 0 valid, 1 verification failure, 2 usage or input error.`;

async function main(argv: string[]): Promise<number> {
  const { positional, flags } = parse(argv);
  const [cmd, sub] = positional;
  switch (cmd) {
    case "memory":
    case "event":
    case "node":
    case "archive": {
      const { runHmp2Command } = await import("./node2-commands.js");
      return runHmp2Command(cmd, sub, flags, positional);
    }
    case undefined:
    case "help":
    case "--help":
      out(HELP);
      return 0;
    case "key": {
      if (sub === "generate") {
        const k = writeKeyFile(str(flags, "out"), str(flags, "label", "humanity key"));
        out({ key_id: k.keyId, public_key: k.publicKey, file: str(flags, "out") });
        return 0;
      }
      if (sub === "show-public") {
        const k = readKeyFile(str(flags, "key"));
        out({ key_id: k.keyId, public_key: k.publicKey });
        return 0;
      }
      break;
    }
  }
  throw new CliError(`Unknown command. Run "humanity help".`);
}

main(process.argv.slice(2)).then(
  (code) => {
    if (typeof code === "number") process.exitCode = code;
  },
  (error) => {
    console.error(error instanceof CliError ? `error: ${error.message}` : `error: ${(error as Error).stack ?? error}`);
    process.exitCode = error instanceof CliError ? error.exitCode : 2;
  },
);
