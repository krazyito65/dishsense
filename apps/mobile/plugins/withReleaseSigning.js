const { withAppBuildGradle } = require("expo/config-plugins");

const RELEASE_SIGNING_BLOCK = `
        release {
            def storeFilePath = System.getenv("DISHSENSE_UPLOAD_STORE_FILE")
            if (storeFilePath) {
                storeFile file(storeFilePath)
                storePassword System.getenv("DISHSENSE_UPLOAD_STORE_PASSWORD")
                keyAlias System.getenv("DISHSENSE_UPLOAD_KEY_ALIAS")
                keyPassword System.getenv("DISHSENSE_UPLOAD_KEY_PASSWORD")
            } else {
                storeFile file('debug.keystore')
                storePassword 'android'
                keyAlias 'androiddebugkey'
                keyPassword 'android'
            }
        }`;

/**
 * Configure Gradle release signing from CI/local environment variables so both
 * APKs and Google Play App Bundles (.aab) are signed with the persistent upload
 * keystore when present, falling back to debug.keystore for open-source forks.
 */
module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;

    if (!contents.includes("DISHSENSE_UPLOAD_STORE_FILE")) {
      const debugSigningRegex = /(signingConfigs\s*\{[\s\S]*?debug\s*\{[\s\S]*?\})/;
      if (debugSigningRegex.test(contents)) {
        contents = contents.replace(debugSigningRegex, `$1${RELEASE_SIGNING_BLOCK}`);
      }
    }

    const releaseBuildTypeRegex =
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/;
    if (releaseBuildTypeRegex.test(contents)) {
      contents = contents.replace(
        releaseBuildTypeRegex,
        "$1signingConfig signingConfigs.release",
      );
    }

    cfg.modResults.contents = contents;
    return cfg;
  });
};
