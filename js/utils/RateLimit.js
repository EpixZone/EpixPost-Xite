(function() {

  // Bound functions stringify alike. A pending scroll or editor resize
  // must never consume a file notification's only chance to refresh.
  const pending = new WeakMap();

  window.RateLimitCb = function(interval, fn, args) {
    if (args == null) args = [];
    if (pending.has(fn)) {
      pending.set(fn, "again");
      return;
    }
    const run = () => {
      pending.set(fn, true);
      const timer = setTimeout(() => {
        if (pending.get(fn) === "again") run();
        else pending.delete(fn);
      }, interval);
      fn.apply(this, args);
      return timer;
    };
    return run();
  };

  window.RateLimit = function(interval, fn) {
    if (!pending.has(fn)) {
      pending.set(fn, true);
      return setTimeout(function() {
        pending.delete(fn);
        return fn();
      }, interval);
    }
  };

})();
