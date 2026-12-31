const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = vm.createContext({URL});
context.window = context;
for (const file of ["lib/epixframe", "lib/epix-avatar", "lib/epix-files", "utils/SharedFiles"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../../js", file + ".js"), "utf8"), context);
}

module.exports = {SharedFiles: context.SharedFiles, EpixAvatar: context.EpixAvatar};
