import { useI18n } from "../i18n";
import { config, network } from "../relay";
import { useLoad } from "../lib/useLoad";
import { CopyButton, Field, NetworkNotice } from "../components/common";

function Command({ text }: { text: string }) {
  return (
    <div className="command-block">
      <pre className="command">{text}</pre>
      <CopyButton value={text} />
    </div>
  );
}

export default function Keep() {
  const { t } = useI18n();
  const net = useLoad(() => network(), []);
  const name = net.state === "ok" ? net.value : "humanity";
  const relay = config.relay || (typeof location !== "undefined" ? location.origin : "https://relay.example.org");
  const repo = config.repositoryUrl ?? "https://github.com/arminkaimana/humanity";
  return (
    <section className="page narrow">
      <h1>{t("keep.title")}</h1>
      {net.state === "ok" && <NetworkNotice network={net.value} />}
      <p className="lead">{t("keep.lead")}</p>

      <h2>{t("keep.tool")}</h2>
      <p>{t("keep.toolBody")}</p>
      <Command
        text={`git clone ${repo}.git && cd humanity
pnpm install --frozen-lockfile
pnpm --filter @humanity/cli build
alias humanity="node $PWD/tools/humanity-cli/dist/humanity.mjs"`}
      />

      <h2 id="guardian">{t("keep.guardian")}</h2>
      <p>{t("keep.guardianBody")}</p>
      <Command
        text={`humanity node init --dir ./hmp2-guardian --network ${name} --mode guardian --peers ${relay}
humanity node start --config ./hmp2-guardian/node.json`}
      />
      <h3>{t("keep.partial")}</h3>
      <Command text={`humanity node init --dir ./hmp2-small --network ${name} --mode guardian --peers ${relay} --segments 4:3,11 --quota-mb 100`} />

      <h2 id="relay">{t("keep.relay")}</h2>
      <p>{t("keep.relayBody")}</p>
      <Command
        text={`humanity node init --dir ./hmp2-relay --network ${name} --mode relay --peers ${relay}
humanity node start --config ./hmp2-relay/node.json
humanity node announce --config ./hmp2-relay/node.json --endpoint https://YOUR-HOST --to ${relay}`}
      />

      <h2>{t("keep.export")}</h2>
      <p>{t("keep.exportBody")}</p>
      <Command
        text={`humanity node export --config ./hmp2-guardian/node.json --out ./hmp2-archive
python3 -I verifiers/python/hmp2_verify.py archive ./hmp2-archive`}
      />
      <p className="muted">{t("keep.soon")}</p>

      <h2 id="releases">{t("keep.releaseKeys")}</h2>
      <p>{t("keep.releaseKeysBody")}</p>
      <dl>
        <Field label="release@humanmemoryprotocol.org (Ed25519)" value="SHA256:xgiWYcdP5kgn6Hv1wu0b64joBe5qn5q6wMWrzq93rjQ" mono />
        <Field label="release-pq@humanmemoryprotocol.org (ML-DSA-44 + Ed25519)" value="SHA256:ueKxUtnLvWjkRsJ6nb4rndVH5RNPApPuiXZi5CGAgIs" mono />
      </dl>
    </section>
  );
}
