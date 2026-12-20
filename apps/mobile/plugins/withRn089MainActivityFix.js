const { withMainActivity } = require("expo/config-plugins");

/**
 * React Native 0.89 removed DefaultNewArchitectureEntryPoint.fabricEnabled,
 * while Expo 58's prebuild template still references it in MainActivity.kt.
 * Strip the obsolete import and constructor argument cleanly during prebuild.
 */
module.exports = function withRn089MainActivityFix(config) {
  return withMainActivity(config, (cfg) => {
    let contents = cfg.modResults.contents;
    contents = contents.replace(
      /^import\s+com\.facebook\.react\.defaults\.DefaultNewArchitectureEntryPoint\.fabricEnabled\s*\r?\n/gm,
      "",
    );
    contents = contents.replace(
      /DefaultReactActivityDelegate\(\s*this\s*,\s*mainComponentName\s*,\s*fabricEnabled\s*,?\s*\)/g,
      "DefaultReactActivityDelegate(this, mainComponentName)",
    );
    contents = contents.replace(/,\s*fabricEnabled\b/g, "");
    cfg.modResults.contents = contents;
    return cfg;
  });
};
