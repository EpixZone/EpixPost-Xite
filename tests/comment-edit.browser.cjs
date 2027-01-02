// Run with Node and Playwright Chromium. Only the write and later index update
// are simulated. The editor, renderer and stylesheet are the shipped versions.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright");

async function exercise(browser, width, hasTouch) {
  const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch });
  try {
    await page.setContent('<body class="loaded"><div class="post thread"><div class="comment-list thread"></div></div>');
    await page.addStyleTag({ path: path.join(__dirname, "../css/all.css") });
    await page.addScriptTag({ path: path.join(__dirname, "helpers/removal-browser-fixture.js") });
    for (const name of ["lib/maquette", "lib/clone", "lib/marked.min", "utils/LogMixin",
      "utils/PostRemoval", "utils/Translate", "utils/Time", "utils/Text", "utils/RateLimit",
      "utils/Autosize", "utils/Animation", "utils/Editable", "Post"]) {
      await page.addScriptTag({ path: path.join(__dirname, "../js", name + ".js") });
    }
    await page.evaluate(() => {
      window.h = maquette.h;
      window.User = class { constructor(row) { Object.assign(this, row); } };
      window.Page = {
        projector: maquette.createProjector(), getXidDisplayName: address => address,
        user: {
          auth_address: "phone", getDirectory: () => "alice.epix", likes: {}, comment_likes: {},
          editComment(id, changes, done) {
            window.indexReply = () => {
              comment.body = changes.body;
              Page.projector.scheduleRender();
            };
            done(true);
          }
        }
      };
      const post = new Post({ post_id: 1, site: "hub", directory: "data/users/bob.epix" }, {thread_mode: true});
      const comment = {comment_id: 2, date_added: 1700000000, directory: "data/users/alice.epix",
        body: "@mud: is addressing this."};
      Page.projector.append(document.querySelector(".comment-list"), () =>
        post.renderComment(comment, {}, { focused: true }));
    });
    const reply = "@mud: is addressing this. You can edit your comment, FYI." +
      (hasTouch ? "" : " A longer edit also wraps on desktop.".repeat(5));
    const body = page.locator(".comment .editable .body");
    const before = await body.evaluate(node => node.clientHeight);
    const edit = page.locator(".comment .icon-edit");
    await edit.click();
    await page.locator(".comment textarea").fill(reply);
    await page.locator('.comment [href="#Save"]').click();
    // The editor closes before the next query returns the revised row.
    await edit.waitFor();
    await page.evaluate(() => window.indexReply());
    await page.waitForFunction(text => document.querySelector(".comment .editable .body")?.textContent.trim() === text, reply);
    const size = await body.evaluate(async node => {
      const wrapper = node.closest(".editable");
      await Promise.all(wrapper.getAnimations().map(animation => animation.finished));
      return { body: node.clientHeight, height: wrapper.clientHeight, content: wrapper.scrollHeight };
    });
    assert.ok(size.body > before, "The edit must wrap onto more lines");
    assert.ok(size.height + 1 >= size.content,
      `${width}px viewport clipped ${size.content}px of reply into ${size.height}px before refresh`);
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch();
  try {
    await exercise(browser, 390, true);
    await exercise(browser, 900, false);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
