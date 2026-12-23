const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Run the shipped frame against an isolated parent window. Tests control
// time and dbQuery responses while all watch scheduling is real.
module.exports = function installFrame(context, now = () => Date.now()) {
  const messages = [], visibility = new Set();
  const bridge = {
    parent: { postMessage() {} },
    location: new URL("http://post.content.epix/index.html?wrapper_nonce=test"),
    addEventListener(name, fn) { if (name === "message") messages.push(fn); },
    document: {
      hidden: false,
      addEventListener(name, fn) { if (name === "visibilitychange") visibility.add(fn); },
      removeEventListener(name, fn) { if (name === "visibilitychange") visibility.delete(fn); }
    },
    setTimeout: context.setTimeout, clearTimeout: context.clearTimeout,
    Date: class extends Date { static now() { return now(); } },
    console, URL
  };
  bridge.window = bridge;
  bridge.document.location = bridge.location;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../../js/lib/epixframe.js"), "utf8"), bridge);
  class Frame extends bridge.EpixFrame {
    log() {}
    watchDbQuery(query, params, onRows, options) {
      return super.watchDbQuery(query, params, onRows, {...options, timeout: 0});
    }
  }
  context.Page = Object.assign(new Frame(), context.Page);
  function send(cmd, params) {
    for (const listener of messages) listener({data: {cmd, params}, source: bridge.parent, origin: "http://post.epix"});
  }
  return {
    send,
    change(event = ["file_done", "data/users/alice.epix/posts.json"], address = "epix1hub") {
      send("setSiteInfo", {address, event});
    },
    visible(show) {
      bridge.document.hidden = !show;
      for (const listener of visibility) listener();
    },
    get active() { return visibility.size; }
  };
};
