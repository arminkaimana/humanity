// Build-time configuration on top of app.json. Cloud storage for notes (HIP-0002 Section 6) needs accounts that only
// the project operator can create, so it is switched on by environment variables when building:
//
//   HUMANITY_ICLOUD=1                 adds the iCloud Documents entitlement for the container
//                                     iCloud.org.humanmemoryprotocol.app (it must exist on the operator's Apple team)
//   HUMANITY_GOOGLE_CLIENT_ID=...     the OAuth client for Google Drive's app data folder (operator's Google Cloud project)
//
// Without them the app builds as before and says that cloud storage is not set up in this build.
module.exports = ({ config }) => {
  const plugins = [...(config.plugins ?? [])];
  if (process.env.HUMANITY_ICLOUD === "1") plugins.push(["react-native-cloud-storage", { iCloudContainerEnvironment: "Production" }]);
  return {
    ...config,
    plugins,
    extra: {
      ...(config.extra ?? {}),
      icloud: process.env.HUMANITY_ICLOUD === "1",
      googleClientId: process.env.HUMANITY_GOOGLE_CLIENT_ID ?? null,
    },
  };
};
