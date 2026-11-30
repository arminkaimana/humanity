import { useApp } from "./context";
import { Notice } from "./components";
import { isTestNetwork } from "../logic/relay";

/** States which network the app talks to; test networks are labeled on every screen that reads or publishes. */
export function NetworkBanner() {
  const { info, t } = useApp();
  if (info.state !== "ok") return null;
  const n = info.value.network;
  return <Notice kind={isTestNetwork(n) ? "warning" : "info"}>{t(isTestNetwork(n) ? "net.test" : "net.public", { network: n })}</Notice>;
}
