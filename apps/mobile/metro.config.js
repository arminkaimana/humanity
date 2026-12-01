// Metro configuration for this pnpm workspace. The workspace packages are TypeScript sources whose relative imports
// use ".js" specifiers (NodeNext style); Metro is taught to resolve those to the ".ts" files.
const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");
const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, "node_modules"), path.resolve(workspaceRoot, "node_modules")];

const packagesDir = path.join(workspaceRoot, "packages") + path.sep;
const nodeCryptoShim = path.join(projectRoot, "src/platform/node-crypto-shim.js");
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const origin = fs_realpath(context.originModulePath);
  // tlock-js names Node's "crypto" in a fallback the app never takes (see the shim).
  if (moduleName === "crypto" && origin.includes(`${path.sep}tlock-js${path.sep}`)) return { type: "sourceFile", filePath: nodeCryptoShim };
  if (origin.startsWith(packagesDir) && moduleName.startsWith(".") && moduleName.endsWith(".js")) {
    try {
      return context.resolveRequest(context, moduleName.slice(0, -3) + ".ts", platform);
    } catch {
      // Fall through to the original specifier.
    }
  }
  return context.resolveRequest(context, moduleName, platform);
};

function fs_realpath(p) {
  try {
    return require("fs").realpathSync(p);
  } catch {
    return p;
  }
}

module.exports = config;
