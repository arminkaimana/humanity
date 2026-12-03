// Points the app at this module's Auto Backup rules (they include the personal database). Listed after
// expo-secure-store in app.json so that these rules, which keep secure storage out, are the ones used.
const { withAndroidManifest } = require("expo/config-plugins");

module.exports = function withHumanityBackup(config) {
  return withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application[0];
    app.$["android:allowBackup"] = "true";
    app.$["android:fullBackupContent"] = "@xml/humanity_backup_rules";
    app.$["android:dataExtractionRules"] = "@xml/humanity_data_extraction_rules";
    return c;
  });
};
