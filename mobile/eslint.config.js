// "npm run lint": Expo's own rules for the phone app. The web's lint skips this folder.
const { defineConfig } = require("eslint/config");
const expo = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expo,
  { ignores: ["dist/*", ".expo/*"] },
  // run by Node (Metro and the tests), not on the phone
  { files: ["shared/**/*.js", "metro.config.js"], languageOptions: { globals: { __dirname: "readonly" } } },
]);
