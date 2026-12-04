// Lets the phone app import the web's pure and client-taking modules from ../lib (shared/rules.js says which and how).
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const { MOBILE, REPO, mapImport } = require("./shared/rules");

const config = getDefaultConfig(MOBILE);
config.watchFolders = [...(config.watchFolders ?? []), ...["lib", "app", "components"].map((dir) => path.join(REPO, dir))];
config.transformer.babelTransformerPath = require.resolve("./shared/transformer");
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const mapped = mapImport(moduleName, context.originModulePath);
  if (!mapped) return context.resolveRequest(context, moduleName, platform);
  return context.resolveRequest({ ...context, originModulePath: mapped.from }, mapped.name, platform);
};

module.exports = config;
