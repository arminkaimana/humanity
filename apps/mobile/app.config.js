// Build-time configuration on top of app.json. Notes in iCloud (HIP-0002 Section 6) need the iCloud container
// iCloud.org.humanmemoryprotocol.app registered on the project operator's Apple team, so the entitlement is added only
// when building with HUMANITY_ICLOUD=1. Without it the app builds as before and says iCloud is not set up in this
// build. Android needs nothing here: notes go with the phone's own Google backup.
module.exports = ({ config }) => {
  const plugins = [...(config.plugins ?? [])];
  if (process.env.HUMANITY_ICLOUD === "1") plugins.push(["react-native-cloud-storage", { iCloudContainerEnvironment: "Production" }]);
  return {
    ...config,
    plugins,
    extra: {
      ...(config.extra ?? {}),
      icloud: process.env.HUMANITY_ICLOUD === "1",
    },
  };
};
