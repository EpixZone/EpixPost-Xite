// Optional full browser regression. The wrapper, signing, transfers and
// announcements below are simulated in memory. Each browser context runs the
// actual app and queries only its own SQLite index. No live node is contacted.
const { chromium, firefox } = require("playwright");
const path = require("node:path");
process.chdir(path.join(__dirname, ".."));
const assert = require("node:assert/strict");
const signedRecord = require("./helpers/signed-record.cjs");
const fs = require("fs"),
  { DatabaseSync } = require("node:sqlite");
const read = (file) => JSON.parse(fs.readFileSync(file));
const manifest = read("content.json"),
  schema = read("dbschema.json"),
  settings = manifest.settings;
const source = Object.keys(settings.default_hubs)[0],
  target = "epix1searchd8hcnyfacvklmszzxwx9ptnf5rde04xf";
// Start with the older featured hub's starter so setup has to supply
// the missing feed descriptions and per-author record merge rules.
const starter = read("hub-xite/content.json-default"),
  users = read("hub-xite/data-default/users/content-default.json");
delete starter.feeds;
for (const r of ["permissions", "permission_rules"]) delete users.user_contents[r][".*"].merge_files;
const network = new Map(),
  errors = [],
  clients = [],
  origin = "http://127.0.0.1:18918/";
let serial = 400;
network.set(source + "/content.json", {
  ...starter,
  address: source,
  inner_path: "content.json",
  admin_xid: "first.epix",
});
for (const name of ["alice", "bob", "cara"]) {
  network.set(source + "/data/users/" + name + ".epix/data.json", {
    hub: source,
    user_name: name,
    follow: [],
    comment: [],
    post_like: {},
    next_follow_id: 1,
  });
  network.set(source + "/data/users/" + name + ".epix/content.json", { user: name });
}
function query(files, p) {
  let [sql, params = {}] = Array.isArray(p) ? p : [p];
  // Rebuild the small, local view from this client's files. The app sends
  // the actual SQL with the node's WHERE ? shorthand for arrays.
  const db = new DatabaseSync(":memory:");
  db.exec(
    "create table json (json_id INTEGER PRIMARY KEY, site TEXT, directory TEXT, file_name TEXT, cert_user_id TEXT, cert_auth_type TEXT, user_name TEXT, hub TEXT, avatar TEXT, intro TEXT)",
  );
  for (const [name, { cols }] of Object.entries(schema.tables))
    db.exec("create table " + name + " (" + cols.map((c) => c.join(" ")).join(",") + ")");
  let id = 0;
  for (const [file, profile] of files) {
    const match = file.match(/^([^/]+)\/(data\/users\/([^/]+))\/data.json$/);
    if (!match) continue;
    const [, site, directory, who] = match;
    const name = who.replace(/\.epix$/, "");
    db.prepare("insert into json values (?,?,?,?,?,?,?,?,?,?)").run(
      ++id,
      site,
      directory,
      "data.json",
      name + "@xid.epix",
      "xid",
      name,
      profile.hub,
      null,
      null,
    );
    const folder = site + "/" + directory + "/";
    for (const [table, entries] of Object.entries({
      hub_announce: profile.hub_announce,
      post: files.get(folder + "posts.json")?.post,
      comment: files.get(folder + "comments.json")?.post,
    })) {
      const cols = schema.tables[table].cols.map((c) => c[0]);
      for (const row of entries || [])
        db.prepare("insert into " + table + " values (" + cols.map(() => "?").join(",") + ")").run(
          ...cols.map((c) => (c === "json_id" ? id : (row[c] ?? null))),
        );
    }
  }
  try {
    if (sql.includes("WHERE ?")) {
      let args = [];
      let clause = Object.entries(params)
        .map(([k, v]) => {
          assert.match(k, /^\w+$/);
          args.push(...v);
          return k + " IN (" + v.map(() => "?").join(",") + ")";
        })
        .join(" AND ");
      return db.prepare(sql.replace("WHERE ?", "WHERE " + clause)).all(...args);
    }
    const stmt = db.prepare(sql);
    return stmt.all(params || {});
  } finally {
    db.close();
  }
}
// Serialized into the outer page. EpixFrame talks to it by postMessage.
function wrapper() {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-forms allow-popups allow-modals allow-top-navigation");
  Object.assign(frame.style, { width: "100%", height: "100%", border: 0, display: "block" });
  document.body.style.cssText = "height:100vh;margin:0";
  window.send = (data) => frame.contentWindow.postMessage(data, "*");
  window.addEventListener("message", async (e) => {
    if (e.source !== frame.contentWindow) return;
    let { cmd, params: p, id } = e.data;
    const reply = (result) => window.send({ cmd: "response", to: id, result });
    if (["innerReady", "wrapperSetViewport"].includes(cmd)) return;
    if (cmd === "wrapperGetState") return reply(history.state);
    if (cmd === "wrapperPushState" || cmd === "wrapperReplaceState") {
      history[cmd === "wrapperPushState" ? "pushState" : "replaceState"](
        p[0],
        "",
        p[2] === undefined ? location.href : "?" + p[2],
      );
      return;
    }
    const result = await window.api(cmd, p);
    reply(result);
  });
  window.addEventListener("popstate", (e) =>
    window.send({ cmd: "wrapperPopState", params: { href: location.href, state: e.state } }),
  );
  frame.src = "/index.html?wrapper_nonce=fixture";
  document.body.append(frame);
}
async function open(browser, name, width, fresh = false) {
  const page = await browser.newPage({ viewport: { width, height: 910 } });
  const c = {
    page,
    name,
    sites: new Set(fresh ? [] : [source]),
    files: new Map(),
    storage: null,
    calls: [],
    owned: new Set(),
    follows: {},
  };
  clients.push(c);
  const { sites, files, owned } = c;
  // Only published versions reach readers who seed the corresponding hub.
  const sync = (site) => {
    for (const [key, value] of network)
      if (key.startsWith(site + "/")) files.set(key, structuredClone(value));
  };
  c.sync = sync;
  if (!fresh) sync(source);
  c.push = async (address, file) => {
    if (c.slowProfiles) await c.f.evaluate(() => window.dispatchEvent(new Event("scroll")));
    await page.evaluate(
      ({ address, file }) =>
        window.send({
          cmd: "setSiteInfo",
          params: {
            address,
            event: file ? ["file_done", file] : ["site_done", address],
            tasks: 0,
            bad_files: 0,
          },
        }),
      { address, file },
    );
  };
  const inner = (p) =>
    String(typeof p === "string" ? p : Array.isArray(p) ? p[0] : p.inner_path).replace(
      /^merged-EpixPost\//,
      "",
    );
  const info = () => ({
    address: manifest.address,
    content: { address: manifest.address, settings },
    settings: { permissions: ["Merger:EpixPost"] },
    xid_directory: name + ".epix",
    auth_address: "epix1" + name,
    cert_user_id: name + "@xid.epix",
  });
  const rows = () =>
    Object.fromEntries(
      [...sites].map((address) => [
        address,
        {
          address,
          privatekey: owned.has(address),
          settings: { own: owned.has(address) },
          clone_status: { state: "complete" },
          content: files.get(address + "/content.json"),
          peers: 3,
          tasks: 0,
          bad_files: 0,
        },
      ]),
    );
  const request = (cmd, p) => {
    c.calls.push(cmd);
    switch (cmd) {
      case "serverInfo":
        return { hybrid_record_signing: true, user_settings: { language: "en" } };
      case "siteInfo":
        return info();
      case "wrapperGetLocalStorage":
        return c.storage;
      case "wrapperSetLocalStorage":
        c.storage = p;
        return null;
      case "wrapperNotification":
        if (p[0] === "error") errors.push(p[1]);
        return null;
      case "wrapperConfirm":
        return 1;
      case "mergerSiteList":
        return rows();
      case "xidResolveBatch":
        return c.slowProfiles || {};
      case "OptionalHelpList":
        return {};
      case "OptionalHelp":
        return "ok";
      case "feedListFollow":
        return c.follows;
      case "feedFollow":
        c.follows = p[0];
        return "ok";
      case "dbQuery":
        return query(files, p);
      case "siteClone": {
        assert.equal(p.redirect, false);
        assert.equal(p.address, source);
        assert.equal(name, "alice");
        assert.ok(!sites.has(target));
        owned.add(target);
        sites.add(target);
        files.set(target + "/content.json", {
          ...starter,
          cloned_from: source,
          inner_path: "content.json",
          address: target,
          files: { "index.html": {}, "data-default/users/content-default.json": {} },
        });
        files.set(target + "/data/users/content.json", {
          ...users,
          address: target,
          inner_path: "data/users/content.json",
        });
        return { address: target };
      }
      case "mergerSiteAdd": {
        if (fresh && p === source && !sites.has(source)) return "ok";
        assert.equal(p, target);
        assert.ok(network.has(p + "/content.json"));
        assert.ok(network.has(p + "/data/users/content.json"));
        setTimeout(async () => {
          sync(p);
          sites.add(p);
          await c.push(p);
        }, 160);
        return "ok";
      }
      case "fileGet":
        return inner(p) === "removals.json"
          ? fs.readFileSync("removals.json", "utf8")
          : files.has(inner(p))
            ? JSON.stringify(files.get(inner(p)))
            : null;
      case "recordSign":
        assert.ok(sites.has(p[2]));
        assert.ok(p[1].startsWith("data/users/" + name + ".epix/"));
        return signedRecord(p, info().auth_address, ++serial);
      case "fileWrite": {
        const k = inner(p),
          site = k.split("/")[0];
        assert.ok(sites.has(site));
        const file = k.slice(site.length + 1);
        if (!["content.json", "data/users/content.json"].includes(file))
          assert.ok(file.startsWith("data/users/" + name + ".epix/"), file);
        else assert.ok(owned.has(site));
        const data = JSON.parse(Buffer.from(p[1], "base64").toString("utf8"));
        if (data.record_format === "epix-orset-1") {
          const rules = files.get(site + "/data/users/content.json").user_contents.permission_rules[".*"]
            .merge_files;
          assert.equal(rules?.[file.split("/").pop()]?.class, "epix-orset-1");
          for (const record of data.post) {
            assert.equal(record.ctx, k);
            assert.equal(record.epix_record_proof.signer, info().auth_address);
          }
          data.post = [...(files.get(k)?.post || []), ...data.post];
        }
        files.set(k, data);
        return "ok";
      }
      case "sitePublish": {
        const path = inner(p),
          site = path.split("/")[0],
          file = path.slice(site.length + 1);
        if (["content.json", "data/users/content.json"].includes(file)) {
          assert.equal(p.privatekey, "stored");
          assert.ok(owned.has(site));
          network.set(path, structuredClone(files.get(path)));
        } else {
          const dir = site + "/data/users/" + name + ".epix/";
          assert.ok(path.startsWith(dir));
          files.set(dir + "content.json", { user: name });
          const changed = [file];
          for (const [k, v] of files) if (k.startsWith(dir)) {
            if (k !== path && JSON.stringify(v) !== JSON.stringify(network.get(k))) {
              changed.push(k.slice(site.length + 1));
            }
            network.set(k, structuredClone(v));
          }
          for (const peer of clients)
            if (peer !== c && peer.sites.has(site)) {
              peer.sync(site);
              setTimeout(async () => {
                for (const path of changed) await peer.push(site, path);
              }, 10);
            }
        }
        return "ok";
      }
      default:
        throw new Error("unsupported " + cmd);
    }
  };
  await page.exposeFunction("api", (cmd, p) => {
    try {
      return request(cmd, p);
    } catch (e) {
      console.error("REQUEST ERROR", cmd, JSON.stringify(p).slice(0, 180), e.message.slice(0, 200));
      errors.push(e.message);
      return { error: e.message };
    }
  });
  page.on("pageerror", (e) => {
    console.error(name, "PAGE ERROR", e.stack?.slice(0, 380));
    errors.push(e.message);
  });
  await page.route("**/*", (r) => {
    const u = new URL(r.request().url()),
      file = u.pathname.slice(1);
    if (u.origin !== new URL(origin).origin) return r.abort();
    if (!file)
      return r.fulfill({
        contentType: "text/html",
        body:
          "<!doctype html><meta charset=utf-8><body><script>(" + wrapper.toString() + ")()</script></body>",
      });
    if (!/^(index\.html|(?:js|img|css)\/[a-zA-Z0-9/_.-]+)$/.test(file) || !fs.existsSync(file))
      return r.abort();
    return r.fulfill({ path: file });
  });
  page.setDefaultTimeout(10000);
  c.load = async () => {
    await page.goto(origin);
    c.f = page.frames()[1];
    await c.f.waitForSelector("body.loaded");
    if (fresh && !sites.has(source)) {
      // The node completed the first download but the merger missed site_done.
      await c.f.locator(".hub-sync").waitFor();
      sync(source);
      sites.add(source);
      await page.evaluate(address => window.send({cmd: "setSiteInfo", params: {
        address, event: ["clone_status", "complete"], tasks: 3
      }}), source);
      await c.f.locator(".hub-sync").waitFor({state: "detached"});
      assert.equal(await c.f.evaluate(address => Page.canJoinHub(address), source), true);
      console.log("Passed first hub completion without site_done or a reload");
    }
    await c.f.waitForFunction(
      () => Page.user?.hub && Page.merged_sites_loaded && PostRemoval.allowed(Page.user.hub),
    );
  };
  await c.load();
  return c;
}
async function nav(c, name) {
  await c.f
    .locator('nav a[href="?' + name + '"]:visible')
    .first()
    .click();
}
async function compose(c, body) {
  const { f } = c;
  await f.locator(".fake-input").first().click();
  await f.locator(".composer-modal .hub-select").selectOption(target);
  await f.locator(".composer-modal textarea").fill(body);
  await f.locator(".composer-submit").click();
  await f.locator(".composer-modal").waitFor({ state: "detached" });
  await f.locator(".post-list .post").filter({ hasText: body }).first().waitFor();
}
// Keep the reader's page open and hold every profile lookup until the
// incoming content has rendered. c.push also puts a scroll timer in flight.
async function expectLive(reader, publish, item) {
  let release;
  reader.slowProfiles = new Promise(resolve => { release = resolve; });
  const before = reader.calls.length;
  const watch = await reader.f.evaluateHandle(() => Page.content.post_list.query_rows.subscription);
  try {
    await publish();
    await item.waitFor();
    assert.ok(reader.calls.slice(before).includes("xidResolveBatch"));
    assert.ok(await reader.f.evaluate(previous =>
      previous && previous === Page.content.post_list.query_rows.subscription, watch),
      "an incoming file reuses the active feed or thread subscription");
  } finally {
    await watch.dispose();
    delete reader.slowProfiles;
    release({});
  }
}
async function checkPortableLinks(writer, reader) {
  const address = await writer.f.evaluate(() => EpixAvatar.profileAddress);
  const path = address + "/data/users/alice.epix/avatar.png?sha512=" + "a".repeat(64);
  const file = "epix1x8g58j92atv2qt8g3akakh6vufu95ps2v9vvfs/?file=" + "d".repeat(32);
  const sender = "http://127.0.0.1:42230/";
  const local = "http://127.0.0.1:42231/";
  const requests = [];
  const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  for (const client of [writer, reader]) {
    await client.page.route("http://127.0.0.1:4223*/**", route => {
      requests.push(route.request().url());
      return route.fulfill({contentType: "image/png", body: Buffer.from(png, "base64")});
    });
    await client.f.evaluate(({manual, local}) => {
      Page.local_storage.settings.data_saver = manual;
      const original = Page.cmd.bind(Page);
      window.lockrRequests = [];
      Page.cmd = (command, params, callback) => {
        if (command === "wrapperAvatarThumbnailVersion") return callback({version: 1, origin: local});
        if (command === "publicFileGet" || command === "corsPermission") {
          lockrRequests.push({command, params});
          return Promise.resolve(command === "publicFileGet" ? true : "denied");
        }
        return original(command, params, callback);
      };
    }, {manual: client === reader, local: new URL(local).origin});
  }
  const composer = writer.f.locator(".composer-modal textarea");
  await writer.f.locator(".fake-input").first().click();
  await writer.f.locator(".composer-modal .hub-select").selectOption(target);
  await composer.focus();
  await composer.evaluate((field, text) => {
    // Firefox creates its own clipboard data for synthetic paste events.
    const paste = new ClipboardEvent("paste", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
    paste.clipboardData.setData("text/plain", text);
    field.dispatchEvent(paste);
  }, "At the summit " + sender + path);
  const initial = "At the summit epix://" + path;
  assert.equal(await composer.inputValue(), initial);
  await writer.f.evaluate(() => {
    Page.openPicker = () => {
      const {port1, port2} = new MessageChannel();
      window.picker = port2;
      port2.onmessage = ({data}) => {
        if (data.type === "request") window.selected = data.files.length;
      };
      port2.postMessage({type: "ready"});
      return port1;
    };
  });
  await writer.f.locator(".composer-modal .epix-attach").click();
  await writer.f.waitForFunction(() => window.selected === 0);
  await writer.f.locator(".composer-submit").click();
  assert.equal(await composer.inputValue(), initial);
  await writer.f.evaluate(file => picker.postMessage({type: "result", links: ["epix://" + file]}), file);
  const body = initial + "\nepix://" + file;
  await writer.f.waitForFunction(body => Page.composer.field_post.attrs.value === body, body);
  assert.equal(await composer.inputValue(), body);
  assert.ok(!network.get(target + "/data/users/alice.epix/posts.json").post.some(entry => entry.body === body));
  await writer.f.locator(".composer-submit").click();
  const post = client => client.f.locator(".post-list .post").filter({ hasText: "At the summit" }).first();
  await post(writer).locator("img.lockr-picture").waitFor();
  await post(reader).locator(".lockr-show").waitFor();
  assert.ok(network.get(target + "/data/users/alice.epix/posts.json").post.some(entry => entry.body === body));
  assert.deepEqual(await reader.f.evaluate(() => lockrRequests), []);
  await post(reader).locator(".lockr-show").click();
  await post(reader).locator("img.lockr-picture").evaluate(image => image.decode());
  assert.equal(await post(reader).locator("img.lockr-picture").getAttribute("src"), local + path);
  assert.deepEqual(await reader.f.evaluate(() => lockrRequests), [
    {command: "publicFileGet", params: {url: "epix://" + path, prepare_only: true}}
  ]);
  await post(reader).locator(".lockr-toggle").click();
  await post(reader).getByText(/Access was not granted/).waitFor();
  assert.equal(await reader.f.evaluate(() => lockrRequests.at(-1).command), "corsPermission");
  assert.ok(requests.length && requests.every(url => url === local + path));
  console.log("Passed portable pasted links, reader port, Data saver and Lockr permissions");
}

async function run(browser) {
  const a = await open(browser, "alice", 1280),
    b = await open(browser, "bob", 390, true);
  await nav(a, "Hubs");
  await a.f.locator(".button-create-hub").click();
  await a.f.locator(".hub-create-name").fill("Aspen Trail Club");
  await a.f.locator(".hub-create-description").fill("Routes and trail reports");
  await a.f.locator(".hub-create-actions .button").click();
  await a.f.locator(".hub-create-modal").waitFor({ state: "detached" });
  const hubCard = (c) => c.f.locator(".hub-detail").filter({ hasText: "Aspen Trail Club" });
  await hubCard(a).locator(".badge-joined").waitFor();
  assert.equal(a.calls.filter((cmd) => cmd === "mergerSiteAdd").length, 0);
  assert.equal(network.get(target + "/content.json").admin_xid, "alice.epix");
  assert.equal(network.get(source + "/data/users/alice.epix/data.json").hub_announce[0].address, target);
  console.log("Passed — Alice created and announced a hub without leaving EpixPost");
  await nav(a, "Home");
  await compose(a, "Upper loop is clear");
  await compose(a, "Meet at the trailhead at nine");
  assert.equal(network.get(target + "/data/users/alice.epix/posts.json").post.length, 2);
  await nav(b, "Hubs");
  await hubCard(b).locator(".hub-actions button").waitFor();
  assert.equal(b.sites.has(target), false);
  await hubCard(b).locator(".hub-actions button").click();
  await hubCard(b).getByText("Join", { exact: true }).click();
  await hubCard(b).locator(".badge-joined").waitFor();
  assert.equal(await b.f.evaluate(() => Page.user.hub), source);
  assert.equal(b.calls.filter((cmd) => cmd === "mergerSiteAdd").length, 2);
  console.log("Passed — Bob discovered, downloaded and joined it while keeping his default hub");
  await nav(b, "Home");
  await b.f.getByText("Upper loop is clear", { exact: true }).first().waitFor();
  await expectLive(a, () => compose(b, "I can bring a map"),
    a.f.getByText("I can bring a map", { exact: true }).first());
  console.log("Passed live desktop delivery with pending scroll and profile requests");
  const post = (c) => c.f.locator(".post-list .post").filter({ hasText: "Upper loop is clear" }).first();
  await post(b).locator("a.added").first().click();
  const box = b.f.locator(".thread .comment-create").first();
  await box.locator(".epix-attach").waitFor();
  await box.locator("textarea").fill("Is it muddy?");
  const field = await box.locator("textarea").boundingBox();
  const action = await box.locator(".button-submit").boundingBox();
  assert.ok(Math.abs(action.y + action.height / 2 - field.y - field.height / 2) < 2);
  assert.ok(await b.f.evaluate(() => {
    const feed = Page.content_feed;
    return [feed.post_list, feed.activity_list, feed.new_user_list, feed.suggested_user_list]
      .every(list => !list.query_rows);
  }), "opening a thread releases all feed subscriptions");
  await b.f.locator(".thread .comment-create .button-submit").first().click();
  await b.f.locator(".thread .comment:not(.pending)").filter({ hasText: "Is it muddy?" }).waitFor();
  assert.ok(network.has(target + "/data/users/bob.epix/comments.json"));
  await a.load();
  await a.f.getByText("I can bring a map", { exact: true }).first().waitFor();
  await post(a).locator("a.added").first().click();
  const reply = a.f.locator(".comment").filter({ hasText: "Is it muddy?" }).first();
  await reply.locator(".icon-reply").click();
  await reply.locator("textarea").fill("Dry today.");
  assert.equal(await reply.locator(".epix-attach").count(), 1);
  await expectLive(b, () => reply.locator(".button-submit").click(),
    b.f.locator(".thread .nested").filter({ hasText: "Dry today." }));
  console.log("Passed live phone-width reply delivery before reload");
  await a.f.locator(".thread .comment.nested:not(.pending)").filter({ hasText: "Dry today." }).waitFor();
  await b.load();
  await post(b).locator("a.added").first().click();
  await b.f.locator(".thread .nested").filter({ hasText: "Dry today." }).waitFor();
  assert.equal(network.get(target + "/data/users/alice.epix/posts.json").post.length, 2);
  assert.equal(network.get(target + "/data/users/bob.epix/posts.json").post.length, 1);
  assert.equal(
    network.get(target + "/data/users/alice.epix/comments.json").post[0].reply_to,
    "bob.epix_" + network.get(target + "/data/users/bob.epix/comments.json").post[0].comment_id,
  );
  console.log(
    "Passed — Both accounts posted, read each other’s posts and exchanged a nested reply after reload",
  );
  await a.f.evaluate(hub => Page.navigate("?Profile/" + hub + "/alice.epix"), target);
  await a.f.waitForFunction(() => Page.content === Page.content_profile && Page.content_profile.post_count === 2);
  assert.ok(await a.f.evaluate(() => !Page.content_thread.post_list.query_rows),
    "opening the profile releases the old thread");
  await nav(a, "Home");
  await post(a).waitFor();
  assert.ok(await a.f.evaluate(() => {
    const profile = Page.content_profile;
    return profile.stats_query.cancelled && profile.profile_query.cancelled &&
      [profile.post_list, profile.activity_list, profile.user_list].every(list => !list.query_rows);
  }), "leaving a profile stops all profile subscriptions");
  console.log("Passed feed, thread and profile subscription cleanup");
  const c = await open(browser, "cara", 820);
  // Cara has the default hub but has not received the announcement yet.
  for (const [k, v] of c.files) if (k.endsWith("/data.json")) delete v.hub_announce;
  await nav(c, "Hubs");
  await c.f.locator(".hub-add input").fill(target);
  await c.f.locator(".hub-add .button").click();
  const preview = c.f.locator(".hub-discover").filter({ hasText: "Hub preview" });
  await preview.waitFor();
  assert.ok(!c.sites.has(target));
  await preview.locator(".hub-actions button").click();
  await hubCard(c).getByText("Join", { exact: true }).waitFor();
  await nav(c, "Home");
  await c.f.getByText("I can bring a map", { exact: true }).first().waitFor();
  console.log("Passed — Cara could preview by address, download and read without joining");
  await checkPortableLinks(a, c);
  assert.deepEqual(errors, []);
}
(async () => {
  const ff = process.env.BROWSER === "firefox";
  const browser = await (ff ? firefox : chromium).launch({
    headless: true,
    executablePath: process.env.BROWSER_PATH,
  });
  try {
    await run(browser);
  } catch (e) {
    console.error("FAIL", e.stack?.slice(0, 750));
    process.exitCode = 1;
    for (const c of clients) {
      console.log(c.name, (await c.f.evaluate(() => document.body.innerText)).slice(0, 480));
    }
  } finally {
    await browser.close();
  }
})();
