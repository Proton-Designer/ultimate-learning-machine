// The web marks its server code with `import "server-only"` and `"use server"`. Expo refuses to bundle a file with the first, and turns a file with the
// second into calls to a server. In the web files the phone may import (rules.js) they run on the phone with the person's own client, so both lines are
// taken out before Expo's own transform; line numbers stay. The phone's own files are left alone.
const path = require("path");
const upstream = require(require.resolve("@expo/metro-config/babel-transformer", { paths: [require.resolve("expo/package.json")] }));

const { isWebFile } = require("./rules");

const SERVER_LINES = /^(?:import\s+["']server-only["']|["']use server["']);?[ \t]*$/gm;
const forPhone = (file, src) => (isWebFile(file) ? src.replace(SERVER_LINES, "") : src);

module.exports = {
  ...upstream,
  forPhone,
  transform: (args) => upstream.transform({ ...args, src: forPhone(path.resolve(args.options.projectRoot, args.filename), args.src) }),
};
